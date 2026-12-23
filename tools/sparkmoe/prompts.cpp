// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "prompts.h"

#include "model-library.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <mutex>
#include <set>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

int64_t now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string text_field(const json & input, const char * key) {
    if (!input.contains(key)) return {};
    if (!input[key].is_string()) throw conversation_error(400, std::string(key) + " must be text.");
    return input[key].get<std::string>();
}

bool blank(const std::string & text) {
    return text.find_first_not_of(" \t\r\n") == std::string::npos;
}

// The fields of a prompt that a window sent.
json clean(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the prompt as a JSON object.");
    const auto name = text_field(input, "name"), shortcut = text_field(input, "shortcut"), text = text_field(input, "text"), kind = text_field(input, "kind");
    if (blank(name) || name.size() > 400) throw conversation_error(400, "The prompt needs a name of up to 400 bytes.");
    if (blank(text) || text.size() > prompt_store::max_text_bytes) throw conversation_error(400, "The prompt needs a text of up to 256 KB.");
    // The shortcut is one word after "/", in any language.
    const bool word = std::none_of(shortcut.begin(), shortcut.end(), [](unsigned char c) { return c <= ' ' || c == '/' || c == 127; });
    if (shortcut.empty() || shortcut.size() > 100 || !word) throw conversation_error(400, "The shortcut is one word without spaces or slashes.");
    static const std::set<std::string> kinds = {"writing", "code", "translate"};
    if (!kinds.count(kind)) throw conversation_error(400, "The kind is writing, code or translate.");
    return {{"name", name}, {"shortcut", shortcut}, {"kind", kind}, {"text", text}};
}
}

struct prompt_store::impl {
    fs::path path;
    mutable std::mutex mutex;
    int64_t revision = 1;
    bool started = false; // the file exists, so the examples came in already
    std::vector<json> prompts;

    void write(std::vector<json> next) {
        json list = json::array();
        for (const auto & prompt : next) list.push_back(prompt);
        atomic_write(path, json{{"version", 1}, {"prompts", list}}.dump(2) + '\n', false);
        prompts = std::move(next);
        started = true;
        ++revision;
    }

    std::vector<json>::iterator find(const std::string & id) {
        const auto found = std::find_if(prompts.begin(), prompts.end(), [&](const json & prompt) { return prompt["id"] == id; });
        if (found == prompts.end()) throw conversation_error(404, "The prompt was not found.");
        return found;
    }

    void check_shortcut(const std::string & shortcut, const std::string & own_id) const {
        const auto wanted = fold_search(shortcut);
        for (const auto & prompt : prompts) {
            if (prompt["id"] != own_id && fold_search(prompt["shortcut"].get<std::string>()) == wanted) {
                throw conversation_error(422, "The prompt \"" + prompt["name"].get<std::string>() + "\" already has this shortcut.");
            }
        }
    }
};

prompt_store::prompt_store(const fs::path & data) : state(std::make_unique<impl>()) {
    state->path = data / "prompts.json";
    std::ifstream input(state->path, std::ios::binary);
    if (!input) return;
    try {
        const auto saved = json::parse(input);
        for (const auto & prompt : saved.at("prompts")) {
            json item = {{"id", prompt.at("id").get<std::string>()}};
            item.update(clean(prompt));
            item["example"] = prompt.value("example", false);
            item["created_at"] = prompt.value("created_at", int64_t{0});
            item["revision"] = prompt.value("revision", int64_t{1});
            state->prompts.push_back(std::move(item));
        }
        state->started = true;
    } catch (const std::exception &) {
        // A damaged file stays on the drive under another name, and the library starts again.
        input.close();
        state->prompts.clear();
        auto damaged = state->path;
        damaged += ".damaged-" + std::to_string(now_ms());
        std::error_code ignored;
        fs::rename(state->path, damaged, ignored);
    }
}

prompt_store::~prompt_store() = default;

json prompt_store::list() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    auto sorted = state->prompts;
    std::stable_sort(sorted.begin(), sorted.end(), [](const json & a, const json & b) { return a["created_at"].get<int64_t>() > b["created_at"].get<int64_t>(); });
    json result = json::array();
    for (auto & prompt : sorted) result.push_back(std::move(prompt));
    return {{"prompts", result}, {"revision", state->revision}, {"examples", !state->started}};
}

json prompt_store::add_examples(const json & prompts) {
    if (!prompts.is_array() || prompts.size() > 50) throw conversation_error(400, "Send the examples as a list.");
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        if (!state->started) {
            std::vector<json> next;
            int64_t time = now_ms();
            for (const auto & prompt : prompts) {
                json item = {{"id", new_record_id()}};
                item.update(clean(prompt));
                item["example"] = true;
                // Each one a moment older than the one before it, so they keep their order.
                item["created_at"] = time--;
                item["revision"] = 1;
                next.push_back(std::move(item));
            }
            state->write(std::move(next));
        }
    }
    return list();
}

json prompt_store::create(const json & input) {
    json item = {{"id", new_record_id()}};
    item.update(clean(input));
    if (input.contains("id")) {
        if (!input["id"].is_string() || !valid_record_id(input["id"].get<std::string>())) throw conversation_error(400, "Bad prompt id.");
        item["id"] = input["id"];
    }
    item["example"] = input.contains("example") && input["example"] == true;
    item["created_at"] = input.contains("created_at") && input["created_at"].is_number_integer() && input["created_at"].get<int64_t>() > 0 ? input["created_at"].get<int64_t>() : now_ms();
    item["revision"] = 1;
    std::lock_guard<std::mutex> lock(state->mutex);
    if (state->prompts.size() >= max_prompts) throw conversation_error(400, "The library is full. Delete prompts that you do not need.");
    if (std::any_of(state->prompts.begin(), state->prompts.end(), [&](const json & prompt) { return prompt["id"] == item["id"]; })) throw conversation_error(409, "This prompt already exists.");
    state->check_shortcut(item["shortcut"], item["id"]);
    auto next = state->prompts;
    next.push_back(item);
    state->write(std::move(next));
    return item;
}

json prompt_store::save(const std::string & id, const json & input, int64_t revision) {
    const auto changed = clean(input);
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto at = state->find(id) - state->prompts.begin();
    auto next = state->prompts;
    auto & item = next[at];
    if (item["revision"].get<int64_t>() != revision) throw conversation_error(409, "The prompt changed in another window.");
    state->check_shortcut(changed["shortcut"], id);
    item.update(changed);
    // An example that the user changed is a prompt of the user.
    item["example"] = false;
    item["revision"] = revision + 1;
    const auto result = item;
    state->write(std::move(next));
    return result;
}

void prompt_store::remove(const std::string & id) {
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto at = state->find(id) - state->prompts.begin();
    auto next = state->prompts;
    next.erase(next.begin() + at);
    state->write(std::move(next));
}

int64_t prompt_store::revision() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->revision;
}
}
