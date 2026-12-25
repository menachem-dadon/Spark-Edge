// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "sampling-profiles.h"

#include "model-library.h"
#include "sampling-values.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <mutex>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

constexpr size_t max_models = 5000;

int64_t now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string clean_name(const json & input) {
    if (!input.contains("name") || !input["name"].is_string()) throw conversation_error(400, "The profile needs a name.");
    auto name = input["name"].get<std::string>();
    const auto from = name.find_first_not_of(" \t\r\n");
    if (from == std::string::npos) throw conversation_error(400, "The profile needs a name.");
    name = name.substr(from, name.find_last_not_of(" \t\r\n") - from + 1);
    if (name.size() > 400) throw conversation_error(400, "The name of the profile is too long.");
    return name;
}

json clean_values(const json & input) {
    try { return clean_sampling(input.value("values", json::object()), true); }
    catch (const std::invalid_argument & error) { throw conversation_error(400, error.what()); }
}

json clean_profile(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the profile as a JSON object.");
    return {{"name", clean_name(input)}, {"values", clean_values(input)}};
}

json clean_record(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the profile as a JSON object.");
    const bool own = input.contains("own") && input["own"] == true;
    return {{"own", own}, {"name", own ? json(clean_name(input)) : json(nullptr)}, {"values", clean_values(input)}};
}

bool valid_key(const std::string & key) {
    return !key.empty() && key.size() <= 4096 && key.find('\0') == std::string::npos;
}
}

struct sampling_profile_store::impl {
    fs::path path;
    mutable std::mutex mutex;
    int64_t revision = 1;
    std::vector<json> profiles;
    json models = json::object();

    void write(std::vector<json> next, json next_models) {
        json list = json::array();
        for (const auto & profile : next) list.push_back(profile);
        atomic_write(path, json{{"version", 1}, {"profiles", list}, {"models", next_models}}.dump(2) + '\n', false);
        profiles = std::move(next);
        models = std::move(next_models);
        ++revision;
    }

    std::vector<json>::iterator find(const std::string & id) {
        const auto found = std::find_if(profiles.begin(), profiles.end(), [&](const json & profile) { return profile["id"] == id; });
        if (found == profiles.end()) throw conversation_error(404, "The profile was not found.");
        return found;
    }

    void check_name(const std::string & name, const std::string & own_id) const {
        const auto wanted = fold_search(name);
        for (const auto & profile : profiles) {
            if (profile["id"] != own_id && fold_search(profile["name"].get<std::string>()) == wanted) throw conversation_error(422, "Another profile already has this name.");
        }
    }
};

sampling_profile_store::sampling_profile_store(const fs::path & data) : state(std::make_unique<impl>()) {
    state->path = data / "sampling-profiles.json";
    std::ifstream input(state->path, std::ios::binary);
    if (!input) return;
    try {
        const auto saved = json::parse(input);
        for (const auto & profile : saved.at("profiles")) {
            json item = {{"id", profile.at("id").get<std::string>()}};
            item.update(clean_profile(profile));
            item["created_at"] = profile.value("created_at", int64_t{0});
            item["revision"] = profile.value("revision", int64_t{1});
            state->profiles.push_back(std::move(item));
        }
        const auto models = saved.value("models", json::object());
        for (const auto & [key, record] : models.items()) {
            auto item = clean_record(record);
            item["revision"] = record.value("revision", int64_t{1});
            state->models[key] = std::move(item);
        }
    } catch (const std::exception &) {
        // A damaged file stays on the drive under another name, and the list starts again.
        input.close();
        state->profiles.clear();
        state->models = json::object();
        auto damaged = state->path;
        damaged += ".damaged-" + std::to_string(now_ms());
        std::error_code ignored;
        fs::rename(state->path, damaged, ignored);
    }
}

sampling_profile_store::~sampling_profile_store() = default;

json sampling_profile_store::list() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    auto sorted = state->profiles;
    std::stable_sort(sorted.begin(), sorted.end(), [](const json & a, const json & b) { return fold_search(a["name"].get<std::string>()) < fold_search(b["name"].get<std::string>()); });
    json result = json::array();
    for (auto & profile : sorted) result.push_back(std::move(profile));
    return {{"profiles", result}, {"models", state->models}, {"revision", state->revision}};
}

json sampling_profile_store::create(const json & input) {
    json item = {{"id", new_record_id()}};
    item.update(clean_profile(input));
    if (input.contains("id")) {
        if (!input["id"].is_string() || !valid_record_id(input["id"].get<std::string>())) throw conversation_error(400, "Bad profile id.");
        item["id"] = input["id"];
    }
    item["created_at"] = input.contains("created_at") && input["created_at"].is_number_integer() && input["created_at"].get<int64_t>() > 0 ? input["created_at"].get<int64_t>() : now_ms();
    item["revision"] = 1;
    std::lock_guard<std::mutex> lock(state->mutex);
    if (state->profiles.size() >= max_profiles) throw conversation_error(400, "There are too many profiles. Delete profiles that you do not need.");
    if (std::any_of(state->profiles.begin(), state->profiles.end(), [&](const json & profile) { return profile["id"] == item["id"]; })) throw conversation_error(409, "This profile already exists.");
    state->check_name(item["name"], item["id"]);
    auto next = state->profiles;
    next.push_back(item);
    state->write(std::move(next), state->models);
    return item;
}

json sampling_profile_store::save(const std::string & id, const json & input, int64_t revision) {
    const auto changed = clean_profile(input);
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto at = state->find(id) - state->profiles.begin();
    auto next = state->profiles;
    auto & item = next[at];
    if (item["revision"].get<int64_t>() != revision) throw conversation_error(409, "The profile changed in another window.");
    state->check_name(changed["name"], id);
    item.update(changed);
    item["revision"] = revision + 1;
    const auto result = item;
    state->write(std::move(next), state->models);
    return result;
}

void sampling_profile_store::remove(const std::string & id) {
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto at = state->find(id) - state->profiles.begin();
    auto next = state->profiles;
    next.erase(next.begin() + at);
    state->write(std::move(next), state->models);
}

json sampling_profile_store::save_model(const std::string & key, const json & input, int64_t revision) {
    if (!valid_key(key)) throw conversation_error(400, "Bad model key.");
    const auto record = input.is_null() ? json(nullptr) : clean_record(input);
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto found = state->models.find(key);
    const auto now = found == state->models.end() ? int64_t{0} : (*found)["revision"].get<int64_t>();
    if (now != revision) throw conversation_error(409, "The profile changed in another window.");
    auto next = state->models;
    if (record.is_null()) {
        if (!now) return nullptr;
        next.erase(key);
        state->write(state->profiles, std::move(next));
        return nullptr;
    }
    if (!now && next.size() >= max_models) throw conversation_error(400, "There are too many profiles.");
    next[key] = record;
    // It stays above the revision of a record that was removed, so a window with an old one cannot match by chance.
    next[key]["revision"] = std::max(now + 1, state->revision + 1);
    const auto result = next[key];
    state->write(state->profiles, std::move(next));
    return result;
}

int64_t sampling_profile_store::revision() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->revision;
}
}
