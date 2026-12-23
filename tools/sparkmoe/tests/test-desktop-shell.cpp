// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// What Windows can ask of the program, the shortcut of the quick window, and what ends while the user looks elsewhere.
#include "desktop-notices.h"
#include "launch-request.h"
#include "windows-shell.h"
#include <cstdio>

using json = nlohmann::ordered_json;
using sparkmoe::desktop_notices;
using sparkmoe::launch_request;
using sparkmoe::link_request;
using sparkmoe::taskbar_progress;

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

static void test_arguments() {
    const json show = {{"action", "show"}};
    CHECK(launch_request({}) == show);
    CHECK(launch_request({"--new-chat"})["action"] == "new-chat");
    CHECK(launch_request({"--quick-ask"})["action"] == "quick-ask");
    CHECK(launch_request({"--model", "lfm3-8b"}) == json({{"action", "model"}, {"id", "lfm3-8b"}}));
    CHECK(launch_request({"--open", "C:\\Models\\a b.gguf"}) == json({{"action", "file"}, {"path", "C:\\Models\\a b.gguf"}}));
    CHECK(launch_request({"--add", "C:\\a.gguf"}) == json({{"action", "add"}, {"path", "C:\\a.gguf"}}));
    CHECK(launch_request({"C:\\Models\\A.GGUF"}) == json({{"action", "file"}, {"path", "C:\\Models\\A.GGUF"}}));
    CHECK(launch_request({"C:\\notes.txt"}) == show);
    CHECK(launch_request({"--model"}) == show);
    CHECK(launch_request({"--model", ""}) == show);
    CHECK(launch_request({"--unknown", "x"}) == show);
    // A quote in a link ends its argument, and the rest becomes arguments of their own.
    CHECK(launch_request({"--link", "spark-edge://chat", "--add", "\\\\server\\share\\a.gguf"}) == show);
    CHECK(launch_request({"--link", "spark-edge://chat", "--quick-ask"}) == show);
}

static void test_links() {
    const auto route = [](const std::string & url) { return link_request(url).value("route", std::string()); };
    CHECK(route("spark-edge://models") == "/#/models");
    CHECK(route("spark-edge://models/") == "/#/models");
    CHECK(route("SPARK-EDGE://Settings/keys?x=1#y") == "/#/settings/keys");
    CHECK(route("spark-edge:models/qwen3-4b-q4-k-m") == "/#/models/qwen3-4b-q4-k-m");
    CHECK(route("spark-edge://chat/0b9f-77") == "/#/chat/0b9f-77");
    CHECK(link_request("spark-edge://new")["action"] == "new-chat");
    CHECK(link_request("spark-edge://quick")["action"] == "quick-ask");
    for (const char * bad : {"", "spark-edge:", "spark-edge://", "spark-edge://open/1234", "spark-edge://legacy", "spark-edge://server/x", "spark-edge://models/a/b", "spark-edge://models/a%2Fb",
             "spark-edge://models/a b", "spark-edge://models/<script>", "spark-edge://chat/\r\nx", "https://example.com/models", "spark-edge://quick/x", "spark-edge://new/x"}) {
        CHECK(link_request(bad) == json({{"action", "show"}}));
    }
    for (const char * address : {"/#/models", "/#/models/lfm3-1.7b-q4-k-m", "/#/discover/downloads", "/#/activity/requests"}) CHECK(route(sparkmoe::route_link(address)) == address);
    CHECK(link_request(sparkmoe::route_link("")) == json({{"action", "show"}}));
    CHECK(link_request("spark-edge://models/" + std::string(2000, 'a'))["action"] == "show");
}

static void test_box() {
    sparkmoe::launch_box box;
    const auto token = box.put({{"action", "file"}, {"path", "a"}});
    CHECK(token.size() == 32 && token.find_first_not_of("0123456789abcdef") == std::string::npos);
    CHECK(token != box.put({{"action", "file"}}));
    CHECK(box.take("0").is_null());
    CHECK(box.take(token)["path"] == "a");
    CHECK(box.take(token).is_null());
    const auto first = box.put({{"n", 0}});
    for (int i = 0; i < 20; ++i) box.put({{"n", i}});
    CHECK(box.take(first).is_null());
}

static void test_hotkeys() {
    const auto text = [](const std::string & value) { const auto key = sparkmoe::parse_hotkey(value); return key ? key->text : std::string(); };
    CHECK(text("ctrl+shift+space") == "Ctrl+Shift+Space");
    CHECK(text("Shift+Alt+q") == "Alt+Shift+Q");
    CHECK(text("Win+F12") == "Win+F12");
    const auto key = sparkmoe::parse_hotkey("Ctrl+Shift+Space");
    CHECK(key && key->modifiers == 6 && key->key == 0x20);
    CHECK(sparkmoe::parse_hotkey("Ctrl+F24")->key == 0x87);
    for (const char * bad : {"", "Space", "Shift+A", "Ctrl", "Ctrl+", "+A", "Ctrl+Ctrl+A", "Ctrl+A+B", "A+Ctrl", "Ctrl+F25", "Ctrl+Enter", "Ctrl+F0", "Ctrl + A"}) CHECK(!sparkmoe::parse_hotkey(bad));
    CHECK(text("Ctrl+F") == "Ctrl+F");
}

static json model(const char * value, bool failed = false) {
    return json::array({{{"id", "m"}, {"name", "Model M"}, {"status", {{"value", value}, {"failed", failed}}}}});
}

static void test_loads() {
    const json none = json::array();
    {
        desktop_notices notices(0);
        CHECK(!notices.waits_for_load());
        // No user asked for it.
        notices.update(model("loading"), none, none, 1000);
        CHECK(notices.update(model("loaded"), none, none, 60000).empty());
        notices.load_asked("m", 100000);
        CHECK(notices.waits_for_load());
        // The engine still shows the end of an earlier load.
        CHECK(notices.update(model("unloaded", true), none, none, 100500).empty());
        CHECK(notices.update(model("loading"), none, none, 101000).empty());
        const auto told = notices.update(model("loaded"), none, none, 142000);
        CHECK(told.size() == 1 && told[0].kind == "model-ready" && told[0].subject == "Model M" && told[0].duration_ms == 42000);
        CHECK(!notices.waits_for_load());
        CHECK(notices.update(model("loaded"), none, none, 143000).empty());
    }
    {
        desktop_notices notices(0);
        notices.load_asked("m", 0);
        CHECK(notices.update(model("loaded"), none, none, 2000).empty());
        notices.load_asked("m", 10000);
        notices.update(model("loading"), none, none, 11000);
        const auto told = notices.update(model("unloaded", true), none, none, 12000);
        CHECK(told.size() == 1 && told[0].kind == "model-failed" && told[0].route == "/#/models/m");
        // The user stopped it.
        notices.load_asked("m", 20000);
        notices.update(model("loading"), none, none, 21000);
        CHECK(notices.update(model("unloaded"), none, none, 30000).empty());
        CHECK(!notices.waits_for_load());
        // The model left the library.
        notices.load_asked("gone", 40000);
        CHECK(notices.update(none, none, none, 41000).empty() && notices.waits_for_load());
        CHECK(notices.update(none, none, none, 51000).empty() && !notices.waits_for_load());
    }
}

static json job(const char * id, const char * status, int64_t done = 0, int64_t total = 0) {
    return {{"id", id}, {"filename", std::string(id) + ".gguf"}, {"status", status}, {"downloaded_bytes", done}, {"total_bytes", total}};
}

static void test_downloads() {
    const json none = json::array();
    desktop_notices notices(0);
    CHECK(notices.update(none, json::array({job("old", "completed"), job("a", "downloading"), job("b", "failed")}), none, 0).empty());
    auto told = notices.update(none, json::array({job("old", "completed"), job("a", "completed"), job("b", "failed")}), none, 1);
    CHECK(told.size() == 1 && told[0].kind == "download-done" && told[0].subject == "a.gguf");
    CHECK(notices.update(none, json::array({job("a", "completed"), job("b", "queued")}), none, 2).empty());
    told = notices.update(none, json::array({job("a", "completed"), job("b", "failed")}), none, 3);
    CHECK(told.size() == 1 && told[0].kind == "download-failed");
}

static void test_progress() {
    const json none = json::array();
    using mode = taskbar_progress::mode;
    CHECK(sparkmoe::progress_of(none, none).state == mode::none);
    CHECK(sparkmoe::progress_of(model("loaded"), json::array({job("a", "paused", 1, 2), job("b", "queued", 0, 5)})).state == mode::none);
    CHECK(sparkmoe::progress_of(model("loading"), none).state == mode::unknown);
    json loading = model("loading");
    loading[0]["status"]["load"] = 0.25;
    CHECK(sparkmoe::progress_of(loading, json::array({job("a", "downloading", 1, 2)})) == (taskbar_progress{mode::value, 0.25}));
    CHECK(sparkmoe::progress_of(none, json::array({job("a", "downloading", 25, 50), job("b", "queued", 0, 50)})) == (taskbar_progress{mode::value, 0.25}));
    CHECK(sparkmoe::progress_of(none, json::array({job("a", "downloading")})).state == mode::unknown);
}

static json request(uint64_t id, int64_t started, int64_t duration, int64_t input, int tools, const char * state = "done", const char * kind = "agent") {
    return {{"id", id}, {"started_ms", started}, {"state", state}, {"source", {{"kind", kind}, {"id", "claude-code"}, {"name", "Claude Code"}}},
        {"duration_ms", duration}, {"input_tokens", input}, {"tool_calls", tools}};
}

static void test_agents() {
    const json none = json::array();
    const auto update = [&](desktop_notices & notices, const json & rows, int64_t now) { return notices.update(none, none, rows, now); };
    // Newest first: a question, two tools and the final answer.
    const json run = json::array({request(4, 60000, 10000, 900, 0), request(3, 30000, 10000, 800, 1), request(2, 12000, 10000, 700, 2), request(1, 10000, 1000, 50, 0)});
    {
        desktop_notices notices(0);
        CHECK(update(notices, run, 72000).empty());
        const auto told = update(notices, run, 75000);
        CHECK(told.size() == 1 && told[0].kind == "agent-done" && told[0].subject == "Claude Code" && told[0].requests == 4 && told[0].duration_ms == 60000);
        CHECK(update(notices, run, 80000).empty());
        // A short question after a pause is a run of its own.
        json next = run;
        next.insert(next.begin(), request(5, 100000, 3000, 950, 0));
        CHECK(update(notices, next, 120000).empty());
    }
    {
        desktop_notices notices(0);
        // The tool still runs, and a small side request ended after the request that asked for it.
        CHECK(update(notices, json::array({request(3, 61000, 1000, 40, 0), request(2, 20000, 40000, 800, 1), request(1, 10000, 9000, 700, 1)}), 200000).empty());
        CHECK(update(notices, json::array({request(2, 20000, 40000, 800, 1), request(1, 10000, 9000, 700, 1)}), 200000).empty());
        CHECK(update(notices, json::array({request(3, 70000, 100, 10, 0, "reading"), request(2, 20000, 40000, 800, 0)}), 70100).empty());
        CHECK(update(notices, json::array({request(2, 20000, 40000, 800, 0, "stopped")}), 200000).empty());
        CHECK(update(notices, json::array({request(2, 20000, 40000, 800, 0, "done", "chat")}), 200000).empty());
        // A side request that ends last does not hide the final answer.
        CHECK(update(notices, json::array({request(4, 62000, 9000, 40, 0), request(3, 61000, 8000, 900, 0), request(2, 20000, 40000, 800, 1)}), 200000).size() == 1);
    }
    {
        desktop_notices notices(100000);
        CHECK(update(notices, run, 200000).empty());
    }
}

static void test_texts() {
    for (const char * kind : {"model-ready", "model-failed", "download-done", "download-failed", "agent-done"}) {
        const sparkmoe::desktop_notice notice{kind, "Name", "/", 95000, 3};
        for (const bool hebrew : {false, true}) {
            const auto [title, body] = sparkmoe::notice_text(notice, hebrew);
            CHECK(!title.empty() && body.find("Name") != std::string::npos);
            // Windows takes the direction of a line from its first letter.
            CHECK(!hebrew || (static_cast<unsigned char>(title[0]) == 0xD7 && static_cast<unsigned char>(body[0]) == 0xD7));
        }
    }
    CHECK(sparkmoe::notice_text({"model-ready", "A", "/", 42000, 0}, false).second == "A loaded in 42 seconds");
    CHECK(sparkmoe::notice_text({"agent-done", "A", "/", 95000, 1}, false).second == "A finished its work (1 request, 1:35 minutes)");
}

int main() {
    test_arguments();
    test_links();
    test_box();
    test_hotkeys();
    test_loads();
    test_downloads();
    test_progress();
    test_agents();
    test_texts();
    if (failures == 0) std::puts("desktop shell: all checks passed");
    return failures == 0 ? 0 : 1;
}
