// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "mcp-hub.h"
#include "child-process.h"
#include "model-library.h"
#include "secrets.h"
#include <algorithm>
#include <cctype>
#include <condition_variable>
#include <deque>
#include <fstream>
#include <map>
#include <mutex>
#include <random>
#include <set>
#include <sstream>
#include <thread>
#include <vector>

namespace sparkmoe {
using json = nlohmann::ordered_json;
using milliseconds = std::chrono::milliseconds;

namespace {
constexpr size_t max_servers = 100;
constexpr size_t max_log_lines = 100;

int64_t now_ms() {
    return std::chrono::duration_cast<milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string new_id() {
    static std::mutex mutex;
    static std::mt19937_64 generator{std::random_device{}()};
    std::lock_guard<std::mutex> lock(mutex);
    std::ostringstream text;
    text << std::hex << (generator() | (1ull << 63));
    return text.str();
}

std::string text_or(const json & object, const char * key, const std::string & fallback = "") {
    return object.is_object() && object.contains(key) && object[key].is_string() ? object[key].get<std::string>() : fallback;
}

std::string trimmed(const std::string & text) {
    const size_t begin = text.find_first_not_of(" \t\r\n");
    return begin == std::string::npos ? "" : text.substr(begin, text.find_last_not_of(" \t\r\n") - begin + 1);
}

bool has_control(const std::string & text) {
    return std::any_of(text.begin(), text.end(), [](unsigned char c) { return c < 32 || c == 127; });
}

// The words of a tool name: "createIssue", "create_issue" and "create-issue" are the same two.
std::set<std::string> words_of(const std::string & name) {
    std::set<std::string> words;
    std::string current;
    const auto flush = [&]() {
        if (!current.empty()) words.insert(current);
        current.clear();
    };
    for (size_t i = 0; i < name.size(); ++i) {
        const unsigned char c = static_cast<unsigned char>(name[i]);
        if (!std::isalnum(c)) {
            flush();
            continue;
        }
        if (std::isupper(c) && i && std::islower(static_cast<unsigned char>(name[i - 1]))) flush();
        current += static_cast<char>(std::tolower(c));
    }
    flush();
    return words;
}

bool shares(const std::set<std::string> & words, std::initializer_list<const char *> known) {
    return std::any_of(known.begin(), known.end(), [&](const char * word) { return words.count(word) > 0; });
}

void check_name(const std::string & name) {
    if (name.empty()) throw tool_error(400, "name", "Give the server a name.");
    if (name.size() > 200 || has_control(name)) throw tool_error(400, "name", "The name of the server is too long or has characters that cannot be shown.");
}

// Takes the values the user sent. null keeps the saved value, so the UI never needs to read a secret back.
json sealed_values(const json & input, const json & saved, bool headers) {
    json result = json::object();
    if (input.is_null()) return result;
    if (!input.is_object()) throw tool_error(400, "values", headers ? "Send the headers as an object." : "Send the variables as an object.");
    if (input.size() > 100) throw tool_error(400, "values", "Too many values.");
    for (const auto & field : input.items()) {
        const std::string name = trimmed(field.key());
        if (name.empty()) continue;
        if (headers) {
            const bool token = std::all_of(name.begin(), name.end(), [](unsigned char c) { return std::isalnum(c) || std::string("!#$%&'*+-.^_`|~").find(static_cast<char>(c)) != std::string::npos; });
            if (!token) throw tool_error(400, "header", "'" + name + "' cannot be a header name.");
        } else if (name.find('=') != std::string::npos || has_control(name)) {
            throw tool_error(400, "variable", "'" + name + "' cannot be a variable name.");
        }
        if (field.value().is_null()) {
            if (saved.is_object() && saved.contains(name)) result[name] = saved[name];
            else throw tool_error(400, "values", "'" + name + "' has no value yet.");
            continue;
        }
        std::string value = field.value().is_string() ? field.value().get<std::string>() : field.value().dump();
        if (headers) value = trimmed(value);
        if (value.size() > 16000 || (headers && has_control(value)) || value.find('\0') != std::string::npos) throw tool_error(400, "values", "The value of '" + name + "' is not valid.");
        result[name] = seal_secret(value);
    }
    return result;
}

std::map<std::string, std::string> open_values(const json & sealed) {
    std::map<std::string, std::string> values;
    for (const auto & field : sealed.items()) {
        try {
            values[field.key()] = open_secret(field.value().get<std::string>());
        } catch (const std::exception &) {
            throw mcp_error("secret", "The saved value of '" + field.key() + "' cannot be read on this computer. Enter it again.");
        }
    }
    return values;
}

bool valid_permission(const json & value) { return value == "ask" || value == "always" || value == "block"; }

// The part of a server that is saved, from what the user sent on top of what was saved before.
json server_config(const json & input, const json & saved) {
    if (!input.is_object()) throw tool_error(400, "request", "Send the server as an object.");
    json config = saved.is_object() ? saved : json{{"id", new_id()}, {"enabled", true}, {"permissions", json::object()}, {"row_params", json::object()}};
    if (input.contains("name") || !config.contains("name")) {
        config["name"] = trimmed(text_or(input, "name"));
        check_name(config["name"]);
    }
    const std::string kind = text_or(input, "kind", text_or(config, "kind"));
    if (kind != "stdio" && kind != "http") throw tool_error(400, "kind", "Choose a local command or an address.");
    config["kind"] = kind;
    if (kind == "stdio") {
        const std::string command = trimmed(text_or(input, "command", text_or(config, "command")));
        if (split_command(command).empty() || split_command(command)[0].empty()) throw tool_error(400, "command", "Write the command that starts the server.");
        if (command.size() > 8000 || has_control(command)) throw tool_error(400, "command", "The command is too long, or has more than one line.");
        config["command"] = command;
        if (input.contains("directory")) config["directory"] = text_or(input, "directory");
        if (input.contains("environment")) config["environment"] = sealed_values(input["environment"], config.value("environment", json::object()), false);
        else if (!config.contains("environment")) config["environment"] = json::object();
        config.erase("url");
        config.erase("headers");
    } else {
        const std::string url = trimmed(text_or(input, "url", text_or(config, "url")));
        if ((input.contains("url") || !config.contains("url"))
            && (url.size() > 4000 || has_control(url) || url.find(' ') != std::string::npos || !valid_mcp_http_url(url))) {
            throw tool_error(400, "url", "Enter a valid HTTP or HTTPS address. Use the Authorization field for credentials.");
        }
        // A secret saved for one address never goes to another one.
        const auto origin = [](const std::string & address) { return address.substr(0, address.find_first_of("/?#", address.find("://") + 3)); };
        const bool moved = config.contains("url") && origin(config["url"]) != origin(url);
        const json kept = moved ? json::object() : config.value("headers", json::object());
        config["url"] = url;
        if (input.contains("headers")) config["headers"] = sealed_values(input["headers"], kept, true);
        else config["headers"] = kept;
        config.erase("command");
        config.erase("directory");
        config.erase("environment");
    }
    if (input.contains("enabled")) {
        if (!input["enabled"].is_boolean()) throw tool_error(400, "request", "enabled is true or false.");
        config["enabled"] = input["enabled"];
    }
    if (input.contains("permissions")) {
        if (!input["permissions"].is_object()) throw tool_error(400, "request", "Send the permissions as an object.");
        for (const auto & field : input["permissions"].items()) {
            if (field.value().is_null()) config["permissions"].erase(field.key());
            else if (valid_permission(field.value())) config["permissions"][field.key()] = field.value();
            else throw tool_error(400, "permission", "A permission is ask, always or block.");
        }
    }
    if (input.contains("row_params")) {
        if (!input["row_params"].is_object()) throw tool_error(400, "request", "Send the parameters as an object.");
        for (const auto & field : input["row_params"].items()) {
            const std::string value = field.value().is_string() ? trimmed(field.value().get<std::string>()) : "";
            if (value.empty()) config["row_params"].erase(field.key());
            else config["row_params"][field.key()] = value;
        }
    }
    return config;
}

bool same_connection(const json & a, const json & b) {
    for (const char * key : {"kind", "command", "directory", "environment", "url", "headers", "enabled"}) {
        if (a.value(key, json(nullptr)) != b.value(key, json(nullptr))) return false;
    }
    return true;
}

mcp_address address_of(const json & config, const std::filesystem::path & home) {
    mcp_address address;
    if (config.at("kind") == "http") {
        address.url = config.at("url");
        address.headers = open_values(config.value("headers", json::object()));
    } else {
        address.command = split_command(config.at("command").get<std::string>());
        address.environment = open_values(config.value("environment", json::object()));
        const std::string directory = text_or(config, "directory");
        address.directory = directory.empty() ? home : std::filesystem::u8path(directory);
    }
    return address;
}

struct server_lists {
    json info = json::object();
    json tools = json::array(), resources = json::array(), templates = json::array(), prompts = json::array();
};

// Reads what the server offers. A list that the server fails to give stays empty, and the log says why.
void read_lists(mcp_client & client, const json & hello, milliseconds timeout, server_lists & lists, const std::function<void(const std::string &)> & log) {
    const json abilities = hello.value("capabilities", json::object());
    const auto read = [&](const char * ability, const char * method, const char * items) {
        if (!abilities.is_object() || !abilities.contains(ability)) return json(json::array());
        try {
            return client.list(method, items, timeout);
        } catch (const mcp_error & error) {
            if (error.reason != "remote") throw;
            log(std::string(method) + ": " + error.what());
            return json(json::array());
        }
    };
    server_lists next;
    const json info = hello.value("serverInfo", json::object());
    next.info = {{"name", text_or(info, "name")}, {"title", text_or(info, "title")}, {"version", text_or(info, "version")},
        {"protocol", text_or(hello, "protocolVersion")}, {"instructions", text_or(hello, "instructions").substr(0, 20000)}};
    next.tools = read("tools", "tools/list", "tools");
    next.resources = read("resources", "resources/list", "resources");
    next.templates = read("resources", "resources/templates/list", "resourceTemplates");
    next.prompts = read("prompts", "prompts/list", "prompts");
    lists = std::move(next);
}

json public_tool(const json & tool, const json & config) {
    const std::string name = text_or(tool, "name");
    const json notes = tool.value("annotations", json::object());
    const std::string permission = config.value("permissions", json::object()).value(name, std::string("ask"));
    return {{"name", name}, {"title", text_or(tool, "title", text_or(notes, "title"))}, {"description", text_or(tool, "description")},
        {"kind", mcp_tool_kind(tool, config.value("kind", "") == "http")}, {"permission", permission},
        {"row_param", config.value("row_params", json::object()).value(name, std::string())}};
}

json only(const json & list, std::initializer_list<const char *> keys) {
    json result = json::array();
    for (const auto & item : list) {
        json row = json::object();
        for (const char * key : keys) if (item.contains(key)) row[key] = item[key];
        result.push_back(std::move(row));
    }
    return result;
}

json names_of(const json & values) {
    json names = json::array();
    for (const auto & field : values.items()) names.push_back(field.key());
    return names;
}
}

std::string mcp_tool_kind(const json & tool, bool remote) {
    const json notes = tool.is_object() ? tool.value("annotations", json::object()) : json::object();
    const auto flag = [&](const char * key) { return notes.is_object() && notes.contains(key) && notes[key].is_boolean() ? (notes[key].get<bool>() ? 1 : 0) : -1; };
    const auto words = words_of(text_or(tool, "name"));
    const bool files = shares(words, {"file", "files", "directory", "directories", "folder", "folders", "dir", "path"});
    const bool writes = shares(words, {"write", "create", "make", "add", "insert", "update", "edit", "modify", "change", "set", "put", "patch", "replace", "append",
        "delete", "remove", "drop", "clear", "reset", "move", "rename", "copy", "upload", "save", "send", "post", "reply", "publish", "share", "invite", "submit", "push",
        "merge", "commit", "fork", "close", "open", "run", "exec", "execute", "start", "stop", "restart", "kill", "install", "deploy", "buy", "order", "pay", "book",
        "cancel", "approve", "assign", "enable", "disable", "click", "type", "press", "fill", "navigate", "mkdir", "rm", "mv", "cp"});
    const std::string change = files ? "files" : "act";
    // What the server says about itself comes first, but a name that says "delete" is not believed to be harmless.
    if (flag("readOnlyHint") == 1) return writes && !shares(words, {"get", "read", "list", "search", "find"}) ? change : "read";
    if (flag("destructiveHint") == 1) return change;
    if (writes) return change;
    if (flag("readOnlyHint") == 0) return remote && !files ? "act" : "unknown";
    if (shares(words, {"get", "read", "list", "search", "find", "fetch", "show", "view", "describe", "count", "query", "lookup", "check", "status", "info", "stat",
        "tree", "grep", "glob", "ls", "cat", "time", "date", "weather", "calculate", "convert", "resolve", "compare", "diff", "echo", "ping"})) return "read";
    return "unknown";
}

struct mcp_hub::impl {
    options settings;
    std::filesystem::path path;

    struct entry {
        json config;
        std::string status = "off", reason, detail;
        int64_t attempted = 0, connected = 0;
        server_lists lists;
        std::deque<json> log;
        std::shared_ptr<mcp_client> client;
        std::thread worker;
        bool stopping = false, refresh = false, lost = false, stale = false;
    };
    using entry_ptr = std::shared_ptr<entry>;

    mutable std::mutex mutex;
    std::condition_variable wake;
    std::vector<entry_ptr> servers;
    std::map<std::string, json> removed;
    bool started = false;

    void changed() const { if (settings.changed) settings.changed(); }
    // The limit of one tool call. 0 in the settings: no limit, a stop of the request still ends the call.
    milliseconds timeout() const {
        const auto chosen = settings.timeout ? settings.timeout() : milliseconds(60000);
        return chosen.count() > 0 ? chosen : std::chrono::hours(24);
    }
    // Connecting and listing the tools keep a limit also without one for the calls.
    milliseconds connect_timeout() const {
        const auto chosen = settings.timeout ? settings.timeout() : milliseconds(60000);
        return chosen.count() > 0 ? chosen : milliseconds(60000);
    }
    milliseconds start_timeout(const json & config) const { return config.at("kind") == "stdio" ? std::max(connect_timeout(), settings.program_start) : connect_timeout(); }

    void save_locked() const {
        json list = json::array();
        for (const auto & server : servers) list.push_back(server->config);
        atomic_write(path, json{{"version", 1}, {"servers", list}}.dump(2), false);
    }

    // Saves, or puts the list back as it was and fails.
    void commit_locked(std::vector<entry_ptr> previous) {
        try {
            save_locked();
        } catch (...) {
            servers = std::move(previous);
            throw;
        }
    }

    entry_ptr find_locked(const std::string & id) const {
        for (const auto & server : servers) if (server->config["id"] == id) return server;
        throw tool_error(404, "missing_server", "The MCP server was not found.");
    }

    void note(entry & server, const std::string & level, const std::string & text) {
        std::lock_guard<std::mutex> lock(mutex);
        server.log.push_back({{"at", now_ms()}, {"level", level}, {"text", text}});
        while (server.log.size() > max_log_lines) server.log.pop_front();
    }

    bool enabled() const { return !settings.enabled || settings.enabled(); }

    void launch_locked(const entry_ptr & server) {
        if (!enabled() || !started || !server->config.value("enabled", true) || server->worker.joinable()) return;
        server->status = "connecting";
        server->worker = std::thread([this, server]() { run(*server); });
    }

    // Ends the thread and the connection of a server that is no longer in the list, or is replaced.
    void stop(const entry_ptr & server) {
        std::shared_ptr<mcp_client> client;
        {
            std::lock_guard<std::mutex> lock(mutex);
            server->stopping = true;
            client = server->client;
        }
        wake.notify_all();
        if (client) client->close();
        client.reset();
        if (server->worker.joinable()) server->worker.join();
    }

    void run(entry & server) {
        bool first = true;
        while (true) {
            std::shared_ptr<mcp_client> client;
            json config;
            {
                std::unique_lock<std::mutex> lock(mutex);
                wake.wait(lock, [&]() { return server.stopping || enabled(); });
                if (server.stopping) return;
                server.status = "connecting";
                server.attempted = now_ms();
                server.refresh = server.lost = server.stale = false;
                config = server.config;
            }
            if (first) changed();
            std::string reason, detail;
            bool was_connected = false;
            try {
                mcp_client::handlers handlers;
                handlers.log = [this, &server](const std::string & level, const std::string & text) { note(server, level, text); };
                handlers.notification = [this, &server](const std::string & method) {
                    if (method.size() < 13 || method.compare(method.size() - 13, 13, "/list_changed") != 0) return;
                    {
                        std::lock_guard<std::mutex> lock(mutex);
                        server.stale = true;
                    }
                    wake.notify_all();
                };
                handlers.ended = [this, &server]() {
                    {
                        std::lock_guard<std::mutex> lock(mutex);
                        server.lost = true;
                    }
                    wake.notify_all();
                };
                client = std::make_shared<mcp_client>(address_of(config, settings.home), handlers);
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    if (server.stopping) return;
                    server.client = client;
                }
                const json hello = client->connect(start_timeout(config));
                while (true) {
                    {
                        std::unique_lock<std::mutex> lock(mutex);
                        wake.wait(lock, [&]() { return server.stopping || server.lost || enabled(); });
                        if (server.stopping) break;
                        if (server.lost) throw mcp_error("ended", "The server closed the connection.");
                    }
                    server_lists lists;
                    read_lists(*client, hello, connect_timeout(), lists, [&](const std::string & text) { note(server, "error", text); });
                    {
                        std::lock_guard<std::mutex> lock(mutex);
                        if (server.stopping) break;
                        server.lists = std::move(lists);
                        server.status = "connected";
                        server.reason.clear();
                        server.detail.clear();
                        if (!was_connected) server.connected = now_ms();
                        server.attempted = now_ms();
                    }
                    was_connected = true;
                    wake.notify_all();
                    changed();
                    std::unique_lock<std::mutex> lock(mutex);
                    wake.wait(lock, [&]() { return server.stopping || server.lost || server.stale || server.refresh; });
                    if (server.stopping) break;
                    if (server.lost) throw mcp_error("ended", "The server closed the connection.");
                    // A server may announce several changes at once.
                    if (server.stale) wake.wait_for(lock, milliseconds(200), [&]() { return server.stopping || server.lost; });
                    server.stale = server.refresh = false;
                }
            } catch (const mcp_error & error) {
                reason = error.reason;
                detail = error.what();
            } catch (const std::exception & error) {
                reason = "protocol";
                detail = error.what();
            }
            {
                std::lock_guard<std::mutex> lock(mutex);
                server.client.reset();
            }
            // Calls that still use the connection keep it until they end, and they end because it is closed.
            if (client) client->close();
            client.reset();
            bool again = false;
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (server.stopping) return;
                // A connection that worked for a while gets one try at once. The list of tools stays until that fails.
                again = was_connected && now_ms() - server.connected > 5000;
                if (!again) {
                    server.status = "error";
                    server.reason = reason;
                    server.detail = detail;
                    server.lists = server_lists();
                } else server.status = "connecting";
            }
            note(server, "error", detail);
            changed();
            first = false;
            if (again) continue;
            std::unique_lock<std::mutex> lock(mutex);
            // Wrong credentials stay wrong, and some servers lock an account after several tries.
            const bool hopeless = reason == "auth" || reason == "secret";
            const auto ready = [&]() { return server.stopping || server.refresh; };
            if (hopeless) wake.wait(lock, ready);
            else wake.wait_for(lock, settings.retry, ready);
            first = server.refresh;
            if (server.stopping) return;
        }
    }

    json public_locked(const entry & server) const {
        const json & config = server.config;
        json result = {{"id", config["id"]}, {"name", config["name"]}, {"kind", config["kind"]},
            {"enabled", config.value("enabled", true)}, {"revision", config.value("revision", uint64_t(0))}};
        if (config["kind"] == "http") {
            result["url"] = config["url"];
            result["headers"] = names_of(config.value("headers", json::object()));
        } else {
            result["command"] = config["command"];
            result["directory"] = text_or(config, "directory");
            result["environment"] = names_of(config.value("environment", json::object()));
        }
        result["status"] = server.status;
        if (server.status == "error") {
            result["reason"] = server.reason;
            result["detail"] = server.detail;
        }
        result["attempted"] = server.attempted;
        result["info"] = server.lists.info;
        result["tools"] = json::array();
        for (const auto & tool : server.lists.tools) result["tools"].push_back(public_tool(tool, config));
        result["resources"] = only(server.lists.resources, {"uri", "name", "title", "description", "mimeType", "size"});
        result["templates"] = only(server.lists.templates, {"uriTemplate", "name", "title", "description", "mimeType"});
        result["prompts"] = only(server.lists.prompts, {"name", "title", "description", "arguments"});
        return result;
    }

    // A connected server. While it reconnects, waits for it.
    std::shared_ptr<mcp_client> connection(const std::string & id, const mcp_client::cancel_check & cancelled) {
        std::unique_lock<std::mutex> lock(mutex);
        const auto until = std::chrono::steady_clock::now() + connect_timeout();
        while (true) {
            const auto server = find_locked(id);
            if (!enabled() || !server->config.value("enabled", true) || server->status == "off") throw tool_error(409, "off", "The MCP server is turned off.");
            if (server->status == "connected" && server->client && server->client->alive()) return server->client;
            if (server->status == "error") throw tool_error(502, server->reason, server->detail);
            if (std::chrono::steady_clock::now() >= until) throw tool_error(504, "timeout", "The MCP server is not connected yet.");
            wake.wait_for(lock, milliseconds(100));
            if (!cancelled) continue;
            lock.unlock();
            if (cancelled()) throw tool_error(499, "cancelled", "The request was stopped.");
            lock.lock();
        }
    }

    json request(const std::string & id, const std::string & method, const json & parameters, const mcp_client::cancel_check & cancelled) {
        for (int attempt = 0;; ++attempt) {
            const auto client = connection(id, cancelled);
            try {
                return client->call(method, parameters, timeout(), cancelled);
            } catch (const mcp_error & error) {
                // The server forgot the connection before it looked at the request, so asking again is safe.
                if (error.reason == "session" && attempt == 0) continue;
                const int status = error.reason == "timeout" ? 504 : error.reason == "cancelled" ? 499 : 502;
                throw tool_error(status, error.reason, error.what());
            }
        }
    }
};

mcp_hub::mcp_hub(options settings) : state(std::make_unique<impl>()) {
    state->settings = std::move(settings);
    state->path = state->settings.data / "mcp.json";
    if (!std::filesystem::is_regular_file(state->path)) return;
    try {
        std::ifstream input(state->path, std::ios::binary);
        const json saved = json::parse(input);
        for (const auto & config : saved.at("servers")) {
            // Reads each server on its own, so one bad entry does not lose the others.
            if (!config.is_object() || text_or(config, "id").empty() || text_or(config, "name").empty()) continue;
            const std::string kind = text_or(config, "kind");
            if (!(kind == "stdio" && !text_or(config, "command").empty()) && !(kind == "http" && !text_or(config, "url").empty())) continue;
            auto server = std::make_shared<impl::entry>();
            server->config = config;
            for (const char * key : {"permissions", "row_params"}) if (!server->config.contains(key) || !server->config[key].is_object()) server->config[key] = json::object();
            state->servers.push_back(std::move(server));
        }
    } catch (const std::exception & error) {
        // Keeps the file that cannot be read, because the next change writes a new one.
        std::error_code ignored;
        std::filesystem::copy_file(state->path, state->settings.data / "mcp-recovery.json", std::filesystem::copy_options::overwrite_existing, ignored);
        if (state->settings.log) state->settings.log(std::string("The list of MCP servers cannot be read: ") + error.what());
    }
}

mcp_hub::~mcp_hub() {
    std::vector<impl::entry_ptr> servers;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        servers.swap(state->servers);
        for (const auto & server : servers) {
            server->stopping = true;
            if (server->client) server->client->close();
        }
    }
    for (const auto & server : servers) state->stop(server);
}

void mcp_hub::start() {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (!state->enabled()) return;
    state->started = true;
    for (const auto & server : state->servers) state->launch_locked(server);
    state->wake.notify_all();
}

json mcp_hub::list() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    json result = json::array();
    for (const auto & server : state->servers) result.push_back(state->public_locked(*server));
    return {{"servers", result}};
}

json mcp_hub::connection_log(const std::string & id) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    json lines = json::array();
    for (const auto & line : state->find_locked(id)->log) lines.push_back(line);
    return {{"lines", lines}};
}

json mcp_hub::add(const json & input) {
    json result;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        if (state->servers.size() >= max_servers) throw tool_error(400, "too_many", "The list of MCP servers is full.");
        auto server = std::make_shared<impl::entry>();
        server->config = server_config(input, nullptr);
        auto previous = state->servers;
        state->servers.push_back(server);
        state->commit_locked(std::move(previous));
        state->launch_locked(server);
        result = state->public_locked(*server);
    }
    state->changed();
    return result;
}

json mcp_hub::update(const std::string & id, const json & input) {
    json result;
    impl::entry_ptr replaced;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        const auto server = state->find_locked(id);
        const auto revision = server->config.value("revision", uint64_t(0));
        if (input.contains("revision") && input["revision"] != revision) {
            throw tool_error(409, "conflict", "The MCP server settings changed in another window.");
        }
        json config = server_config(input, server->config);
        config["revision"] = revision + 1;
        if (same_connection(config, server->config)) {
            const json before = server->config;
            server->config = config;
            try {
                state->save_locked();
            } catch (...) {
                server->config = before;
                throw;
            }
            result = state->public_locked(*server);
        } else {
            auto next = std::make_shared<impl::entry>();
            next->config = config;
            next->log = server->log;
            auto previous = state->servers;
            std::replace(state->servers.begin(), state->servers.end(), server, next);
            state->commit_locked(std::move(previous));
            replaced = server;
            state->launch_locked(next);
            result = state->public_locked(*next);
        }
    }
    if (replaced) state->stop(replaced);
    state->changed();
    return result;
}

void mcp_hub::remove(const std::string & id) {
    impl::entry_ptr server;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        server = state->find_locked(id);
        auto previous = state->servers;
        state->servers.erase(std::find(state->servers.begin(), state->servers.end(), server));
        state->commit_locked(std::move(previous));
        state->removed[id] = server->config;
    }
    state->stop(server);
    state->changed();
}

json mcp_hub::restore(const std::string & id) {
    json result;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        const auto found = state->removed.find(id);
        if (found == state->removed.end()) throw tool_error(404, "missing_server", "The MCP server was not found.");
        auto server = std::make_shared<impl::entry>();
        server->config = found->second;
        auto previous = state->servers;
        state->servers.push_back(server);
        state->commit_locked(std::move(previous));
        state->removed.erase(found);
        state->launch_locked(server);
        result = state->public_locked(*server);
    }
    state->changed();
    return result;
}

json mcp_hub::import(const json & input) {
    if (!input.is_object()) throw tool_error(400, "request", "This is not a file of MCP servers.");
    const json * list = nullptr;
    for (const char * key : {"mcpServers", "servers"}) if (!list && input.contains(key) && input[key].is_object()) list = &input[key];
    if (!list) throw tool_error(400, "request", "This is not a file of MCP servers: it has no \"mcpServers\".");
    json added = json::array(), skipped = json::array();
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        auto previous = state->servers;
        for (const auto & field : list->items()) {
            const json & source = field.value();
            const std::string name = trimmed(field.key());
            try {
                if (state->servers.size() >= max_servers) throw tool_error(400, "too_many", "The list of MCP servers is full.");
                if (!source.is_object()) throw tool_error(400, "request", "Not a server.");
                const bool exists = std::any_of(state->servers.begin(), state->servers.end(), [&](const auto & server) { return server->config["name"] == name; });
                if (exists) throw tool_error(409, "exists", "A server with this name is already in the list.");
                json server = {{"name", name}, {"enabled", false}};
                std::string url;
                for (const char * key : {"url", "serverUrl", "httpUrl"}) if (url.empty()) url = text_or(source, key);
                if (!url.empty()) {
                    server["kind"] = "http";
                    server["url"] = url;
                    if (source.contains("headers")) server["headers"] = source["headers"];
                } else {
                    std::vector<std::string> command = {text_or(source, "command")};
                    if (command[0].empty()) throw tool_error(400, "command", "The server has no command and no address.");
                    if (source.contains("args") && source["args"].is_array()) for (const auto & argument : source["args"]) command.push_back(argument.is_string() ? argument.get<std::string>() : argument.dump());
                    server["kind"] = "stdio";
                    server["command"] = join_command(command);
                    server["directory"] = text_or(source, "cwd");
                    if (source.contains("env")) server["environment"] = source["env"];
                }
                auto next = std::make_shared<impl::entry>();
                next->config = server_config(server, nullptr);
                state->servers.push_back(next);
                added.push_back({{"id", next->config["id"]}, {"name", name}});
            } catch (const tool_error & error) {
                skipped.push_back({{"name", name}, {"reason", error.reason}, {"detail", error.what()}});
            }
        }
        if (!added.empty()) state->commit_locked(std::move(previous));
    }
    if (!added.empty()) state->changed();
    return {{"added", added}, {"skipped", skipped}};
}

json mcp_hub::export_servers(bool values) const {
    std::lock_guard<std::mutex> lock(state->mutex);
    json servers = json::object();
    const auto opened = [&](const json & sealed) {
        json result = json::object();
        if (!sealed.is_object()) return result;
        if (!values) {
            for (const auto & field : sealed.items()) result[field.key()] = "";
            return result;
        }
        // A value made for another Windows user cannot be read here, so it goes out empty.
        for (const auto & field : sealed.items()) {
            try { result[field.key()] = open_secret(field.value().get<std::string>()); }
            catch (const std::exception &) { result[field.key()] = ""; }
        }
        return result;
    };
    for (const auto & server : state->servers) {
        const json & config = server->config;
        json row = json::object();
        if (config.value("kind", std::string()) == "http") {
            row["url"] = config.value("url", std::string());
            row["headers"] = opened(config.value("headers", json::object()));
        } else {
            const auto command = split_command(config.value("command", std::string()));
            if (command.empty()) continue;
            row["command"] = command[0];
            row["args"] = json(std::vector<std::string>(command.begin() + 1, command.end()));
            if (!config.value("directory", std::string()).empty()) row["cwd"] = config["directory"];
            row["env"] = opened(config.value("environment", json::object()));
        }
        servers[config.value("name", std::string())] = row;
    }
    return {{"mcpServers", servers}};
}

json mcp_hub::test(const json & input, const mcp_client::cancel_check & cancelled) {
    json saved = nullptr;
    if (!text_or(input, "id").empty()) {
        std::lock_guard<std::mutex> lock(state->mutex);
        saved = state->find_locked(input["id"])->config;
    }
    json request = input;
    if (!request.contains("name") && saved.is_null()) request["name"] = "test";
    const json config = server_config(request, saved);
    std::mutex log_mutex;
    json lines = json::array();
    const auto note = [&](const std::string & level, const std::string & text) {
        std::lock_guard<std::mutex> lock(log_mutex);
        if (lines.size() < max_log_lines) lines.push_back({{"at", now_ms()}, {"level", level}, {"text", text}});
    };
    json result;
    try {
        mcp_client::handlers handlers;
        handlers.log = note;
        mcp_client client(address_of(config, state->settings.home), handlers);
        const json hello = client.connect(state->start_timeout(config), cancelled);
        server_lists lists;
        read_lists(client, hello, state->connect_timeout(), lists, [&](const std::string & text) { note("error", text); });
        result = {{"ok", true}, {"info", lists.info}, {"tools", lists.tools.size()}, {"resources", lists.resources.size()}, {"templates", lists.templates.size()}, {"prompts", lists.prompts.size()}};
    } catch (const mcp_error & error) {
        result = {{"ok", false}, {"reason", error.reason}, {"detail", error.what()}};
    }
    result["lines"] = lines;
    return result;
}

json mcp_hub::refresh(const std::string & id) {
    json result;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        const auto server = state->find_locked(id);
        if (!state->enabled() || !server->config.value("enabled", true)) throw tool_error(409, "off", "The MCP server is turned off.");
        state->launch_locked(server);
        server->refresh = true;
        if (server->status == "error") server->status = "connecting";
        result = state->public_locked(*server);
    }
    state->wake.notify_all();
    state->changed();
    return result;
}

json mcp_hub::read_resource(const std::string & id, const std::string & uri, const mcp_client::cancel_check & cancelled) {
    if (uri.empty() || uri.size() > 8000) throw tool_error(400, "request", "Send the address of the resource.");
    return state->request(id, "resources/read", {{"uri", uri}}, cancelled);
}

json mcp_hub::get_prompt(const std::string & id, const std::string & name, const json & arguments, const mcp_client::cancel_check & cancelled) {
    if (name.empty()) throw tool_error(400, "request", "Send the name of the prompt.");
    json values = json::object();
    if (arguments.is_object()) for (const auto & field : arguments.items()) if (field.value().is_string()) values[field.key()] = field.value();
    return state->request(id, "prompts/get", {{"name", name}, {"arguments", values}}, cancelled);
}

json mcp_hub::complete(const std::string & id, const json & parameters) {
    if (!parameters.is_object() || !parameters.contains("ref") || !parameters.contains("argument")) throw tool_error(400, "request", "Send ref and argument.");
    return state->request(id, "completion/complete", {{"ref", parameters["ref"]}, {"argument", parameters["argument"]}, {"context", parameters.value("context", json::object())}}, {});
}

json mcp_hub::tools() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    json result = json::array();
    for (const auto & server : state->servers) {
        if (server->lists.tools.empty() || !server->config.value("enabled", true)) continue;
        auto tools = server->lists.tools;
        std::stable_sort(tools.begin(), tools.end(), [](const json & a, const json & b) { return a["name"] < b["name"]; });
        for (const auto & tool : tools) {
            json row = {{"server", server->config["id"]}, {"server_name", server->config["name"]}};
            row.update(public_tool(tool, server->config));
            row["schema"] = tool.contains("inputSchema") && tool["inputSchema"].is_object() ? tool["inputSchema"] : json{{"type", "object"}, {"properties", json::object()}};
            result.push_back(std::move(row));
        }
    }
    return result;
}

json mcp_hub::call(const std::string & id, const std::string & tool, const json & arguments, const mcp_client::cancel_check & cancelled) {
    return state->request(id, "tools/call", {{"name", tool}, {"arguments", arguments.is_object() ? arguments : json::object()}}, cancelled);
}
}
