// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The tools of the model: commands and child processes, the MCP client over a program and over HTTP, the list of servers,
// permissions, and the border of the working folder. The program side is this same test, started with --server.
#include "child-process.h"
#include "conversations.h"
#include "httplib.h"
#include "mcp-client.h"
#include "mcp-hub.h"
#include "secrets.h"
#include "tool-center.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

using json = nlohmann::ordered_json;
using namespace std::chrono_literals;
namespace fs = std::filesystem;

// Only the Windows build saves secrets (secrets.h). Elsewhere a secret is refused, and the rest works without one.
#if defined(_WIN32)
constexpr bool keeps_secrets = true;
#else
constexpr bool keeps_secrets = false;
#endif

// What a small MCP server answers. Returns null for a message that gets no answer.
static json answer(const json & message, int & added) {
    if (!message.contains("id")) return nullptr;
    const std::string method = message.value("method", "");
    const json parameters = message.value("params", json::object());
    json reply = {{"jsonrpc", "2.0"}, {"id", message["id"]}};
    if (method == "initialize") {
        reply["result"] = {{"protocolVersion", "2025-06-18"}, {"serverInfo", {{"name", "fake"}, {"version", "1"}}},
            {"capabilities", {{"tools", {{"listChanged", true}}}, {"resources", json::object()}, {"prompts", json::object()}}}};
    } else if (method == "tools/list") {
        // Two pages, so the client has to ask again.
        if (!parameters.contains("cursor")) {
            reply["result"] = {{"tools", {{{"name", "read_note"}, {"description", "Reads a note."}, {"inputSchema", {{"type", "object"}}}}}}, {"nextCursor", "2"}};
        } else {
            reply["result"] = {{"tools", {{{"name", "write_note"}, {"inputSchema", {{"type", "object"}}}}, {{"name", "sleep"}, {"annotations", {{"readOnlyHint", true}}}},
                {{"name", "env"}}, {{"name", "grow"}}, {{"name", "picture"}}, {{"name", "crash"}}}}};
            for (int i = 0; i < added; ++i) reply["result"]["tools"].push_back({{"name", "extra_" + std::to_string(i)}});
        }
    } else if (method == "resources/list") {
        reply["result"] = {{"resources", {{{"uri", "note:///1"}, {"name", "First"}, {"mimeType", "text/plain"}, {"size", 5}}}}};
    } else if (method == "resources/templates/list") {
        reply["result"] = {{"resourceTemplates", {{{"uriTemplate", "note:///{id}"}, {"name", "Any note"}}}}};
    } else if (method == "resources/read") {
        reply["result"] = {{"contents", {{{"uri", parameters["uri"]}, {"text", "hello"}}}}};
    } else if (method == "prompts/list") {
        reply["result"] = {{"prompts", {{{"name", "review"}, {"arguments", {{{"name", "topic"}, {"required", true}}}}}}}};
    } else if (method == "prompts/get") {
        reply["result"] = {{"messages", {{{"role", "user"}, {"content", {{"type", "text"}, {"text", "Review " + parameters["arguments"].value("topic", "")}}}}}}};
    } else if (method == "tools/call") {
        const std::string tool = parameters.value("name", "");
        std::string text = tool + " " + parameters["arguments"].dump();
        if (tool == "sleep") std::this_thread::sleep_for(1s);
        if (tool == "env") {
            const char * value = std::getenv("FAKE_SECRET");
            text = value ? value : "";
        }
        if (tool == "grow") ++added;
        if (tool == "crash") std::_Exit(3);
        if (tool == "picture") reply["result"] = {{"content", {{{"type", "image"}, {"mimeType", "image/png"}, {"data", "aGVsbG8="}}}}};
        else if (tool == "missing") reply["error"] = {{"code", -32602}, {"message", "Unknown tool"}};
        else reply["result"] = {{"content", {{{"type", "text"}, {"text", text}}}}, {"isError", tool == "write_note" && parameters["arguments"].empty()}};
    } else {
        reply["error"] = {{"code", -32601}, {"message", "Method not found"}};
    }
    return reply;
}

static int run_server() {
    std::cerr << "fake server started" << std::endl;
#if defined(_WIN32)
    // A write of nothing must not look like the end of the program.
    DWORD written = 0;
    WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), "", 0, &written, nullptr);
#endif
    int added = 0;
    for (std::string line; std::getline(std::cin, line);) {
        const int before = added;
        const json reply = answer(json::parse(line), added);
        if (!reply.is_null()) std::cout << reply.dump() << std::endl;
        if (added != before) std::cout << json{{"jsonrpc", "2.0"}, {"method", "notifications/tools/list_changed"}}.dump() << std::endl;
    }
    return 0;
}

template <typename F> static bool wait_for(F && condition, std::chrono::milliseconds limit = 10s) {
    for (const auto until = std::chrono::steady_clock::now() + limit; std::chrono::steady_clock::now() < until; std::this_thread::sleep_for(10ms)) if (condition()) return true;
    return condition();
}

template <typename F> static std::string reason_of(F && call) {
    try {
        call();
        return "";
    } catch (const sparkmoe::mcp_error & error) {
        return error.reason;
    } catch (const sparkmoe::tool_error & error) {
        return error.reason;
    }
}

template <typename F> static bool throws(F && call) {
    try { call(); } catch (const std::exception &) { return true; }
    return false;
}

static void test_commands() {
    using sparkmoe::join_command;
    using sparkmoe::split_command;
    using list = std::vector<std::string>;
    CHECK((split_command("npx -y  @scope/server D:\\Projects") == list{"npx", "-y", "@scope/server", "D:\\Projects"}));
    CHECK((split_command("\"C:\\Program Files\\a.exe\" --text \"two words\" \"\"") == list{"C:\\Program Files\\a.exe", "--text", "two words", ""}));
    CHECK((split_command("run \"D:\\My files\\\" last") == list{"run", "D:\\My files\\", "last"}));
    CHECK((split_command("run \"{\\\"a b\\\": 1}\"") == list{"run", "{\"a b\": 1}"}));
    CHECK(split_command("   ").empty());
    const list hard = {"C:\\My tools\\a.exe", "{\"a\": \"b c\"}", "", "D:\\My files\\", "plain"};
    CHECK(split_command(join_command(hard)) == hard);

    if (keeps_secrets) {
        CHECK(sparkmoe::open_secret(sparkmoe::seal_secret("\xd7\xa1\xd7\x95\xd7\x93 1")) == "\xd7\xa1\xd7\x95\xd7\x93 1");
        CHECK(sparkmoe::seal_secret("visible").find("visible") == std::string::npos);
    } else {
        CHECK(throws([]() { sparkmoe::seal_secret("visible"); }));
    }
}

static void test_sse() {
    std::vector<std::pair<std::string, std::string>> events;
    sparkmoe::sse_parser parser([&](const std::string & name, const std::string & data) { events.emplace_back(name, data); });
    const std::string text = ": comment\r\nevent: endpoint\r\ndata: /post?id=1\r\n\r\ndata: {\"a\":\ndata: 1}\n\nid: 4\n\ndata:x\n\n";
    // One byte at a time, as a slow network may bring it.
    for (const char c : text) parser.feed(&c, 1);
    CHECK(events.size() == 3);
    if (events.size() != 3) return;
    CHECK(events[0].first == "endpoint" && events[0].second == "/post?id=1");
    CHECK(events[1].first == "message" && events[1].second == "{\"a\":\n1}");
    CHECK(events[2].second == "x");
}

static void test_kinds() {
    const auto kind = [](const char * name, json notes = json::object(), bool remote = false) { return sparkmoe::mcp_tool_kind({{"name", name}, {"annotations", notes}}, remote); };
    CHECK(kind("read_file") == "read");
    CHECK(kind("list_directory") == "read");
    CHECK(kind("searchCode") == "read");
    CHECK(kind("write_file") == "files");
    CHECK(kind("moveFile") == "files");
    CHECK(kind("create_issue") == "act");
    CHECK(kind("write_query") == "act");
    CHECK(kind("read_query") == "read");
    CHECK(kind("mystery") == "unknown");
    CHECK(kind("mystery", {{"readOnlyHint", true}}) == "read");
    CHECK(kind("mystery", {{"readOnlyHint", false}}, true) == "act");
    CHECK(kind("mystery", {{"destructiveHint", true}}) == "act");
    // A server cannot hide a deletion by calling it read only.
    CHECK(kind("delete_file", {{"readOnlyHint", true}}) == "files");

    using sparkmoe::effective_permission;
    CHECK(effective_permission("always", "read", true) == "always");
    CHECK(effective_permission("always", "files", true) == "ask");
    CHECK(effective_permission("always", "unknown", true) == "ask");
    CHECK(effective_permission("always", "files", false) == "always");
    CHECK(effective_permission("ask", "read", false) == "ask");
    CHECK(effective_permission("block", "read", false) == "block");
    CHECK(effective_permission("nonsense", "read", false) == "ask");
}

static sparkmoe::mcp_address program_address(const std::string & self) {
    sparkmoe::mcp_address address;
    address.command = {self, "--server"};
    address.environment = {{"FAKE_SECRET", "s3cret value"}};
    return address;
}

static void test_program(const std::string & self) {
    std::mutex mutex;
    std::vector<std::string> log;
    std::atomic<int> changes{0};
    std::atomic<bool> ended{false};
    sparkmoe::mcp_client::handlers handlers;
    handlers.log = [&](const std::string & level, const std::string & text) {
        std::lock_guard<std::mutex> lock(mutex);
        log.push_back(level + " " + text);
    };
    handlers.notification = [&](const std::string & method) { if (method == "notifications/tools/list_changed") ++changes; };
    handlers.ended = [&]() { ended = true; };
    sparkmoe::mcp_client client(program_address(self), handlers);
    const json hello = client.connect(10s);
    CHECK(hello["serverInfo"]["name"] == "fake");
    CHECK(client.list("tools/list", "tools", 5s).size() == 7);
    CHECK(client.call("tools/call", {{"name", "env"}, {"arguments", json::object()}}, 5s)["content"][0]["text"] == "s3cret value");
    CHECK(reason_of([&]() { client.call("tools/call", {{"name", "missing"}, {"arguments", json::object()}}, 5s); }) == "remote");
    client.call("tools/call", {{"name", "grow"}, {"arguments", json::object()}}, 5s);
    CHECK(wait_for([&]() { return changes == 1; }));
    CHECK(wait_for([&]() {
        std::lock_guard<std::mutex> lock(mutex);
        return std::find(log.begin(), log.end(), "stderr fake server started") != log.end();
    }));
    const auto begin = std::chrono::steady_clock::now();
    CHECK(reason_of([&]() { client.call("tools/call", {{"name", "sleep"}, {"arguments", json::object()}}, 300ms); }) == "timeout");
    CHECK(reason_of([&]() { client.call("tools/call", {{"name", "sleep"}, {"arguments", json::object()}}, 30s, []() { return true; }); }) == "cancelled");
    CHECK(std::chrono::steady_clock::now() - begin < 3s);
    CHECK(client.alive());
    client.close();
    CHECK(reason_of([&]() { client.call("ping", nullptr, 1s); }) == "closed");
    CHECK(!ended);

    sparkmoe::mcp_client crashing(program_address(self), handlers);
    crashing.connect(10s);
    CHECK(reason_of([&]() { crashing.call("tools/call", {{"name", "crash"}, {"arguments", json::object()}}, 10s); }) == "ended");
    CHECK(wait_for([&]() { return ended.load(); }));

    sparkmoe::mcp_address missing;
    missing.command = {"spark-edge-no-such-program"};
    sparkmoe::mcp_client nobody(missing, {});
    CHECK(reason_of([&]() { nobody.connect(1s); }) == "missing");
}

#if defined(_WIN32)
// The same server over HTTP. mode: "json" answers at once, "sse" answers as a stream, "old" is the transport of 2024.
struct web_server {
    httplib::Server server;
    std::thread thread;
    std::string mode;
    int port = 0;
    int added = 0;
    std::atomic<int> sessions{0}, goodbyes{0};
    std::atomic<bool> forget{false};
    std::mutex mutex;
    std::vector<std::string> outgoing;
    std::string authorization, client;

    explicit web_server(std::string kind) : mode(std::move(kind)) {
        server.new_task_queue = []() { return new httplib::ThreadPool(16); };
        server.Post("/mcp", [this](const httplib::Request & request, httplib::Response & response) {
            if (mode == "old") {
                response.status = 405;
                return;
            }
            const json message = json::parse(request.body);
            const std::string method = message.value("method", "");
            {
                std::lock_guard<std::mutex> lock(mutex);
                authorization = request.get_header_value("Authorization");
                client = request.get_header_value("X-Client");
            }
            if (method == "initialize") {
                forget = false;
                response.set_header("Mcp-Session-Id", "session-" + std::to_string(++sessions));
            } else if (request.get_header_value("Mcp-Session-Id") != "session-" + std::to_string(sessions) || request.get_header_value("MCP-Protocol-Version") != "2025-06-18" || forget) {
                response.status = 404;
                return;
            }
            const json reply = answer(message, added);
            if (reply.is_null()) response.status = 202;
            else if (mode == "json") response.set_content(reply.dump(), "application/json");
            else response.set_chunked_content_provider("text/event-stream", [reply](size_t, httplib::DataSink & sink) {
                const std::string text = ": hello\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\n\nevent: message\ndata: " + reply.dump() + "\n\n";
                sink.write(text.data(), text.size());
                // Stays open, so the client must not wait for the end.
                std::this_thread::sleep_for(300ms);
                sink.done();
                return true;
            });
        });
        server.Delete("/mcp", [this](const httplib::Request &, httplib::Response &) { ++goodbyes; });
        server.Post("/moved", [](const httplib::Request &, httplib::Response & response) { response.set_redirect("/mcp", 307); });
        server.Post("/away", [](const httplib::Request &, httplib::Response & response) { response.set_redirect("http://example.com/mcp", 307); });
        server.Post("/locked", [](const httplib::Request &, httplib::Response & response) { response.status = 401; });
        server.Post("/page", [](const httplib::Request &, httplib::Response & response) { response.set_content("<html>hello</html>", "text/html"); });
        server.Get("/mcp", [this](const httplib::Request &, httplib::Response & response) {
            if (mode != "old") {
                response.status = 405;
                return;
            }
            response.set_chunked_content_provider("text/event-stream", [this](size_t offset, httplib::DataSink & sink) {
                std::string text;
                if (!offset) text = "event: endpoint\ndata: /messages?session=1\n\n";
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    for (const auto & item : outgoing) text += "event: message\ndata: " + item + "\n\n";
                    outgoing.clear();
                }
                if (!text.empty()) return sink.write(text.data(), text.size());
                std::this_thread::sleep_for(10ms);
                return sink.is_writable();
            });
        });
        server.Post("/messages", [this](const httplib::Request & request, httplib::Response & response) {
            const json reply = answer(json::parse(request.body), added);
            response.status = 202;
            response.set_content("Accepted", "text/plain");
            if (reply.is_null()) return;
            std::lock_guard<std::mutex> lock(mutex);
            outgoing.push_back(reply.dump());
        });
        port = server.bind_to_any_port("127.0.0.1");
        thread = std::thread([this]() { server.listen_after_bind(); });
        server.wait_until_ready();
    }
    ~web_server() {
        server.stop();
        thread.join();
    }
    std::string url(const std::string & path = "/mcp") const { return "http://127.0.0.1:" + std::to_string(port) + path; }
};

static void test_http() {
    for (const std::string mode : {"json", "sse", "old"}) {
        web_server server(mode);
        {
            sparkmoe::mcp_address address;
            address.url = server.url();
            address.headers = {{"Authorization", "Bearer key"}, {"X-Client", "spark-edge"}};
            sparkmoe::mcp_client client(address, {});
            CHECK(client.connect(10s)["serverInfo"]["name"] == "fake");
            CHECK(client.list("tools/list", "tools", 5s).size() == 7);
            const auto begin = std::chrono::steady_clock::now();
            CHECK(client.call("tools/call", {{"name", "read_note"}, {"arguments", {{"id", 4}}}}, 5s)["content"][0]["text"] == "read_note {\"id\":4}");
            CHECK(std::chrono::steady_clock::now() - begin < 250ms);
            CHECK(reason_of([&]() { client.call("tools/call", {{"name", "missing"}, {"arguments", json::object()}}, 5s); }) == "remote");
            CHECK(reason_of([&]() { client.call("tools/call", {{"name", "sleep"}, {"arguments", json::object()}}, 300ms); }) == "timeout");
            if (mode != "old") CHECK(server.authorization == "Bearer key" && server.client == "spark-edge");
            if (mode == "json") {
                server.forget = true;
                CHECK(reason_of([&]() { client.call("ping", nullptr, 5s); }) == "session");
                CHECK(!client.alive());
            }
        }
        if (mode == "sse") CHECK(wait_for([&]() { return server.goodbyes == 1; }));
    }
    web_server server("json");
    const auto connect = [](const std::string & url) {
        return reason_of([&]() {
            sparkmoe::mcp_address address;
            address.url = url;
            sparkmoe::mcp_client(address, {}).connect(5s);
        });
    };
    CHECK(connect(server.url("/moved")).empty());
    CHECK(connect(server.url("/away")) == "http");
    CHECK(connect(server.url("/locked")) == "auth");
    CHECK(connect(server.url("/nothing")) == "http");
    CHECK(connect(server.url("/page")) == "protocol");
    CHECK(connect("http://127.0.0.1:9/mcp") == "refused");
    CHECK(connect("http://name:password@127.0.0.1/mcp") == "protocol");
}
#endif

static void test_hub(const std::string & self, const fs::path & folder) {
    const auto secret = [](const json & value) { return keeps_secrets ? json{{"FAKE_SECRET", value}} : json::object(); };
    const std::string told = keeps_secrets ? "hidden words" : "";
    const std::string command = sparkmoe::join_command({self, "--server"});
    std::atomic<int> changes{0};
    std::chrono::milliseconds timeout = 5s;
    const auto options = [&]() {
        sparkmoe::mcp_hub::options result;
        result.data = folder;
        result.home = folder;
        result.changed = [&]() { ++changes; };
        result.timeout = [&]() { return timeout; };
        result.retry = 200ms;
        result.program_start = 10s;
        return result;
    };
    std::string id;
    {
        sparkmoe::mcp_hub hub(options());
        CHECK(hub.list()["servers"].empty());
        CHECK(reason_of([&]() { hub.add({{"name", ""}, {"kind", "stdio"}, {"command", "x"}}); }) == "name");
        CHECK(reason_of([&]() { hub.add({{"name", "a"}, {"kind", "stdio"}, {"command", "  "}}); }) == "command");
        CHECK(reason_of([&]() { hub.add({{"name", "a"}, {"kind", "http"}, {"url", "file:///c:/x"}}); }) == "url");
        CHECK(reason_of([&]() { hub.add({{"name", "a"}, {"kind", "http"}, {"url", "http://x/"}, {"headers", {{"Bad Name", "x"}}}}); }) == "header");
        CHECK(reason_of([&]() { hub.add({{"name", "a"}, {"kind", "http"}, {"url", "http://x/"}, {"headers", {{"X-A", "one\r\nX-B: two"}}}}); }) == "values");
        if (!keeps_secrets) {
            CHECK(throws([&]() { hub.add({{"name", "Notes"}, {"kind", "stdio"}, {"command", command}, {"environment", {{"FAKE_SECRET", "hidden words"}}}}); }));
            CHECK(hub.list()["servers"].empty());
        }
        const json added = hub.add({{"name", "Notes"}, {"kind", "stdio"}, {"command", command}, {"environment", secret("hidden words")}});
        id = added["id"];
        CHECK(added["status"] == "off" && added["environment"] == (keeps_secrets ? json({"FAKE_SECRET"}) : json::array()));
        hub.start();
        const auto server = [&]() { return hub.list()["servers"][0]; };
        CHECK(wait_for([&]() { return server()["status"] == "connected"; }));
        CHECK(server()["tools"].size() == 7 && server()["resources"].size() == 1 && server()["templates"].size() == 1 && server()["prompts"].size() == 1);
        CHECK(server()["tools"][0]["permission"] == "ask" && server()["tools"][0]["kind"] == "read" && server()["tools"][1]["kind"] == "act");
        CHECK(hub.list().dump().find("hidden words") == std::string::npos);
        CHECK(hub.call(id, "env", json::object())["content"][0]["text"] == told);
        CHECK(hub.read_resource(id, "note:///1")["contents"][0]["text"] == "hello");
        CHECK(hub.get_prompt(id, "review", {{"topic", "tests"}})["messages"][0]["content"]["text"] == "Review tests");
        CHECK(!hub.connection_log(id)["lines"].empty());

        // The list is read again when the server says that it changed.
        hub.call(id, "grow", json::object());
        CHECK(wait_for([&]() { return server()["tools"].size() == 8; }));

        // Permissions and names do not break the connection.
        hub.update(id, {{"permissions", {{"read_note", "always"}, {"env", "block"}}}, {"name", "My notes"}});
        CHECK(server()["status"] == "connected" && server()["tools"][0]["permission"] == "always" && server()["tools"][3]["permission"] == "block");
        CHECK(server()["tools"].size() == 8);
        CHECK(reason_of([&]() { hub.update(id, {{"permissions", {{"env", "maybe"}}}}); }) == "permission");

        // A program that crashes is started again.
        CHECK(reason_of([&]() { hub.call(id, "crash", json::object()); }) == "ended");
        CHECK(wait_for([&]() { return server()["status"] == "connected" && server()["tools"].size() == 7; }));

        // null keeps the saved secret, and a test uses it too.
        CHECK(hub.test({{"id", id}, {"environment", secret(nullptr)}})["tools"] == 7);
        CHECK(hub.test({{"name", "x"}, {"kind", "stdio"}, {"command", "spark-edge-no-such-program"}})["reason"] == "missing");
        json changed = secret(nullptr);
        if (keeps_secrets) changed["OTHER"] = "1";
        hub.update(id, {{"environment", changed}});
        CHECK(wait_for([&]() { return server()["status"] == "connected"; }));
        CHECK(hub.call(id, "env", json::object())["content"][0]["text"] == told);

        hub.update(id, {{"enabled", false}});
        CHECK(server()["status"] == "off" && server()["tools"].empty() && hub.tools().empty());
        CHECK(reason_of([&]() { hub.call(id, "env", json::object()); }) == "off");
        hub.update(id, {{"enabled", true}});

        hub.remove(id);
        CHECK(hub.list()["servers"].empty());
        CHECK(reason_of([&]() { hub.remove(id); }) == "missing_server");
        hub.restore(id);
        CHECK(wait_for([&]() { return server()["status"] == "connected"; }));
        CHECK(hub.call(id, "env", json::object())["content"][0]["text"] == told);

        json file = {{"mcpServers", {{"My notes", {{"command", "x"}}}, {"files", {{"command", self}, {"args", {"--server", "D:\\My files"}}, {"env", {{"KEY", "value"}}}}},
            {"web", {{"url", "http://127.0.0.1:9/mcp"}, {"headers", {{"Authorization", "Bearer x"}}}}}, {"empty", json::object()}}}};
        if (!keeps_secrets) {
            file["mcpServers"]["files"].erase("env");
            file["mcpServers"]["web"].erase("headers");
        }
        const json imported = hub.import(file);
        CHECK(imported["added"].size() == 2 && imported["skipped"].size() == 2);
        CHECK(imported["skipped"][0]["reason"] == "exists" && imported["skipped"][1]["reason"] == "command");
        CHECK(hub.list()["servers"][1]["enabled"] == false && hub.list()["servers"][1]["status"] == "off");
        CHECK(reason_of([&]() { hub.import({{"theme", "dark"}}); }) == "request");

        // Credentials saved for one address do not move to another.
        const std::string web = imported["added"][1]["id"];
        CHECK(reason_of([&]() { hub.update(web, {{"url", "http://127.0.0.2:9/mcp"}, {"headers", {{"Authorization", nullptr}}}}); }) == "values");
        CHECK(hub.update(web, {{"url", "http://127.0.0.2:9/mcp"}})["headers"].empty());
        hub.update(web, {{"enabled", true}});
        CHECK(wait_for([&]() { return hub.list()["servers"][2]["status"] == "error"; }));
        CHECK(changes > 5);
    }
    {
        std::ifstream input(folder / "mcp.json", std::ios::binary);
        const std::string text((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
        CHECK(text.find("My notes") != std::string::npos && text.find("hidden words") == std::string::npos && text.find("Bearer x") == std::string::npos);
        sparkmoe::mcp_hub hub(options());
        CHECK(hub.list()["servers"].size() == 3 && hub.list()["servers"][0]["status"] == "off");
        hub.start();
        CHECK(wait_for([&]() { return hub.list()["servers"][0]["status"] == "connected"; }));
        CHECK(hub.call(id, "env", json::object())["content"][0]["text"] == told);
    }
    std::ofstream(folder / "mcp.json", std::ios::binary) << "{ broken";
    sparkmoe::mcp_hub hub(options());
    CHECK(hub.list()["servers"].empty() && fs::exists(folder / "mcp-recovery.json"));
}

static void test_folder(const fs::path & base) {
    using sparkmoe::path_in_folder;
    const fs::path folder = base / "work";
    fs::create_directories(folder / "sub");
    fs::create_directories(base / "work-other");
    std::ofstream(folder / "a.txt") << "inside";
    std::ofstream(base / "secret.txt") << "outside";
    const auto refused = [&](const std::string & path) { return reason_of([&]() { path_in_folder(folder, path); }) == "outside"; };
    CHECK(path_in_folder(folder, "a.txt") == fs::canonical(folder / "a.txt"));
    CHECK(path_in_folder(folder, "") == fs::canonical(folder));
    CHECK(path_in_folder(folder, "sub/../new/file.txt") == fs::canonical(folder) / "new" / "file.txt");
    CHECK(path_in_folder(folder, (folder / "a.txt").u8string()) == fs::canonical(folder / "a.txt"));
    CHECK(refused("../secret.txt"));
    CHECK(refused("sub/../../secret.txt"));
    CHECK(refused((base / "secret.txt").u8string()));
    // A folder whose name only begins the same way is not inside.
    CHECK(refused((base / "work-other" / "x.txt").u8string()));
    CHECK(refused(std::string("a.txt\n")));
#if defined(_WIN32)
    CHECK(path_in_folder(folder, "SUB\\..\\A.TXT") == fs::canonical(folder / "a.txt"));
    CHECK(refused("C:secret.txt"));
    CHECK(refused("a.txt:hidden"));
    CHECK(refused("\\\\.\\pipe\\x"));
    CHECK(refused("\\Windows\\win.ini"));
    CHECK(refused("//server/share/x"));
    // A junction needs no rights, unlike a symbolic link.
    const std::string make = "cmd /d /c mklink /J \"" + (folder / "door").u8string() + "\" \"" + (base / "work-other").u8string() + "\" >nul";
    if (std::system(make.c_str()) == 0) CHECK(refused("door/x.txt"));
#endif
    CHECK(reason_of([&]() { path_in_folder(base / "no-such-folder", "a.txt"); }) == "folder");
    CHECK(reason_of([&]() { path_in_folder("", "a.txt"); }) == "folder");
}

static void test_center(const std::string & self, const fs::path & base) {
    const fs::path folder = base / "work";
    sparkmoe::conversation_store conversations(base / "store");
    const auto message = [](const char * role, const std::string & text) { return json{{"id", std::string(role) + "1"}, {"role", role}, {"content", text}, {"parent", nullptr}, {"children", json::array()}}; };
    const json first = conversations.create({{"name", "Garden"}, {"messages", {message("user", "When do I plant tomatoes and basil?"), message("assistant", "Plant tomatoes in spring.")}}});
    conversations.create({{"name", "Cooking"}, {"messages", {message("user", "A sauce of tomatoes")}}});
    sparkmoe::mcp_hub::options hub_options;
    hub_options.data = base / "center";
    fs::create_directories(hub_options.data);
    hub_options.timeout = []() { return std::chrono::seconds(5); };
    sparkmoe::mcp_hub hub(hub_options);
    const std::string id = hub.add({{"name", "Notes"}, {"kind", "stdio"}, {"command", sparkmoe::join_command({self, "--server"})}})["id"];
    json saved = sparkmoe::tool_settings::initialize({{"builtin", {{"conversations", true}}}}, true);
    saved["folder"] = json::object();
    sparkmoe::tool_center::options options;
    options.settings = [&]() { return saved; };
    options.computer = []() { return json{{"memory", "enough"}}; };
    options.default_folder = folder / "default";
    sparkmoe::tool_center center(options, hub, conversations);
    const auto names = [&]() {
        std::vector<std::string> result;
        const json listed = center.list();
        for (const auto & tool : listed["tools"]) result.push_back(tool["name"]);
        return result;
    };
    const auto has = [&](const std::string & name) {
        const auto all = names();
        return std::find(all.begin(), all.end(), name) != all.end();
    };
    center.list();
    CHECK(wait_for([&]() { return has("read_note"); }));
    CHECK(has("computer_status") && !has("current_time") && has("search_conversations") && !has("read_media"));

    CHECK(center.call({{"name", "computer_status"}})["text"].get<std::string>().find("enough") != std::string::npos);
    const std::string found = center.call({{"name", "search_conversations"}, {"arguments", {{"query", "tomatoes basil"}}}})["text"];
    const json matches = json::parse(found);
    CHECK(matches["found"] == 2 && matches["conversations"][0]["title"] == "Garden" && matches["conversations"][0]["excerpts"].size() == 2);
    // The conversation that asks is not an earlier one.
    CHECK(json::parse(center.call({{"name", "search_conversations"}, {"conversation", first["id"]}, {"arguments", {{"query", "tomatoes"}}}})["text"].get<std::string>())["found"] == 1);

    // A word without points finds it with them, and the name of an attached file counts.
    json pointed = message("user", "\xd7\xa9\xd7\x81\xd6\xb8\xd7\x9c\xd7\x95\xd6\xb9\xd7\x9d");
    pointed["extra"] = json::array({{{"type", "text"}, {"name", "Seeds.csv"}}});
    conversations.create({{"name", "Points"}, {"messages", {pointed}}});
    for (const char * word : {"\xd7\xa9\xd7\x9c\xd7\x95\xd7\x9d", "seeds.csv"}) {
        const json hit = json::parse(center.call({{"name", "search_conversations"}, {"arguments", {{"query", word}}}})["text"].get<std::string>());
        CHECK(hit["found"] == 1 && hit["conversations"][0]["title"] == "Points" && hit["conversations"][0]["excerpts"].size() == 1);
    }

    // Every new tool asks first, and the answer of the user comes with the second call.
    const json call = {{"name", "read_note"}, {"arguments", {{"id", 7}}}};
    json approved = call;
    approved["approved"] = true;
    CHECK(reason_of([&]() { center.call(call); }) == "approval");
    CHECK(center.call(approved)["text"] == "read_note {\"id\":7}");
    hub.update(id, {{"permissions", {{"read_note", "always"}, {"write_note", "always"}, {"env", "block"}}}});
    CHECK(center.call(call)["text"] == "read_note {\"id\":7}");
    // "Always" does not cover a tool that changes something, unless the user turned that rule off.
    CHECK(reason_of([&]() { center.call({{"name", "write_note"}}); }) == "approval");
    saved["behavior"]["approve_changes"] = false;
    CHECK(center.call({{"name", "write_note"}, {"arguments", {{"a", 1}}}})["error"] == false);
    CHECK(center.call({{"name", "write_note"}})["error"] == true);
    CHECK(reason_of([&]() { center.call({{"name", "env"}, {"approved", true}}); }) == "blocked");
    const json picture = center.call({{"name", "picture"}, {"approved", true}});
    CHECK(picture["attachments"].size() == 1 && conversations.read_attachment(picture["attachments"][0]["id"]).bytes == "hello");
    saved["behavior"]["mcp"] = false;
    CHECK(!has("read_note"));
    CHECK(reason_of([&]() { center.call(approved); }) == "off");
    CHECK(reason_of([&]() { center.call({{"name", "current_time"}}); }) == "off");

    // The files for "@", and a picture from the working folder.
    std::ofstream(folder / "sub" / "deep.png", std::ios::binary) << "picture";
    fs::create_directories(folder / "node_modules" / "deep");
    saved["folder"] = {{"path", folder.u8string()}, {"enabled", true}, {"read", true}, {"depth", 1}};
    CHECK(center.files("dee")["files"].empty());
    saved["folder"]["depth"] = 3;
    const json files = center.files("deep");
    CHECK(files["files"].size() == 1 && files["files"][0]["path"] == "sub/deep.png" && files["files"][0]["size"] == 7);
    CHECK(center.files("SUB\\")["files"].size() == 1);
    CHECK(center.files("door")["files"].empty());
    CHECK(center.read_file("sub/deep.png").mime == "image/png");
    CHECK(reason_of([&]() { center.read_file("../secret.txt"); }) == "outside");
    CHECK(has("read_media"));
    CHECK(center.call({{"name", "read_media"}, {"arguments", {{"path", "sub/deep.png"}}}})["attachments"][0]["name"] == "deep.png");
    CHECK(center.call({{"name", "read_media"}, {"arguments", {{"path", "a.txt"}}}})["error"] == true);
    // "@" works with every folder tool off. "enabled" of an older profile keeps its groups off.
    saved["folder"] = {{"path", folder.u8string()}, {"enabled", false}, {"read", true}, {"shell", true}};
    CHECK(!has("read_media") && !center.settings().folder_shell);
    CHECK(center.files("deep")["files"].size() == 1 && center.read_file("sub/deep.png").bytes == "picture");
    // The default folder is made only for a tool that needs it.
    saved["folder"] = json::object();
    CHECK(center.list()["folder"]["default"] == true && center.files("a")["files"].empty() && !fs::exists(folder / "default"));
    saved["folder"] = {{"enabled", true}, {"write", true}};
    CHECK(center.settings().folder_write && fs::exists(folder / "default"));
    saved["folder"] = {{"path", folder.u8string()}, {"enabled", true}, {"read", true}};
    // Without the engine program the other tools still work, and the reason is told.
    CHECK(!center.list()["folder"]["error"].get<std::string>().empty());
}

int main(int count, char ** arguments) {
    if (count > 1 && std::string(arguments[1]) == "--server") return run_server();
    // The folder of the build may have letters that the arguments of main() cannot carry.
#if defined(_WIN32)
    const std::string self = [&]() {
        wchar_t path[32768];
        GetModuleFileNameW(nullptr, path, 32768);
        return fs::path(path).u8string();
    }();
#else
    const std::string self = fs::canonical(arguments[0]).u8string();
#endif
    const fs::path folder = fs::temp_directory_path() / "spark-edge-test-tools";
    std::error_code ignored;
    fs::remove_all(folder, ignored);
    fs::create_directories(folder);
    const auto run = [](const char * name, const std::function<void()> & test) {
        const auto begin = std::chrono::steady_clock::now();
        test();
        std::printf("%s: %lld ms\n", name, static_cast<long long>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - begin).count()));
    };
    try {
        run("commands", test_commands);
        run("event stream", test_sse);
        run("kinds", test_kinds);
        run("program", [&]() { test_program(self); });
#if defined(_WIN32)
        run("http", test_http);
#endif
        run("server list", [&]() { test_hub(self, folder); });
        run("working folder", [&]() { test_folder(folder); });
        run("tool center", [&]() { test_center(self, folder); });
    } catch (const std::exception & error) {
        std::fprintf(stderr, "Unexpected error: %s\n", error.what());
        ++failures;
    }
    fs::remove_all(folder, ignored);
    if (failures) {
        std::fprintf(stderr, "%d checks failed\n", failures);
        return 1;
    }
    std::puts("All tool checks passed");
    return 0;
}
