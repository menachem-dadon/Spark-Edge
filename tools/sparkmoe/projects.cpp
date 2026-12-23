// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "projects.h"

#include "model-library.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <map>
#include <mutex>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

int64_t now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string text_field(const json & input, const char * key, size_t limit) {
    if (!input.contains(key)) return {};
    if (!input[key].is_string()) throw conversation_error(400, std::string(key) + " must be text.");
    auto text = input[key].get<std::string>();
    if (text.size() > limit) throw conversation_error(413, std::string(key) + " is too long.");
    return text;
}

bool blank(const std::string & text) {
    return text.find_first_not_of(" \t\r\n") == std::string::npos;
}

int64_t number_field(const json & input, const char * key, int64_t fallback) {
    return input.contains(key) && input[key].is_number_integer() && input[key].get<int64_t>() > 0 ? input[key].get<int64_t>() : fallback;
}

// The fields of a project that a window sent, only those that are there.
json clean(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the project as a JSON object.");
    json result = json::object();
    if (input.contains("name")) {
        result["name"] = text_field(input, "name", 400);
        if (blank(result["name"].get<std::string>())) throw conversation_error(400, "The project needs a name.");
    }
    if (input.contains("instructions")) result["instructions"] = text_field(input, "instructions", project_store::max_instructions_bytes);
    if (input.contains("model")) result["model"] = text_field(input, "model", 400);
    return result;
}

json clean_file(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the file as a JSON object.");
    const auto name = text_field(input, "name", 1000), text = text_field(input, "text", project_store::max_project_bytes);
    if (blank(name)) throw conversation_error(400, "The file needs a name.");
    if (blank(text)) throw conversation_error(400, "The file has no text.");
    const auto id = text_field(input, "id", 64);
    if (!id.empty() && !valid_record_id(id)) throw conversation_error(400, "Bad file id.");
    return {{"id", id.empty() ? new_record_id() : id}, {"name", name}, {"size", number_field(input, "size", static_cast<int64_t>(text.size()))}, {"text", text}};
}

// The number of characters, not of bytes: a Hebrew letter takes two bytes.
size_t characters(const std::string & text) {
    return static_cast<size_t>(std::count_if(text.begin(), text.end(), [](char c) { return (static_cast<unsigned char>(c) & 0xC0) != 0x80; }));
}
}

struct project_store::impl {
    fs::path folder;
    mutable std::mutex mutex;
    int64_t revision = 1;
    std::map<std::string, json> summaries;

    static json summary(const json & project) {
        json result = project;
        for (auto & file : result["files"]) {
            file["chars"] = characters(file["text"].get<std::string>());
            file.erase("text");
        }
        return result;
    }

    fs::path file(const std::string & id) const {
        if (!valid_record_id(id)) throw conversation_error(400, "Bad project id.");
        return folder / (id + ".json");
    }

    json load(const std::string & id) const {
        if (!summaries.count(id)) throw conversation_error(404, "The project was not found.");
        std::ifstream input(file(id), std::ios::binary);
        if (!input) throw conversation_error(404, "The project was not found.");
        try {
            return json::parse(input);
        } catch (const json::exception &) {
            throw conversation_error(500, "The project file is damaged.");
        }
    }

    json write(const json & project) {
        const auto text = project.dump();
        if (text.size() > max_project_bytes) throw conversation_error(413, "The files of the project are too large together.");
        const auto id = project["id"].get<std::string>();
        atomic_write(file(id), text, false);
        ++revision;
        return summaries[id] = summary(project);
    }

    // Reads a project, changes it and writes it with a new revision. expected is the revision that the window read, or 0 for a change that fits any.
    template <typename Change> json change(const std::string & id, const Change & apply, int64_t expected = 0) {
        std::lock_guard<std::mutex> lock(mutex);
        auto project = load(id);
        if (expected != 0 && project["revision"].get<int64_t>() != expected) throw conversation_error(409, "The project changed in another window.");
        apply(project);
        project["updated_at"] = now_ms();
        project["revision"] = project["revision"].get<int64_t>() + 1;
        return write(project);
    }
};

project_store::project_store(const fs::path & data) : state(std::make_unique<impl>()) {
    state->folder = data / "projects";
    fs::create_directories(state->folder);
    for (const auto & entry : fs::directory_iterator(state->folder)) {
        const auto id = entry.path().stem().string();
        if (!entry.is_regular_file() || entry.path().extension() != ".json" || !valid_record_id(id)) continue;
        try {
            std::ifstream input(entry.path(), std::ios::binary);
            const auto project = json::parse(input);
            json summary = {{"id", id}, {"name", project.at("name").get<std::string>()}, {"instructions", project.at("instructions").get<std::string>()}, {"model", project.at("model").get<std::string>()},
                {"files", project.at("files")}, {"created_at", project.at("created_at").get<int64_t>()}, {"updated_at", project.at("updated_at").get<int64_t>()}, {"revision", project.at("revision").get<int64_t>()}};
            state->summaries[id] = impl::summary(summary);
        } catch (const std::exception &) {
            // A damaged file stays on the drive for the user, but is not listed.
        }
    }
}

project_store::~project_store() = default;

json project_store::list() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    std::vector<json> items;
    for (const auto & item : state->summaries) items.push_back(item.second);
    std::stable_sort(items.begin(), items.end(), [](const json & a, const json & b) { return a["created_at"].get<int64_t>() < b["created_at"].get<int64_t>(); });
    json result = json::array();
    for (auto & item : items) result.push_back(std::move(item));
    return {{"projects", result}, {"revision", state->revision}};
}

bool project_store::has(const std::string & id) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->summaries.count(id) > 0;
}

json project_store::get(const std::string & id) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->load(id);
}

json project_store::create(const json & input) {
    const auto fields = clean(input);
    if (!fields.contains("name")) throw conversation_error(400, "The project needs a name.");
    const auto id = input.contains("id") ? text_field(input, "id", 64) : new_record_id();
    if (!valid_record_id(id)) throw conversation_error(400, "Bad project id.");
    json files = json::array();
    if (input.contains("files")) {
        if (!input["files"].is_array() || input["files"].size() > max_files) throw conversation_error(400, "files must be a list of up to 200 files.");
        for (const auto & file : input["files"]) files.push_back(clean_file(file));
    }
    const auto now = now_ms();
    const json project = {{"id", id}, {"name", fields["name"]}, {"instructions", fields.value("instructions", std::string())}, {"model", fields.value("model", std::string())}, {"files", files},
        {"created_at", number_field(input, "created_at", now)}, {"updated_at", number_field(input, "updated_at", now)}, {"revision", 1}};
    std::lock_guard<std::mutex> lock(state->mutex);
    if (state->summaries.count(id)) throw conversation_error(409, "This project already exists.");
    if (state->summaries.size() >= max_projects) throw conversation_error(400, "There are too many projects. Delete projects that you do not need.");
    return state->write(project);
}

json project_store::update(const std::string & id, const json & changes, int64_t expected) {
    const auto fields = clean(changes);
    return state->change(id, [&](json & project) { project.update(fields); }, expected);
}

json project_store::add_file(const std::string & id, const json & input) {
    const auto file = clean_file(input);
    return state->change(id, [&](json & project) {
        auto & files = project["files"];
        // The same file again is a newer version of it, and keeps its place.
        for (auto & known : files) {
            if (known["name"] != file["name"]) continue;
            known["size"] = file["size"];
            known["text"] = file["text"];
            return;
        }
        if (files.size() >= max_files) throw conversation_error(400, "A project has up to 200 files.");
        files.push_back(file);
    });
}

json project_store::remove_file(const std::string & id, const std::string & file) {
    return state->change(id, [&](json & project) {
        json left = json::array();
        for (const auto & known : project["files"]) if (known["id"] != file) left.push_back(known);
        project["files"] = left;
    });
}

void project_store::remove(const std::string & id) {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (!state->summaries.count(id)) throw conversation_error(404, "The project was not found.");
    std::error_code error;
    fs::remove(state->file(id), error);
    if (error) throw conversation_error(500, "The project file could not be deleted. Another program may be using it.");
    state->summaries.erase(id);
    ++state->revision;
}

std::vector<json> project_store::all() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    std::vector<json> result;
    for (const auto & item : state->summaries) {
        try {
            result.push_back(state->load(item.first));
        } catch (const std::exception &) {
            // A damaged file cannot go into the backup.
        }
    }
    return result;
}

int64_t project_store::revision() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->revision;
}
}
