// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The request list of the activity screen: who sent a request, its stages and tokens in each protocol, and the chart samples.
#include "request-log.h"
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

using json = nlohmann::ordered_json;

static void feed(sparkmoe::request_log::tracker & tracker, const std::string & text, size_t piece = 7) {
    // The parts of a stream do not end where its events end.
    for (size_t at = 0; at < text.size(); at += piece) tracker.data(text.data() + at, std::min(piece, text.size() - at));
}

static std::string read_file(const std::filesystem::path & path) {
    std::ifstream input(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(input), {}};
}

static void test_sources() {
    const auto source = [](const char * agent, const char * origin = "", bool background = false) { return sparkmoe::source_from_headers(agent, origin, background); };
    CHECK(source("claude-cli/2.1.0 (external, cli)").id == "claude-code");
    CHECK(source("codex_cli_rs/0.40.0 (Windows 10)").id == "codex");
    CHECK(source("Mozilla/5.0", "Codex Desktop").id == "codex-desktop");
    CHECK(source("opencode/1.0.2").kind == "agent");
    const std::string page = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36 Edg/140";
    CHECK(source(page.c_str()).kind == "chat");
    CHECK(source(page.c_str(), "", true).kind == "helper");
    CHECK(source("curl/8.4.0").name == "curl");
    CHECK(source("OpenAI/Python 1.50.0").name == "Python (openai)");
    CHECK(source("my-tool<script>/1.0").name == "my-toolscript");
    CHECK(source("").kind == "api");
    CHECK(source("").name.empty());
}

static void test_requests(const std::filesystem::path & folder) {
    const auto file = folder / "requests.jsonl";
    {
        sparkmoe::request_log log(file);
        CHECK(log.live()["today"] == 0);
        const auto revision = log.live()["revision"].get<uint64_t>();

        // A chat of the app: reading progress, two words, and the exact numbers of the engine at the end.
        sparkmoe::request_info chat;
        chat.source = {"chat", "", "", false};
        chat.protocol = "chat";
        chat.model = "model-a";
        chat.conversation = "conversation-1";
        chat.stream = true;
        auto first = log.start(chat);
        auto live = log.live();
        CHECK(live["revision"].get<uint64_t>() > revision);
        CHECK(live["active"].size() == 1);
        CHECK(live["active"][0]["state"] == "queued");
        CHECK(live["connected"].size() == 1);
        CHECK(live["connected"][0]["source"]["kind"] == "chat");
        CHECK(live["connected"][0]["last_ms"].is_null());
        first->admitted(false);
        CHECK(log.live()["active"][0]["state"] == "loading");
        log.observe("model-a", true, false);
        CHECK(log.live()["active"][0]["state"] == "reading");
        first->drive_start(1000);
        first->head(200, true);
        feed(*first, "data: {\"choices\":[{\"delta\":{}}],\"prompt_progress\":{\"total\":100,\"cache\":60,\"processed\":80,\"time_ms\":20}}\n\n");
        live = log.live();
        CHECK(live["active"][0]["state"] == "reading");
        CHECK(live["active"][0]["input_tokens"] == 100);
        CHECK(live["active"][0]["cached_tokens"] == 60);
        feed(*first, "data: {\"choices\":[{\"delta\":{\"content\":\"secret words\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"more\"}}]}\n\n");
        live = log.live();
        CHECK(live["active"][0]["state"] == "writing");
        CHECK(live["active"][0]["output_tokens"] == 2);
        feed(*first, "data: {\"choices\":[],\"timings\":{\"cache_n\":60,\"prompt_n\":40,\"prompt_ms\":30.0,\"predicted_n\":12,\"predicted_ms\":600.0}}\n\ndata: [DONE]\n\n");
        first->drive_end(5000);
        first->finish(true, false);
        auto rows = log.list(10)["requests"];
        CHECK(rows.size() == 1);
        CHECK(rows[0]["state"] == "done");
        CHECK(rows[0]["input_tokens"] == 100);
        CHECK(rows[0]["cached_tokens"] == 60);
        CHECK(rows[0]["output_tokens"] == 12);
        CHECK(rows[0]["tokens_per_second"] == 20.0);
        CHECK(rows[0]["drive_bytes"] == 4000);
        CHECK(rows[0]["conversation"] == "conversation-1");
        CHECK(log.reattach("conversation-1") == nullptr);

        // The same stages in the protocol of Claude Code, with a tool call. A second request on the model hides the drive number.
        sparkmoe::request_info agent;
        agent.source = {"agent", "claude-code", "Claude Code", false};
        agent.protocol = "messages";
        agent.model = "model-a";
        agent.stream = true;
        auto second = log.start(agent);
        auto shared = log.start(agent);
        second->admitted(true);
        second->drive_start(0);
        second->head(200, true);
        feed(*second, "event: content_block_start\ndata: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"name\":\"Read\"}}\n\n"
            "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\"}}\n\n");
        second->drive_end(7000);
        second->finish(true, false);
        rows = log.list(10)["requests"];
        CHECK(rows[1]["tool_calls"] == 1);
        CHECK(rows[1]["drive_bytes"].is_null());
        CHECK(rows[1]["state"] == "done");
        CHECK(log.live()["connected"][0]["source"]["id"] == "claude-code");

        // The client left: stopped, not an error.
        shared->admitted(true);
        shared->head(200, true);
        shared->finish(false, true);
        CHECK(log.list(1)["requests"][0]["state"] == "stopped");
        CHECK(log.list(1)["requests"][0]["error"] == "");

        // A whole answer in one piece, and an error of the engine.
        sparkmoe::request_info api;
        api.source = {"api", "", "curl", true};
        api.protocol = "responses";
        api.model = "model-b";
        auto third = log.start(api);
        third->admitted(true);
        log.observe("model-b", true, true);
        CHECK(log.live()["active"][0]["state"] == "writing");
        third->head(200, false);
        feed(*third, "{\"output\":[{\"type\":\"function_call\",\"name\":\"x\"}],\"timings\":{\"cache_n\":0,\"prompt_n\":5,\"prompt_ms\":1,\"predicted_n\":3,\"predicted_ms\":150}}");
        third->finish(true, false);
        CHECK(log.list(1)["requests"][0]["tool_calls"] == 1);
        CHECK(log.list(1)["requests"][0]["output_tokens"] == 3);
        auto failed = log.start(api);
        failed->admitted(true);
        failed->head(400, false);
        feed(*failed, "{\"error\":{\"code\":400,\"message\":\"request exceeds the available context size\",\"type\":\"exceed_context_size_error\"}}");
        failed->finish(true, false);
        CHECK(log.list(1)["requests"][0]["state"] == "error");
        CHECK(log.list(1)["requests"][0]["error"].get<std::string>().rfind("SE-", 0) == 0);
        CHECK(log.live()["today"] == 5);

        // The model of a chat reads its answer ahead. It is in the list, but it is no request of its own and no program is connected.
        sparkmoe::request_info ahead = chat;
        ahead.source = {"prepare", "", "", false};
        auto reading = log.start(ahead);
        CHECK(log.live()["active"][0]["source"]["kind"] == "prepare");
        reading->admitted(true);
        reading->head(200, false);
        reading->finish(true, false);
        live = log.live();
        CHECK(live["today"] == 5);
        for (const auto & item : live["connected"]) CHECK(item["source"]["kind"] != "prepare");

        // The app lost the connection to an answer, and connects again.
        chat.conversation = "conversation-2";
        auto lost = log.start(chat);
        lost->admitted(true);
        lost->head(200, true);
        lost->finish(false, true);
        auto again = log.reattach("conversation-2");
        CHECK(again != nullptr);
        if (again) {
            again->head(200, true);
            CHECK(log.live()["active"].size() == 1);
            feed(*again, "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n");
            again->finish(true, false);
        }
        CHECK(log.list(1)["requests"][0]["state"] == "done");
        CHECK(log.list(3)["requests"].size() == 3);
    }
    // The text of requests and answers is never written.
    CHECK(read_file(file).find("secret words") == std::string::npos);
    { std::ofstream(file, std::ios::binary | std::ios::app) << "not json\n{\"started_ms\":5,\"source\":{\"kind\":\"api\"}}\n"; }
    sparkmoe::request_log reopened(file);
    const auto rows = reopened.list(100)["requests"];
    CHECK(rows.size() == 7);
    CHECK(rows[0]["conversation"] == "conversation-2");
    CHECK(rows[0]["state"] == "done");
    CHECK(reopened.live()["today"] == 6);
    CHECK(reopened.live()["active"].empty());
    // Bad, old and repeated rows left the file.
    CHECK(read_file(file).find("not json") == std::string::npos);

    // On a fast computer an answer and the preparation after it start in the same millisecond. Both stay, and only a repeated answer goes.
    const auto together = folder / "together.jsonl";
    const json answer = {{"started_ms", rows[0]["started_ms"]}, {"conversation", "conversation-3"}, {"source", {{"kind", "chat"}}}, {"state", "stopped"}};
    json whole = answer, prepared = answer;
    whole["state"] = "done";
    prepared["source"]["kind"] = "prepare";
    { std::ofstream(together, std::ios::binary) << answer << '\n' << whole << '\n' << prepared << '\n'; }
    const auto kept = sparkmoe::request_log(together).list(10)["requests"];
    CHECK(kept.size() == 2);
    CHECK(kept[0]["source"]["kind"] == "prepare");
    CHECK(kept[1]["state"] == "done");
}

static void test_history() {
    sparkmoe::activity_history history;
    constexpr int64_t step = sparkmoe::activity_history::step_ms;
    const int64_t now = 1000 * step;
    sparkmoe::activity_history::delta sample;
    sample.ms = 1000;
    sample.tokens = 10;
    sample.write_ms = 500;
    sample.drive_bytes = 4000;
    sample.hits = 9;
    sample.lookups = 10;
    sample.wait_ms = 300;
    sample.busy_ms = 200;
    history.add("model-a", now - step, sample, history.clears());
    history.add("model-a", now - step + 1000, sample, history.clears());
    const auto value = history.to_json(now);
    CHECK(value["points"] == 60);
    const auto & series = value["models"]["model-a"];
    CHECK(series["write"].size() == 60);
    CHECK(series["write"][59] == 20.0);
    CHECK(series["write"][58].is_null());
    CHECK(series["read"][59].is_null());
    CHECK(series["drive"][59] == 4000);
    CHECK(series["hits"][59] == 18);
    // waiting is a part of the work, so it cannot be more than it
    CHECK(series["wait_ms"][59] == 400);
    CHECK(series["busy_ms"][59] == 400);
    CHECK(history.to_json(now + 61 * step)["models"].empty());
    const auto before = history.clears();
    history.clear();
    CHECK(history.to_json(now)["models"].empty());
    // a sample that began before the clear does not bring the old numbers back
    history.add("model-a", now - step, sample, before);
    CHECK(history.to_json(now)["models"].empty());
    history.add("model-a", now - step, sample, history.clears());
    CHECK(!history.to_json(now)["models"].empty());
}

int main() {
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-requests";
    std::filesystem::remove_all(folder);
    std::filesystem::create_directories(folder);
    test_sources();
    test_requests(folder);
    test_history();
    std::filesystem::remove_all(folder);
    if (failures) std::fprintf(stderr, "%d checks failed\n", failures);
    else std::puts("Request log checks passed");
    return failures ? 1 : 0;
}
