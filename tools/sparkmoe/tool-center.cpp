// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "tool-center.h"
#include "child-process.h"
#include "httplib.h"
#include <algorithm>
#include <atomic>
#include <cctype>
#include <condition_variable>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>
#include <mutex>
#include <random>
#include <set>
#include <sstream>
#include <thread>
#include <vector>
#if defined(_WIN32)
#    include <windows.h>
#endif

namespace sparkmoe {
using json = nlohmann::ordered_json;
using milliseconds = std::chrono::milliseconds;
using steady = std::chrono::steady_clock;
namespace fs = std::filesystem;

namespace {
constexpr size_t max_text = 1000000;
constexpr size_t max_files = 50000;

std::string utf8(const fs::path & path) { return path.u8string(); }

std::string lower(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(c < 128 ? std::tolower(c) : c); });
    return text;
}

std::string text_or(const json & object, const char * key, const std::string & fallback = "") {
    return object.is_object() && object.contains(key) && object[key].is_string() ? object[key].get<std::string>() : fallback;
}

std::string dump(const json & value, int indent = -1) { return value.dump(indent, ' ', false, json::error_handler_t::replace); }

std::string shortened(std::string text) {
    if (text.size() <= max_text) return text;
    size_t size = max_text;
    while (size && (static_cast<unsigned char>(text[size]) & 0xC0) == 0x80) --size;
    text.resize(size);
    return text + "\n[The rest was cut because the result is too long.]";
}

json function_definition(const std::string & name, const std::string & description, const json & properties, const json & required) {
    json parameters = {{"type", "object"}, {"properties", properties.is_null() ? json::object() : properties}};
    if (!required.empty()) parameters["required"] = required;
    return {{"type", "function"}, {"function", {{"name", name}, {"description", description}, {"parameters", parameters}}}};
}

// Media types that a model can get as an attachment, by the end of the file name.
std::string media_type(const std::string & name) {
    static const std::map<std::string, std::string> known = {{".png", "image/png"}, {".jpg", "image/jpeg"}, {".jpeg", "image/jpeg"}, {".gif", "image/gif"},
        {".webp", "image/webp"}, {".bmp", "image/bmp"}, {".svg", "image/svg+xml"}, {".wav", "audio/wav"}, {".mp3", "audio/mpeg"}, {".mp4", "video/mp4"}, {".webm", "video/webm"},
        {".mov", "video/quicktime"}, {".mkv", "video/x-matroska"}, {".pdf", "application/pdf"}};
    const size_t dot = name.rfind('.');
    const auto found = dot == std::string::npos ? known.end() : known.find(lower(name.substr(dot)));
    return found == known.end() ? "" : found->second;
}

std::string decode_base64(const std::string & text) {
    std::string result;
    unsigned value = 0;
    int bits = 0;
    for (const char c : text) {
        int digit;
        if (c >= 'A' && c <= 'Z') digit = c - 'A';
        else if (c >= 'a' && c <= 'z') digit = c - 'a' + 26;
        else if (c >= '0' && c <= '9') digit = c - '0' + 52;
        else if (c == '+' || c == '-') digit = 62;
        else if (c == '/' || c == '_') digit = 63;
        else if (c == '=' || c == '\r' || c == '\n') continue;
        else return {};
        value = value << 6 | static_cast<unsigned>(digit);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            result += static_cast<char>(value >> bits & 0xFF);
        }
    }
    return result;
}

std::string extension_of(const std::string & mime) {
    const size_t slash = mime.find('/');
    std::string end = slash == std::string::npos ? "bin" : mime.substr(slash + 1);
    end = end.substr(0, end.find_first_of("+; "));
    if (end == "jpeg") return "jpg";
    if (end == "mpeg") return "mp3";
    return end.empty() ? "bin" : end;
}

// Folders that hold what tools made, not what the user wrote.
bool skipped_folder(const std::string & name) {
    static const std::set<std::string> known = {".git", ".svn", ".hg", "node_modules", "__pycache__", ".venv", "venv", ".cache", ".idea", ".vs", ".svelte-kit", ".next",
        "$recycle.bin", "system volume information"};
    return known.count(lower(name)) > 0;
}

json current_time() {
    const auto now = std::chrono::system_clock::now();
    const std::time_t seconds = std::chrono::system_clock::to_time_t(now);
    std::tm local{}, utc{};
#if defined(_WIN32)
    localtime_s(&local, &seconds);
    gmtime_s(&utc, &seconds);
#else
    localtime_r(&seconds, &local);
    gmtime_r(&seconds, &utc);
#endif
    std::tm copy = utc;
    copy.tm_isdst = local.tm_isdst;
    const int offset = static_cast<int>(std::difftime(std::mktime(&local), std::mktime(&copy)) / 60);
    static const char * const days[] = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
    char text[40], zone[16], universal[40];
    std::strftime(text, sizeof(text), "%Y-%m-%dT%H:%M:%S", &local);
    std::strftime(universal, sizeof(universal), "%Y-%m-%dT%H:%M:%SZ", &utc);
    std::snprintf(zone, sizeof(zone), "%c%02d:%02d", offset < 0 ? '-' : '+', std::abs(offset) / 60, std::abs(offset) % 60);
    return {{"local_time", std::string(text) + zone}, {"day_of_week", days[local.tm_wday]}, {"utc_time", universal}};
}

std::string local_date(int64_t milliseconds_since_1970) {
    const std::time_t when = static_cast<std::time_t>(milliseconds_since_1970 / 1000);
    std::tm date{};
#if defined(_WIN32)
    localtime_s(&date, &when);
#else
    localtime_r(&when, &date);
#endif
    char text[16];
    std::strftime(text, sizeof(text), "%Y-%m-%d", &date);
    return text;
}

// The part of a message around a word, without cutting a UTF-8 character in two.
std::string excerpt(const std::string & text, size_t at) {
    const auto boundary = [&](size_t position) {
        position = std::min(position, text.size());
        while (position && position < text.size() && (static_cast<unsigned char>(text[position]) & 0xC0) == 0x80) --position;
        return position;
    };
    const size_t begin = boundary(at > 250 ? at - 250 : 0), end = boundary(at + 450);
    return (begin ? "..." : "") + text.substr(begin, end - begin) + (end < text.size() ? "..." : "");
}

struct own_tool {
    const char * name;
    const char * kind;
    json definition;
};

own_tool computer_tool() {
    return {"computer_status", "read", function_definition("computer_status", "Get the state of this computer and of the local model engine: free memory, the models in the library and which "
        "are loaded, and the drive. Read only.", nullptr, json::array())};
}
own_tool time_tool() {
    return {"current_time", "read", function_definition("current_time", "Get the current local date, time, day of the week and time zone.", nullptr, json::array())};
}
own_tool search_tool() {
    return {"search_conversations", "read", function_definition("search_conversations", "Search the earlier conversations of the user with this app, to recall what was already discussed. "
        "Returns the best matches with short excerpts.", {{"query", {{"type", "string"}, {"description", "Words to look for, in the language of the conversation"}}},
            {"limit", {{"type", "integer"}, {"description", "How many conversations to return (default 5, at most 20)"}}}}, {"query"})};
}
own_tool media_tool() {
    return {"read_media", "read", function_definition("read_media", "Read an image (png, jpg, jpeg, gif) or a sound (wav, mp3) from the working folder and attach it to the conversation, so you "
        "can see or hear it.", {{"path", {{"type", "string"}, {"description", "Path of the file, relative to the working folder"}}}}, {"path"})};
}
}

json tool_settings::initialize(json saved, bool existing_profile) {
    if (!saved.is_object()) saved = json::object();
    if (saved.contains("version") && saved["version"] == 1) return saved;
    const auto fill = [&](const char * section, const char * key, const json & fallback) {
        auto & data = saved[section];
        if (!data.is_object()) data = json::object();
        if (!data.contains(key) || data[key].type() != fallback.type()) data[key] = fallback;
    };
    for (const char * name : {"computer", "conversations", "time", "math"}) fill("builtin", name, existing_profile);
    auto & builtin = saved["builtin"];
    const auto javascript = text_or(builtin, "javascript");
    if (javascript != "ask" && javascript != "always" && javascript != "block") builtin["javascript"] = existing_profile ? "always" : "block";
    fill("builtin", "attachments", existing_profile);
    fill("folder", "read", existing_profile);
    fill("folder", "enabled", existing_profile);
    fill("behavior", "mcp", existing_profile);
    saved["version"] = 1;
    return saved;
}

tool_settings tool_settings::from(const json & saved) {
    tool_settings result;
    const auto part = [&](const char * name) { return saved.is_object() && saved.contains(name) && saved[name].is_object() ? saved[name] : json::object(); };
    const auto flag = [](const json & object, const char * key, bool & value) { if (object.contains(key) && object[key].is_boolean()) value = object[key]; };
    const auto number = [](const json & object, const char * key, int & value, int low, int high) {
        if (object.contains(key) && object[key].is_number()) value = static_cast<int>(std::clamp(object[key].get<double>(), static_cast<double>(low), static_cast<double>(high)));
    };
    const json builtin = part("builtin"), folder = part("folder"), behavior = part("behavior");
    flag(builtin, "computer", result.computer);
    flag(builtin, "conversations", result.conversations);
    flag(builtin, "time", result.time);
    const std::string path = text_or(folder, "path");
    if (!path.empty()) {
        try { result.folder = fs::u8path(path); } catch (const std::exception &) {}
    }
    flag(folder, "enabled", result.folder_enabled);
    flag(folder, "read", result.folder_read);
    flag(folder, "write", result.folder_write);
    flag(folder, "shell", result.folder_shell);
    number(folder, "depth", result.mention_depth, 1, 20);
    flag(behavior, "mcp", result.mcp);
    flag(behavior, "approve_changes", result.approve_changes);
    number(behavior, "timeout", result.timeout_seconds, 0, 3600);
    return result;
}

std::string effective_permission(const std::string & chosen, const std::string & kind, bool approve_changes) {
    if (chosen == "block") return "block";
    if (chosen != "always") return "ask";
    return approve_changes && kind != "read" ? "ask" : "always";
}

fs::path path_in_folder(const fs::path & folder, const std::string & text) {
    std::error_code error;
    const fs::path root = fs::canonical(folder, error);
    if (folder.empty() || error || !fs::is_directory(root, error)) throw tool_error(409, "folder", "The working folder was not found. Choose a folder in Tools.");
    const tool_error outside(403, "outside", "The path is outside the working folder. Use a path relative to it, such as \".\" or \"notes/today.md\".");
    if (std::any_of(text.begin(), text.end(), [](unsigned char c) { return c < 32; })) throw outside;
    fs::path asked;
    try { asked = fs::u8path(text.empty() ? "." : text); } catch (const std::exception &) { throw outside; }
    // "C:name" depends on a current folder that is not ours.
    if (asked.has_root_name() && !asked.is_absolute()) throw outside;
    // Another drive or a network address is refused before Windows touches it, because asking a remote computer for a file signs in to it.
    const auto drive = [](const fs::path & path) { return lower(utf8(path.root_name())); };
    if (asked.has_root_name() && drive(asked) != drive(root) && drive(asked) != drive(folder)) throw outside;
    const fs::path full = fs::weakly_canonical(asked.is_absolute() ? asked : root / asked, error);
    if (error) throw outside;
    auto part = full.begin();
    for (const auto & expected : root) {
        // A root such as "D:\" ends with an empty part.
        if (expected.empty()) continue;
        if (part == full.end()) throw outside;
#if defined(_WIN32)
        if (CompareStringOrdinal(expected.c_str(), -1, part->c_str(), -1, TRUE) != CSTR_EQUAL) throw outside;
#else
        if (expected != *part) throw outside;
#endif
        ++part;
    }
#if defined(_WIN32)
    // "name:stream" is a hidden part of a file.
    for (; part != full.end(); ++part) if (part->native().find(L':') != std::wstring::npos) throw outside;
#endif
    return full;
}

struct tool_center::impl {
    options settings;
    mcp_hub & servers;
    conversation_store & conversations;

    impl(options settings, mcp_hub & servers, conversation_store & conversations) : settings(std::move(settings)), servers(servers), conversations(conversations) {}

    // The process that runs the folder tools.
    std::mutex host_mutex;
    std::unique_ptr<child_process> host;
    int host_port = 0;
    std::string host_key;
    json host_tools = json::array();
    std::string host_error;
    steady::time_point host_failed{};

    std::mutex files_mutex;
    fs::path files_folder;
    int files_depth = 0;
    steady::time_point files_at{};
    json files_list = json::array();
    bool files_cut = false;

    void log(const std::string & text) const { if (settings.log) settings.log(text); }
    tool_settings current() const {
        auto result = tool_settings::from(settings.settings ? settings.settings() : json::object());
        if (result.folder_enabled && result.folder.empty() && !settings.default_folder.empty()) {
            result.folder = settings.default_folder;
            result.folder_default = true;
            std::error_code error;
            fs::create_directories(result.folder, error);
        }
        return result;
    }

    httplib::Headers host_headers() const { return {{"Authorization", "Bearer " + host_key}}; }

    static int free_port() {
        const auto probe = socket(AF_INET, SOCK_STREAM, 0);
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        socklen_t size = sizeof(address);
        const bool found = bind(probe, reinterpret_cast<sockaddr *>(&address), size) == 0 && getsockname(probe, reinterpret_cast<sockaddr *>(&address), &size) == 0;
#if defined(_WIN32)
        closesocket(probe);
#else
        close(probe);
#endif
        return found ? ntohs(address.sin_port) : 0;
    }

    // Starts the process when it does not run. Returns false, with host_error, when that is not possible.
    bool ensure_host_locked() {
        if (host && host->running()) return true;
        // Does not try again at every question while something is broken.
        if (!host_error.empty() && steady::now() - host_failed < std::chrono::seconds(10)) return false;
        host.reset();
        host_error.clear();
        try {
            if (!fs::is_regular_file(settings.engine)) throw std::runtime_error("llama-server was not found next to the manager.");
            std::random_device random;
            std::ostringstream key;
            for (int i = 0; i < 8; ++i) key << std::hex << random();
            host_key = key.str();
            host_port = free_port();
            if (host_port <= 0) throw std::runtime_error("No free port.");
            child_process::options process;
            process.arguments = {utf8(settings.engine), "--host", "127.0.0.1", "--port", std::to_string(host_port), "--no-webui", "--tools",
                "read_file,file_glob_search,grep_search,write_file,edit_file,exec_shell_command,background_task"};
            // The key goes in the environment, because other programs can read a command line. The empty cache folder keeps it from looking for models.
            process.environment = {{"LLAMA_API_KEY", host_key}, {"LLAMA_CACHE", utf8(fs::temp_directory_path() / "spark-edge-tools")},
                // A folder from elsewhere may carry git settings that start programs when its files are listed.
                {"GIT_CONFIG_COUNT", "1"}, {"GIT_CONFIG_KEY_0", "core.fsmonitor"}, {"GIT_CONFIG_VALUE_0", "false"}};
            process.directory = settings.engine.parent_path();
            auto last_lines = std::make_shared<std::pair<std::mutex, std::string>>();
            const auto remember = [last_lines](std::string && line) {
                std::lock_guard<std::mutex> lock(last_lines->first);
                last_lines->second = std::move(line);
            };
            process.on_output = remember;
            process.on_error = remember;
            host = std::make_unique<child_process>(std::move(process));
            httplib::Client client("127.0.0.1", host_port);
            client.set_connection_timeout(0, 300000);
            client.set_read_timeout(5);
            std::string last_answer;
            for (const auto until = steady::now() + std::chrono::seconds(20); steady::now() < until && host->running(); std::this_thread::sleep_for(milliseconds(30))) {
                const auto answer = client.Get("/tools", host_headers());
                if (!answer || answer->status != 200) {
                    last_answer = answer ? "HTTP " + std::to_string(answer->status) : httplib::to_string(answer.error());
                    continue;
                }
                host_tools = json::parse(answer->body);
                return true;
            }
            std::lock_guard<std::mutex> lock(last_lines->first);
            throw std::runtime_error("The folder tools did not start (" + last_answer + "). " + last_lines->second);
        } catch (const std::exception & error) {
            host.reset();
            host_error = error.what();
            host_failed = steady::now();
            log("Folder tools: " + host_error);
            return false;
        }
    }

    // Which folder tools are on, with the group they belong to.
    static const char * folder_kind(const std::string & name, const tool_settings & choice) {
        if (name == "read_file" || name == "file_glob_search" || name == "grep_search") return choice.folder_read ? "read" : nullptr;
        if (name == "write_file" || name == "edit_file") return choice.folder_write ? "files" : nullptr;
        if (name == "exec_shell_command") return choice.folder_shell ? "act" : nullptr;
        // Reads and stops only the background commands of the same conversation, and each of them was approved.
        if (name == "background_task") return choice.folder_shell ? "read" : nullptr;
        return nullptr;
    }

    json all_tools(const tool_settings & choice) {
        json tools = json::array();
        std::set<std::string> names = {"run_javascript", "symbolic_math", "read_attachment"};
        const auto add = [&](const std::string & source, const std::string & kind, const std::string & chosen, const json & definition) {
            const std::string name = definition["function"]["name"];
            names.insert(name);
            tools.push_back({{"name", name}, {"source", source}, {"tool", name}, {"kind", kind}, {"permission", effective_permission(chosen, kind, choice.approve_changes)}, {"definition", definition}});
        };
        const auto add_own = [&](const own_tool & tool) { add("builtin", tool.kind, "always", tool.definition); };
        if (choice.computer) add_own(computer_tool());
        if (choice.time) add_own(time_tool());
        if (choice.conversations) add_own(search_tool());
        std::error_code error;
        const bool folder = !choice.folder.empty() && fs::is_directory(choice.folder, error);
        if (choice.folder_enabled && folder && (choice.folder_read || choice.folder_write || choice.folder_shell)) {
            std::lock_guard<std::mutex> lock(host_mutex);
            if (ensure_host_locked()) {
                for (const auto & tool : host_tools) {
                    const std::string name = text_or(tool, "tool");
                    const char * kind = folder_kind(name, choice);
                    if (kind && tool.contains("definition")) add("folder", kind, "always", tool["definition"]);
                }
            }
            if (choice.folder_read) {
                const auto media = media_tool();
                add("folder", media.kind, "always", media.definition);
            }
        }
        if (choice.mcp) {
            for (const auto & tool : servers.tools()) {
                const std::string original = tool["name"];
                // Models accept only these characters, at most 64, and every name once.
                std::string clean;
                for (const char c : original) clean += std::isalnum(static_cast<unsigned char>(c)) && static_cast<unsigned char>(c) < 128 ? c : c == '_' || c == '-' ? c : '_';
                if (clean.empty()) clean = "tool";
                clean.resize(std::min<size_t>(clean.size(), 58));
                std::string name = clean;
                for (int i = 2; names.count(name); ++i) name = clean + "_" + std::to_string(i);
                names.insert(name);
                std::string description = tool["description"];
                tools.push_back({{"name", name}, {"source", "mcp"}, {"server", tool["server"]}, {"server_name", tool["server_name"]}, {"tool", original}, {"title", tool["title"]},
                    {"kind", tool["kind"]}, {"permission", effective_permission(tool["permission"], tool["kind"], choice.approve_changes)}, {"row_param", tool["row_param"]},
                    {"definition", {{"type", "function"}, {"function", {{"name", name}, {"description", std::move(description)}, {"parameters", tool["schema"]}}}}}});
            }
        }
        return tools;
    }

    json run_host(const std::string & tool, json arguments, const tool_settings & choice, const std::string & conversation, const mcp_client::cancel_check & cancelled) {
        if (tool != "background_task" && tool != "exec_shell_command") arguments["path"] = utf8(path_in_folder(choice.folder, text_or(arguments, "path")));
        const std::string root = utf8(path_in_folder(choice.folder, "."));
        int port;
        httplib::Headers headers;
        {
            std::lock_guard<std::mutex> lock(host_mutex);
            if (!ensure_host_locked()) throw tool_error(502, "host", host_error);
            port = host_port;
            headers = host_headers();
        }
        headers.emplace("x-tool-cwd", root);
        // Background commands belong to a conversation, and only its tools can read or stop them.
        if (!conversation.empty()) headers.emplace("X-Conversation-Id", conversation);
        httplib::Client client("127.0.0.1", port);
        client.set_connection_timeout(5);
        client.set_read_timeout(600);
        const std::string body = dump({{"tool", tool}, {"params", arguments}});
        std::mutex mutex;
        std::condition_variable changed;
        bool done = false;
        std::string content, failure;
        std::thread worker([&]() {
            auto answer = client.Post("/tools", headers, body, "application/json");
            std::lock_guard<std::mutex> lock(mutex);
            if (answer) content = std::move(answer->body);
            else failure = httplib::to_string(answer.error());
            done = true;
            changed.notify_all();
        });
        bool stopped = false;
        {
            std::unique_lock<std::mutex> lock(mutex);
            while (!changed.wait_for(lock, milliseconds(100), [&]() { return done; })) {
                if (stopped || !cancelled) continue;
                lock.unlock();
                stopped = cancelled();
                if (stopped) client.stop();
                lock.lock();
            }
        }
        worker.join();
        if (stopped) throw tool_error(499, "cancelled", "The tool was stopped.");
        if (!failure.empty()) throw tool_error(502, "host", "The folder tools did not answer: " + failure);
        const json result = json::parse(content, nullptr, false);
        if (!result.is_object()) throw tool_error(502, "host", "The folder tools sent an answer that cannot be read.");
        if (result.contains("error")) {
            const json & error = result["error"];
            return {{"text", error.is_string() ? error.get<std::string>() : text_or(error, "message", dump(error))}, {"error", true}};
        }
        return {{"text", shortened(text_or(result, "plain_text_response", dump(result)))}, {"error", false}};
    }

    json attach(const std::string & name, const std::string & mime, const std::string & bytes) {
        auto saved = conversations.add_attachment(name, mime, bytes);
        saved["name"] = name;
        saved["mime"] = mime;
        saved["size"] = bytes.size();
        return saved;
    }

    // Turns the answer of an MCP tool into text, with pictures and sound as attachments.
    json from_mcp(const json & result) {
        std::string text;
        json attachments = json::array();
        const auto add = [&](const std::string & part) {
            if (part.empty()) return;
            if (!text.empty()) text += "\n";
            text += part;
        };
        const auto add_media = [&](const std::string & data, const std::string & mime, std::string name) {
            const std::string bytes = decode_base64(data);
            if (bytes.empty() || bytes.size() > conversation_store::max_attachment_bytes) return add("[" + mime + ": the data cannot be read]");
            if (name.empty()) name = "result-" + std::to_string(attachments.size() + 1) + "." + extension_of(mime);
            attachments.push_back(attach(name, mime, bytes));
            add("[" + mime + " attached: " + name + "]");
        };
        if (result.contains("content") && result["content"].is_array()) {
            for (const auto & item : result["content"]) {
                const std::string type = text_or(item, "type");
                if (type == "text") add(text_or(item, "text"));
                else if (type == "image" || type == "audio") add_media(text_or(item, "data"), text_or(item, "mimeType", type == "image" ? "image/png" : "audio/wav"), "");
                else if (type == "resource_link") add(text_or(item, "name") + ": " + text_or(item, "uri") + (text_or(item, "description").empty() ? "" : " - " + text_or(item, "description")));
                else if (type == "resource" && item.contains("resource") && item["resource"].is_object()) {
                    const json & resource = item["resource"];
                    if (resource.contains("text")) add(text_or(resource, "text"));
                    else if (resource.contains("blob")) {
                        const std::string uri = text_or(resource, "uri"), mime = text_or(resource, "mimeType", "application/octet-stream");
                        add_media(text_or(resource, "blob"), mime, uri.substr(uri.find_last_of("/\\") == std::string::npos ? 0 : uri.find_last_of("/\\") + 1));
                    }
                } else add(dump(item));
            }
        }
        if (text.empty() && result.contains("structuredContent")) text = dump(result["structuredContent"], 2);
        return {{"text", shortened(std::move(text))}, {"error", result.contains("isError") && result["isError"] == true}, {"attachments", attachments}};
    }

    json search(const json & arguments, const std::string & conversation) {
        const std::string query = text_or(arguments, "query");
        std::vector<std::string> words;
        std::istringstream input(lower(query));
        for (std::string word; input >> word && words.size() < 8;) {
            while (!word.empty() && std::string(".,;:!?\"'()[]").find(word.back()) != std::string::npos) word.pop_back();
            // A single letter or digit is in every conversation.
            if (word.size() > 1 && std::find(words.begin(), words.end(), word) == words.end()) words.push_back(word);
        }
        if (words.empty()) return {{"text", "Write at least one word to look for."}, {"error", true}};
        int limit = 5;
        if (arguments.contains("limit") && arguments["limit"].is_number()) limit = static_cast<int>(std::clamp(arguments["limit"].get<double>(), 1.0, 20.0));
        struct match {
            json row;
            int score = 0;
            int64_t updated = 0;
        };
        std::vector<match> found;
        const std::string phrase = lower(query);
        const auto listed = conversations.list();
        for (const auto & summary : listed["conversations"]) {
            const std::string id = summary.at("id");
            if (id == conversation) continue;
            json content;
            try { content = conversations.get(id); } catch (const std::exception &) { continue; }
            match item;
            item.updated = summary.value("updated_at", int64_t(0));
            std::set<std::string> seen;
            const std::string title = summary.value("name", std::string());
            const auto look = [&](const std::string & plain) {
                size_t first = std::string::npos;
                for (const auto & word : words) {
                    const size_t at = plain.find(word);
                    if (at == std::string::npos) continue;
                    seen.insert(word);
                    first = std::min(first, at);
                }
                if (words.size() > 1 && plain.find(phrase) != std::string::npos) item.score += 5;
                return first;
            };
            if (look(lower(title)) != std::string::npos) item.score += 5;
            json excerpts = json::array();
            for (const auto & message : content.value("messages", json::array())) {
                const std::string role = text_or(message, "role"), text = text_or(message, "content");
                if (role != "user" && role != "assistant") continue;
                const size_t at = look(lower(text));
                if (at != std::string::npos && excerpts.size() < 3) excerpts.push_back({{"from", role}, {"text", excerpt(text, at)}});
            }
            if (seen.empty()) continue;
            item.score += static_cast<int>(seen.size()) * 10;
            item.row = {{"title", title}, {"date", local_date(item.updated)}, {"excerpts", excerpts}};
            found.push_back(std::move(item));
        }
        if (found.empty()) return {{"text", "No earlier conversation has these words."}, {"error", false}};
        std::stable_sort(found.begin(), found.end(), [](const match & a, const match & b) { return a.score != b.score ? a.score > b.score : a.updated > b.updated; });
        json rows = json::array();
        for (auto & item : found) if (static_cast<int>(rows.size()) < limit) rows.push_back(std::move(item.row));
        return {{"text", dump({{"found", found.size()}, {"conversations", rows}}, 1)}, {"error", false}};
    }

    void scan_locked(const fs::path & root, int depth) {
        files_folder = root;
        files_depth = depth;
        files_list = json::array();
        files_cut = false;
        const auto until = steady::now() + milliseconds(1500);
        // Folder by folder, so that near files come first and a limit cuts the far ones.
        std::vector<std::pair<fs::path, std::string>> level = {{root, ""}};
        for (int i = 0; i < depth && !level.empty(); ++i) {
            std::vector<std::pair<fs::path, std::string>> next;
            for (const auto & [folder, prefix] : level) {
                std::error_code error;
                for (fs::directory_iterator item(folder, fs::directory_options::skip_permission_denied, error), end; !error && item != end; item.increment(error)) {
                    if (files_list.size() >= max_files || steady::now() > until) {
                        files_cut = true;
                        return;
                    }
                    std::error_code ignored;
                    // A link may lead out of the folder, and a later check would refuse it.
                    const auto kind = item->symlink_status(ignored).type();
                    if (kind != fs::file_type::directory && kind != fs::file_type::regular) continue;
                    std::string name;
                    try { name = utf8(item->path().filename()); } catch (const std::exception &) { continue; }
                    const bool is_folder = kind == fs::file_type::directory;
                    if (is_folder && skipped_folder(name)) continue;
                    json row = {{"path", prefix + name}, {"name", name}, {"folder", is_folder}};
                    if (!is_folder) row["size"] = item->file_size(ignored);
                    files_list.push_back(std::move(row));
                    if (is_folder) next.emplace_back(item->path(), prefix + name + "/");
                }
            }
            level = std::move(next);
        }
    }
};

tool_center::tool_center(options settings, mcp_hub & servers, conversation_store & conversations) : state(std::make_unique<impl>(std::move(settings), servers, conversations)) {}

tool_center::~tool_center() = default;

tool_settings tool_center::settings() const { return state->current(); }

json tool_center::list() {
    const auto choice = state->current();
    if (choice.mcp) state->servers.start();
    json result = {{"tools", state->all_tools(choice)}};
    json folder = nullptr;
    if (!choice.folder.empty()) {
        std::error_code error;
        const bool exists = fs::is_directory(choice.folder, error);
        std::lock_guard<std::mutex> lock(state->host_mutex);
        folder = {{"path", utf8(choice.folder)}, {"exists", exists}, {"default", choice.folder_default}, {"error", exists ? state->host_error : std::string()}};
    }
    result["folder"] = folder;
    return result;
}

json tool_center::call(const json & request, const mcp_client::cancel_check & cancelled) {
    const std::string name = text_or(request, "name"), conversation = text_or(request, "conversation");
    if (name.empty()) throw tool_error(400, "request", "Send the name of the tool.");
    const json arguments = request.contains("arguments") && request["arguments"].is_object() ? request["arguments"] : json::object();
    const auto choice = state->current();
    const json tools = state->all_tools(choice);
    const auto tool = std::find_if(tools.begin(), tools.end(), [&](const json & item) {
        if (!request.contains("tool")) return item["name"] == name;
        return item["source"] == request.value("source", std::string()) && item["tool"] == request["tool"]
            && text_or(item, "server") == text_or(request, "server");
    });
    if (tool == tools.end()) throw tool_error(404, "off", "The tool '" + name + "' is not available. It may be turned off.");
    if ((*tool)["permission"] == "block") throw tool_error(403, "blocked", "The user blocked this tool.");
    if ((*tool)["permission"] == "ask" && !(request.contains("approved") && request["approved"] == true)) throw tool_error(409, "approval", "This tool needs the approval of the user.");
    const auto begin = steady::now();
    const std::string source = (*tool)["source"];
    json result;
    if (source == "mcp") {
        result = state->from_mcp(state->servers.call((*tool)["server"], (*tool)["tool"], arguments, cancelled));
    } else if (name == "read_media") {
        const fs::path path = path_in_folder(choice.folder, text_or(arguments, "path"));
        const std::string mime = media_type(utf8(path.filename()));
        if (mime != "image/png" && mime != "image/jpeg" && mime != "image/gif" && mime != "audio/wav" && mime != "audio/mpeg") {
            result = {{"text", "This type of file cannot be seen or heard. Supported: png, jpg, jpeg, gif, wav, mp3."}, {"error", true}};
        } else {
            const auto file = read_file(text_or(arguments, "path"));
            result = {{"text", "Attached " + file.name + " (" + mime + ", " + std::to_string(file.bytes.size()) + " bytes)."}, {"error", false}, {"attachments", json::array({state->attach(file.name, mime, file.bytes)})}};
        }
    } else if (source == "folder") {
        result = state->run_host(name, arguments, choice, conversation, cancelled);
    } else if (name == "current_time") {
        result = {{"text", dump(current_time())}, {"error", false}};
    } else if (name == "search_conversations") {
        result = state->search(arguments, conversation);
    } else {
        result = {{"text", dump(state->settings.computer ? state->settings.computer() : json::object(), 1)}, {"error", false}};
    }
    if (!result.contains("attachments")) result["attachments"] = json::array();
    result["milliseconds"] = std::chrono::duration_cast<milliseconds>(steady::now() - begin).count();
    return result;
}

json tool_center::files(const std::string & text) {
    const auto choice = state->current();
    if (!choice.folder_enabled || choice.folder.empty()) return {{"folder", nullptr}, {"files", json::array()}, {"cut", false}};
    const fs::path root = path_in_folder(choice.folder, ".");
    std::lock_guard<std::mutex> lock(state->files_mutex);
    if (state->files_folder != root || state->files_depth != choice.mention_depth || steady::now() - state->files_at > std::chrono::seconds(5)) {
        state->scan_locked(root, choice.mention_depth);
        state->files_at = steady::now();
    }
    std::string wanted = lower(text);
    std::replace(wanted.begin(), wanted.end(), '\\', '/');
    json first = json::array(), second = json::array();
    for (const auto & file : state->files_list) {
        const std::string name = lower(file["name"]), path = lower(file["path"]);
        if (name.rfind(wanted, 0) == 0) first.push_back(file);
        else if (path.find(wanted) != std::string::npos) second.push_back(file);
        if (first.size() >= 50) break;
    }
    for (auto & file : second) {
        if (first.size() >= 50) break;
        first.push_back(std::move(file));
    }
    return {{"folder", utf8(root)}, {"default", choice.folder_default}, {"files", first}, {"cut", state->files_cut}};
}

conversation_store::attachment tool_center::read_file(const std::string & text) {
    const auto choice = state->current();
    if (!choice.folder_enabled) throw tool_error(403, "off", "The working folder is turned off.");
    const fs::path path = path_in_folder(choice.folder, text);
    std::error_code error;
    if (!fs::is_regular_file(path, error)) throw tool_error(404, "missing_file", "The file was not found.");
    if (fs::file_size(path, error) > conversation_store::max_attachment_bytes || error) throw tool_error(413, "too_large", "The file is larger than 64 MB.");
    std::ifstream input(path, std::ios::binary);
    if (!input) throw tool_error(403, "missing_file", "The file cannot be opened.");
    conversation_store::attachment file;
    file.bytes.assign(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
    file.name = utf8(path.filename());
    file.mime = media_type(file.name);
    if (file.mime.empty()) file.mime = "application/octet-stream";
    return file;
}
}
