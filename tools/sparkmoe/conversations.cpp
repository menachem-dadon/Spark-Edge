// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "conversations.h"

#include "model-library.h"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <map>
#include <mutex>
#include <random>
#include <set>
#include <sstream>
#include <vector>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

int64_t now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string read_file(const fs::path & path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw conversation_error(404, "The conversation was not found.");
    std::ostringstream content;
    content << input.rdbuf();
    return content.str();
}

char lower_ascii(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c;
}

// The bytes of the Hebrew point or accent at this place, or 0. The punctuation between them (U+05BE, U+05C0, U+05C3) is text.
size_t hebrew_mark(const std::string & text, size_t at) {
    if (at + 1 >= text.size()) return 0;
    const auto first = static_cast<unsigned char>(text[at]), second = static_cast<unsigned char>(text[at + 1]);
    if (first == 0xD6) return (second >= 0x91 && second <= 0xBD) || second == 0xBF ? 2 : 0;
    if (first == 0xD7) return second == 0x81 || second == 0x82 || second == 0x84 || second == 0x85 || second == 0x87 ? 2 : 0;
    return 0;
}

bool continuation_byte(char c) {
    return (static_cast<unsigned char>(c) & 0xC0) == 0x80;
}

// A short piece of text around a match, cut on whole UTF-8 characters, on one line.
std::string snippet(const std::string & text, size_t at, size_t length) {
    size_t start = at > 40 ? at - 40 : 0;
    while (start > 0 && continuation_byte(text[start])) --start;
    size_t end = std::min(text.size(), at + length + 80);
    while (end < text.size() && continuation_byte(text[end])) ++end;
    std::string result = text.substr(start, end - start);
    std::replace_if(result.begin(), result.end(), [](char c) { return c == '\n' || c == '\r' || c == '\t'; }, ' ');
    return (start > 0 ? "..." : "") + result + (end < text.size() ? "..." : "");
}

const std::set<std::string> roles = {"system", "user", "assistant", "tool"};

// Checks a conversation sent by a window: the known fields with the right types, ids that can be trusted,
// and links between messages that point at messages of this conversation.
json clean(const json & input) {
    if (!input.is_object()) throw conversation_error(400, "Send the conversation as a JSON object.");
    json result = json::object();
    const auto name = input.value("name", std::string());
    if (name.size() > 1000) throw conversation_error(400, "The conversation name is too long.");
    result["name"] = name;
    result["pinned"] = input.value("pinned", false);
    result["model"] = input.contains("model") && input["model"].is_string() ? input["model"].get<std::string>() : std::string();
    result["settings"] = input.contains("settings") && input["settings"].is_object() ? input["settings"] : json::object();
    if (input.contains("forked_from") && input["forked_from"].is_string()) result["forked_from"] = input["forked_from"];
    if (input.contains("project") && input["project"].is_string() && valid_record_id(input["project"].get<std::string>())) result["project"] = input["project"];

    const json messages = input.contains("messages") ? input["messages"] : json::array();
    if (!messages.is_array()) throw conversation_error(400, "messages must be a list.");
    std::set<std::string> ids;
    for (const auto & message : messages) {
        if (!message.is_object()) throw conversation_error(400, "Each message must be a JSON object.");
        const auto id = message.value("id", std::string());
        if (!valid_record_id(id) || !ids.insert(id).second) throw conversation_error(400, "Each message needs its own id.");
        if (!roles.count(message.value("role", std::string()))) throw conversation_error(400, "Unknown message role.");
        if (!message.contains("content") || !message["content"].is_string()) throw conversation_error(400, "Each message needs content text.");
        if (message.contains("parent") && !message["parent"].is_null() && !message["parent"].is_string()) throw conversation_error(400, "parent must be a message id or null.");
        if (message.contains("children") && !message["children"].is_array()) throw conversation_error(400, "children must be a list of message ids.");
        if (message.contains("extra") && !message["extra"].is_array()) throw conversation_error(400, "extra must be a list.");
    }
    for (const auto & message : messages) {
        if (message.contains("parent") && message["parent"].is_string() && !ids.count(message["parent"].get<std::string>())) {
            throw conversation_error(400, "A message points at a parent that is not in the conversation.");
        }
        for (const auto & child : message.value("children", json::array())) {
            if (!child.is_string() || !ids.count(child.get<std::string>())) throw conversation_error(400, "A message points at a child that is not in the conversation.");
        }
    }
    result["messages"] = messages;
    const json current = input.contains("current") ? input["current"] : json(nullptr);
    if (!current.is_null() && (!current.is_string() || !ids.count(current.get<std::string>()))) {
        throw conversation_error(400, "current must be a message of the conversation or null.");
    }
    result["current"] = current;
    return result;
}

std::string base64(const std::string & bytes) {
    static const char digits[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string result;
    result.reserve((bytes.size() + 2) / 3 * 4);
    size_t i = 0;
    for (; i + 2 < bytes.size(); i += 3) {
        const uint32_t value = (uint8_t(bytes[i]) << 16) | (uint8_t(bytes[i + 1]) << 8) | uint8_t(bytes[i + 2]);
        for (int shift = 18; shift >= 0; shift -= 6) result.push_back(digits[(value >> shift) & 63]);
    }
    if (i < bytes.size()) {
        const uint32_t value = (uint8_t(bytes[i]) << 16) | (i + 1 < bytes.size() ? uint8_t(bytes[i + 1]) << 8 : 0);
        result.push_back(digits[(value >> 18) & 63]);
        result.push_back(digits[(value >> 12) & 63]);
        result.push_back(i + 1 < bytes.size() ? digits[(value >> 6) & 63] : '=');
        result.push_back('=');
    }
    return result;
}

// The ids of the stored files behind one attachment: the file itself, and the pages of a PDF file that was sent as images.
std::vector<std::string> files_of(const json & extra) {
    std::vector<std::string> result;
    if (extra.contains("attachment") && extra["attachment"].is_string()) result.push_back(extra["attachment"].get<std::string>());
    if (extra.contains("pages") && extra["pages"].is_array()) {
        for (const auto & page : extra["pages"]) if (page.is_string()) result.push_back(page.get<std::string>());
    }
    return result;
}

// The attachment ids that the messages of a conversation use.
std::set<std::string> attachments_of(const json & conversation) {
    std::set<std::string> result;
    for (const auto & message : conversation.value("messages", json::array())) {
        for (const auto & item : message.value("extra", json::array())) {
            if (!item.is_object()) continue;
            const auto ids = files_of(item);
            result.insert(ids.begin(), ids.end());
        }
    }
    return result;
}

std::vector<conversation_text> texts_of(const json & conversation) {
    std::vector<conversation_text> result;
    for (const auto & message : conversation.value("messages", json::array())) {
        const auto id = message.value("id", std::string()), role = message.value("role", std::string());
        if (auto text = message.value("content", std::string()); !text.empty()) result.push_back({id, role, false, std::move(text)});
        for (const auto & item : message.value("extra", json::array())) {
            if (!item.is_object()) continue;
            if (item.contains("name") && item["name"].is_string()) result.push_back({id, role, true, item["name"].get<std::string>()});
            // The words of a voice message.
            if (item.contains("transcript") && item["transcript"].is_string()) result.push_back({id, role, false, item["transcript"].get<std::string>()});
        }
    }
    return result;
}
}

bool valid_record_id(const std::string & id) {
    if (id.empty() || id.size() > 64) return false;
    return std::all_of(id.begin(), id.end(), [](unsigned char c) { return std::isalnum(c) || c == '-' || c == '_'; });
}

std::string new_record_id() {
    static std::mutex mutex;
    static std::mt19937_64 generator{std::random_device{}()};
    std::lock_guard<std::mutex> lock(mutex);
    std::ostringstream text;
    text << std::hex;
    for (int i = 0; i < 2; ++i) {
        const uint64_t value = generator();
        for (int shift = 60; shift >= 0; shift -= 4) text << ((value >> shift) & 0xF);
    }
    return text.str();
}

std::string fold_search(const std::string & text) {
    std::string result;
    result.reserve(text.size());
    for (size_t i = 0; i < text.size();) {
        if (const size_t mark = hebrew_mark(text, i)) i += mark;
        else result.push_back(lower_ascii(text[i++]));
    }
    return result;
}

text_match find_folded(const std::string & text, const std::string & needle, size_t from) {
    if (needle.empty()) return {};
    for (size_t start = from; start < text.size(); ++start) {
        if (lower_ascii(text[start]) != needle[0]) continue;
        size_t at = start, found = 0;
        while (at < text.size() && found < needle.size()) {
            if (const size_t mark = found ? hebrew_mark(text, at) : 0) at += mark;
            else if (lower_ascii(text[at]) != needle[found]) break;
            else ++at, ++found;
        }
        if (found < needle.size()) continue;
        // The points of the last letter belong to the match.
        while (const size_t mark = hebrew_mark(text, at)) at += mark;
        return {start, at - start};
    }
    return {};
}

struct conversation_store::impl {
    fs::path live;
    fs::path trash;
    fs::path files;
    mutable std::mutex mutex;
    int64_t revision = 1;
    // Summaries of the conversations, kept in memory so the list does not read every file.
    std::map<std::string, json> summaries;
    std::map<std::string, json> trashed;
    // The texts to search in, read from the files by the first search.
    mutable std::map<std::string, std::vector<conversation_text>> texts;

    static json summary(const std::string & id, const json & conversation) {
        json result = {
            {"id", id},
            {"name", conversation.value("name", std::string())},
            {"created_at", conversation.value("created_at", int64_t{0})},
            {"updated_at", conversation.value("updated_at", int64_t{0})},
            {"pinned", conversation.value("pinned", false)},
            {"model", conversation.value("model", std::string())},
            {"messages", conversation.value("messages", json::array()).size()},
            {"revision", conversation.value("revision", int64_t{1})},
        };
        if (conversation.contains("forked_from")) result["forked_from"] = conversation["forked_from"];
        if (conversation.value("settings", json::object()).contains("compare")) result["compare"] = true;
        if (conversation.contains("project")) result["project"] = conversation["project"];
        if (conversation.contains("deleted_at")) result["deleted_at"] = conversation["deleted_at"];
        return result;
    }

    fs::path file(const std::string & id, bool in_trash) const {
        if (!valid_record_id(id)) throw conversation_error(400, "Bad conversation id.");
        return (in_trash ? trash : live) / (id + ".json");
    }

    json load(const std::string & id, bool in_trash) const {
        const auto path = file(id, in_trash);
        if (!fs::exists(path)) throw conversation_error(404, "The conversation was not found.");
        try {
            return json::parse(read_file(path));
        } catch (const json::exception &) {
            throw conversation_error(500, "The conversation file is damaged.");
        }
    }

    void write(const std::string & id, const json & conversation, bool in_trash) {
        const auto text = conversation.dump();
        if (text.size() > max_conversation_bytes) throw conversation_error(413, "The conversation is too large to save.");
        atomic_write(file(id, in_trash), text, false);
        (in_trash ? trashed : summaries)[id] = summary(id, conversation);
        texts.erase(id);
        ++revision;
    }

    const std::vector<conversation_text> & searchable(const std::string & id, bool in_trash) const {
        const auto known = texts.find(id);
        if (known != texts.end()) return known->second;
        std::vector<conversation_text> read;
        try {
            read = texts_of(load(id, in_trash));
        } catch (const std::exception &) {
            // A damaged file has nothing to find.
        }
        return texts[id] = std::move(read);
    }

    // Deletes conversations of the recycle bin for good, with the files that only they use. Returns how many went.
    size_t drop_trashed(const std::vector<std::string> & ids) {
        std::set<std::string> unused;
        size_t count = 0;
        for (const auto & id : ids) {
            std::set<std::string> used;
            try {
                used = attachments_of(load(id, true));
            } catch (const std::exception &) {
                // A damaged file: the files that it used stay.
            }
            std::error_code error;
            fs::remove(file(id, true), error);
            // A file that another program holds stays in the list, so the user knows that it is still there.
            if (error) continue;
            unused.insert(used.begin(), used.end());
            trashed.erase(id);
            texts.erase(id);
            ++count;
        }
        if (count == 0) return 0;
        drop_unused_attachments(unused);
        ++revision;
        return count;
    }

    // Deletes the attached files that no conversation, live or in the recycle bin, still uses.
    void drop_unused_attachments(const std::set<std::string> & candidates) {
        if (candidates.empty()) return;
        std::set<std::string> used;
        for (const auto * folder : {&live, &trash}) {
            for (const auto & entry : fs::directory_iterator(*folder)) {
                if (entry.path().extension() != ".json") continue;
                try {
                    const auto ids = attachments_of(json::parse(read_file(entry.path())));
                    used.insert(ids.begin(), ids.end());
                } catch (const std::exception &) {
                    // A damaged file keeps nothing alive.
                }
            }
        }
        for (const auto & id : candidates) {
            if (used.count(id) || !valid_record_id(id)) continue;
            std::error_code ignored;
            fs::remove(files / id, ignored);
            fs::remove(files / (id + ".json"), ignored);
        }
    }
};

conversation_store::conversation_store(const fs::path & data) : state(std::make_unique<impl>()) {
    state->live = data / "conversations";
    state->trash = state->live / "trash";
    state->files = data / "attachments";
    fs::create_directories(state->trash);
    fs::create_directories(state->files);
    for (const bool in_trash : {false, true}) {
        for (const auto & entry : fs::directory_iterator(in_trash ? state->trash : state->live)) {
            const auto id = entry.path().stem().string();
            if (!entry.is_regular_file() || entry.path().extension() != ".json" || !valid_record_id(id)) continue;
            try {
                (in_trash ? state->trashed : state->summaries)[id] = impl::summary(id, json::parse(read_file(entry.path())));
            } catch (const std::exception &) {
                // A damaged file stays on the drive for the user, but is not listed.
            }
        }
    }
}

conversation_store::~conversation_store() = default;

json conversation_store::list(const std::string & query, bool trash) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto & source = trash ? state->trashed : state->summaries;
    std::vector<json> items;
    const auto needle = fold_search(query);
    for (const auto & [id, summary] : source) {
        if (needle.empty()) {
            items.push_back(summary);
            continue;
        }
        json item = summary;
        if (find_folded(summary.value("name", std::string()), needle)) item["match"] = "name";
        size_t matches = 0;
        std::string last;
        for (const auto & text : state->searchable(id, trash)) {
            // A message counts once, also when its text and the name of its file both have the words.
            if (text.message == last) continue;
            const auto found = find_folded(text.text, needle);
            if (!found) continue;
            last = text.message;
            if (++matches > 1) continue;
            if (!item.contains("match")) item["match"] = text.file ? "file" : "message";
            item["message"] = text.message;
            item["snippet"] = snippet(text.text, found.at, found.length);
        }
        if (matches) item["matches"] = matches;
        if (item.contains("match")) items.push_back(std::move(item));
    }
    const char * key = trash ? "deleted_at" : "updated_at";
    std::stable_sort(items.begin(), items.end(), [key](const json & a, const json & b) { return a.value(key, int64_t{0}) > b.value(key, int64_t{0}); });
    json result = json::array();
    for (auto & item : items) result.push_back(std::move(item));
    return {{"conversations", result}, {"revision", state->revision}};
}

void conversation_store::each_text(const std::function<void(const json &, const std::vector<conversation_text> &)> & visit) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    for (const auto & [id, summary] : state->summaries) visit(summary, state->searchable(id, false));
}

json conversation_store::get(const std::string & id) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    auto conversation = state->load(id, false);
    conversation["id"] = id;
    return conversation;
}

json conversation_store::create(const json & input) {
    auto conversation = clean(input);
    std::lock_guard<std::mutex> lock(state->mutex);
    std::string id = input.contains("id") && input["id"].is_string() ? input["id"].get<std::string>() : new_record_id();
    if (!valid_record_id(id)) throw conversation_error(400, "Bad conversation id.");
    if (state->summaries.count(id) || state->trashed.count(id)) throw conversation_error(409, "A conversation with this id already exists.");
    const int64_t now = now_ms();
    const auto time = [&input, now](const char * name) -> int64_t {
        if (input.contains(name) && input[name].is_number_integer() && input[name].get<int64_t>() > 0) return input[name].get<int64_t>();
        return now;
    };
    json stored = {{"id", id}};
    stored.update(conversation);
    stored["created_at"] = time("created_at");
    stored["updated_at"] = time("updated_at");
    stored["revision"] = 1;
    state->write(id, stored, false);
    return stored;
}

json conversation_store::save(const std::string & id, const json & input, int64_t revision) {
    auto conversation = clean(input);
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto current = state->load(id, false);
    if (current.value("revision", int64_t{1}) != revision) throw conversation_error(409, "The conversation changed in another window. Reload it before saving.");
    json stored = {{"id", id}};
    stored.update(conversation);
    stored["created_at"] = current.value("created_at", now_ms());
    // The date of the last activity, which orders the list. Showing another version of an answer or changing a setting keeps it.
    const bool same = stored.value("messages", json::array()) == current.value("messages", json::array());
    stored["updated_at"] = same ? current.value("updated_at", now_ms()) : now_ms();
    stored["revision"] = revision + 1;
    state->write(id, stored, false);
    return stored;
}

json conversation_store::update(const std::string & id, const json & changes, int64_t revision) {
    if (!changes.is_object()) throw conversation_error(400, "Send the changes as a JSON object.");
    std::lock_guard<std::mutex> lock(state->mutex);
    auto stored = state->load(id, false);
    if (stored.value("revision", int64_t{1}) != revision) throw conversation_error(409, "The conversation changed in another window. Reload it before saving.");
    if (changes.contains("name")) {
        if (!changes["name"].is_string() || changes["name"].get<std::string>().size() > 1000) throw conversation_error(400, "The conversation name is too long.");
        stored["name"] = changes["name"];
    }
    if (changes.contains("pinned")) {
        if (!changes["pinned"].is_boolean()) throw conversation_error(400, "pinned must be true or false.");
        stored["pinned"] = changes["pinned"];
    }
    if (changes.contains("project")) {
        const auto project = changes["project"].is_string() ? changes["project"].get<std::string>() : std::string();
        if (project.empty()) stored.erase("project");
        else if (valid_record_id(project)) stored["project"] = project;
        else throw conversation_error(400, "Bad project id.");
    }
    stored["revision"] = revision + 1;
    state->write(id, stored, false);
    return impl::summary(id, stored);
}

size_t conversation_store::leave_project(const std::string & project) {
    std::lock_guard<std::mutex> lock(state->mutex);
    size_t count = 0;
    for (const bool in_trash : {false, true}) {
        std::vector<std::string> ids;
        for (const auto & [id, summary] : in_trash ? state->trashed : state->summaries) if (summary.value("project", std::string()) == project) ids.push_back(id);
        for (const auto & id : ids) {
            try {
                auto stored = state->load(id, in_trash);
                stored.erase("project");
                stored["revision"] = stored.value("revision", int64_t{1}) + 1;
                state->write(id, stored, in_trash);
                ++count;
            } catch (const std::exception &) {
                // One file that cannot be written does not keep the others in the project. A project that is not there counts as none.
            }
        }
    }
    return count;
}

void conversation_store::remove(const std::string & id, bool permanent) {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (state->summaries.count(id)) {
        auto stored = state->load(id, false);
        stored["deleted_at"] = now_ms();
        state->write(id, stored, true);
        std::error_code ignored;
        fs::remove(state->file(id, false), ignored);
        state->summaries.erase(id);
        if (!permanent) return;
    }
    if (!state->trashed.count(id)) throw conversation_error(404, "The conversation was not found.");
    if (state->drop_trashed({id}) == 0) throw conversation_error(500, "The conversation file could not be deleted. Another program may be using it.");
}

size_t conversation_store::clean_trash(int64_t days) {
    if (days <= 0) return 0;
    std::lock_guard<std::mutex> lock(state->mutex);
    const int64_t expired = now_ms() - days * 24 * 60 * 60 * 1000;
    std::vector<std::string> ids;
    for (const auto & [id, summary] : state->trashed) {
        // Without the time of the deletion nobody knows how long it is there.
        const auto deleted = summary.value("deleted_at", int64_t{0});
        if (deleted > 0 && deleted < expired) ids.push_back(id);
    }
    return state->drop_trashed(ids);
}

size_t conversation_store::empty_trash() {
    std::lock_guard<std::mutex> lock(state->mutex);
    std::vector<std::string> ids;
    for (const auto & item : state->trashed) ids.push_back(item.first);
    return state->drop_trashed(ids);
}

json conversation_store::restore(const std::string & id) {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (!state->trashed.count(id)) throw conversation_error(404, "The conversation is not in the recycle bin.");
    auto stored = state->load(id, true);
    stored.erase("deleted_at");
    stored["revision"] = stored.value("revision", int64_t{1}) + 1;
    state->write(id, stored, false);
    std::error_code ignored;
    fs::remove(state->file(id, true), ignored);
    state->trashed.erase(id);
    return impl::summary(id, stored);
}

json conversation_store::add_attachment(const std::string & name, const std::string & mime, const std::string & bytes) {
    if (bytes.empty()) throw conversation_error(400, "The file is empty.");
    if (bytes.size() > max_attachment_bytes) throw conversation_error(413, "The file is too large to attach.");
    if (name.empty() || name.size() > 255) throw conversation_error(400, "The file needs a name of up to 255 characters.");
    const auto id = new_record_id();
    json meta = {{"id", id}, {"name", name}, {"mime", mime.empty() ? "application/octet-stream" : mime}, {"size", bytes.size()}, {"created_at", now_ms()}};
    std::lock_guard<std::mutex> lock(state->mutex);
    atomic_write(state->files / id, bytes, false);
    atomic_write(state->files / (id + ".json"), meta.dump(), false);
    return meta;
}

conversation_store::attachment conversation_store::read_attachment(const std::string & id) const {
    if (!valid_record_id(id)) throw conversation_error(400, "Bad file id.");
    std::lock_guard<std::mutex> lock(state->mutex);
    const auto meta_path = state->files / (id + ".json");
    if (!fs::exists(meta_path) || !fs::exists(state->files / id)) throw conversation_error(404, "The file was not found.");
    const auto meta = json::parse(read_file(meta_path));
    return {meta.value("name", id), meta.value("mime", std::string("application/octet-stream")), read_file(state->files / id)};
}

size_t conversation_store::backup(const fs::path & target, const std::vector<json> & more) const {
    std::vector<std::string> ids;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        for (const auto & item : state->summaries) ids.push_back(item.first);
    }
    std::ofstream output(target, std::ios::binary | std::ios::trunc);
    if (!output) throw conversation_error(500, "The backup file cannot be written.");
    const auto line = [&](const json & value) { output << value.dump(-1, ' ', false, json::error_handler_t::replace) << '\n'; };
    line({{"type", "spark-edge-conversations"}, {"version", 1}});
    std::set<std::string> written;
    size_t count = 0;
    for (const auto & id : ids) {
        json conversation;
        try {
            std::lock_guard<std::mutex> lock(state->mutex);
            conversation = state->load(id, false);
        } catch (const std::exception &) {
            continue; // deleted since the list was read, or damaged
        }
        for (const auto & message : conversation.value("messages", json::array())) {
            for (const auto & extra : message.value("extra", json::array())) {
                if (!extra.is_object()) continue;
                for (const auto & file : files_of(extra)) {
                    if (!written.insert(file).second) continue;
                    try {
                        const auto stored = read_attachment(file);
                        const auto name = extra.contains("name") && extra["name"].is_string() ? extra["name"].get<std::string>() : stored.name;
                        line({{"type", "file"}, {"id", file}, {"name", name}, {"data", "data:" + stored.mime + ";base64," + base64(stored.bytes)}});
                    } catch (const std::exception &) {
                        // A missing file: the import counts it as missing.
                    }
                }
            }
        }
        conversation.erase("revision");
        conversation.erase("deleted_at");
        line({{"type", "conversation"}, {"conversation", conversation}});
        ++count;
    }
    for (const auto & record : more) line(record);
    output.flush();
    if (!output) throw conversation_error(500, "Writing the backup failed. The drive may be full.");
    return count;
}

bool conversation_store::copy_to(const fs::path & folder) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (fs::exists(folder)) return true;
    const std::pair<fs::path, fs::path> parts[] = {{state->live, "conversations"}, {state->trash, fs::path("conversations") / "trash"}, {state->files, "attachments"}};
    const auto has_files = [](const fs::path & path) {
        return std::any_of(fs::directory_iterator(path), fs::directory_iterator(), [](const fs::directory_entry & entry) { return entry.is_regular_file(); });
    };
    if (std::none_of(std::begin(parts), std::end(parts), [&](const auto & part) { return has_files(part.first); })) return false;
    // The name changes only when every file is there, so a copy that stopped in the middle never looks finished.
    auto partial = folder;
    partial += ".partial";
    fs::remove_all(partial);
    try {
        for (const auto & [from, to] : parts) {
            fs::create_directories(partial / to);
            for (const auto & entry : fs::directory_iterator(from)) if (entry.is_regular_file()) fs::copy_file(entry.path(), partial / to / entry.path().filename());
        }
        fs::rename(partial, folder);
    } catch (...) {
        std::error_code ignored;
        fs::remove_all(partial, ignored);
        throw;
    }
    return true;
}

void conversation_store::remove_all() {
    std::lock_guard<std::mutex> lock(state->mutex);
    for (const auto & folder : {state->live, state->trash, state->files}) {
        std::error_code error;
        for (fs::directory_iterator it(folder, error), end; !error && it != end; it.increment(error)) {
            std::error_code ignored;
            if (it->is_regular_file(ignored)) fs::remove(it->path(), ignored);
        }
    }
    state->summaries.clear();
    state->trashed.clear();
    state->texts.clear();
    ++state->revision;
}

int64_t conversation_store::revision() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->revision;
}

uint64_t conversation_store::bytes() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    uint64_t total = 0;
    for (const auto & folder : {state->live, state->trash, state->files}) {
        std::error_code error;
        for (fs::directory_iterator it(folder, error), end; !error && it != end; it.increment(error)) {
            std::error_code size_error;
            if (!it->is_regular_file(size_error)) continue;
            const auto size = it->file_size(size_error);
            if (!size_error) total += size;
        }
    }
    return total;
}
}
