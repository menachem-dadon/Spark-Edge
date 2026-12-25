// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "../event-log.h"
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>

using namespace sparkmoe;
using json = nlohmann::ordered_json;

static void check(bool condition, const char * message) {
    if (!condition) { std::cerr << "FAILED: " << message << '\n'; std::exit(1); }
}

static void write_file(const std::filesystem::path & path, const std::string & content) {
    std::ofstream output(path, std::ios::binary);
    output << content;
}

static std::string read_file(const std::filesystem::path & path) {
    std::ifstream input(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(input), {}};
}

static void test_events_and_filters(const std::filesystem::path & folder) {
    event_log log(folder);
    log.write(log_level::info, "gateway", "request.completed", "Request done", {{"rid", "req_1"}, {"model", "alpha"}, {"status", 200}, {"error", nullptr}});
    log.write(log_level::warn, "model", "model.failed", "The model did not load", {{"model", "beta"}});
    log.write(log_level::debug, "http", "http.request", "never written");
    log.write(log_level::error, "engine", "engine.crashed", "The server crashed \xff");   // not valid UTF-8
    auto all = log.read({});
    check(all["events"].size() == 3 && all["complete"] == true, "the events of the level are written");
    check(all["events"][0]["evt"] == "engine.crashed", "the newest event is first");
    check(!all["events"][2].contains("error"), "a field without a value is left out");
    check(all["events"][2]["ts"].get<std::string>().size() == 24, "the time has milliseconds");
    event_log::query filter;
    filter.level = log_level::warn;
    check(log.read(filter)["events"].size() == 2, "the filter by level keeps the more serious ones");
    filter = {};
    filter.request = "req_1";
    check(log.read(filter)["events"].size() == 1, "the filter by request");
    filter.request = "req_";
    check(log.read(filter)["events"].empty(), "a part of a request id does not match");
    filter = {};
    filter.model = "beta";
    filter.text = "DID NOT";
    check(log.read(filter)["events"].size() == 1, "the filter by model and by text");
    filter = {};
    filter.limit = 1;
    const auto one = log.read(filter);
    check(one["events"].size() == 1 && one["complete"] == false, "the limit says that there is more");
    const auto before = log.revision();
    log.set_level(log_level::debug);
    log.write(log_level::debug, "http", "http.request", "written now");
    check(log.revision() == before + 1 && log.read({})["events"].size() == 4, "the level changes while the log is open");
}

static void test_text_lines(const std::filesystem::path & folder) {
    const auto file = folder / "session-1.log";
    write_file(file, "first\n");
    {
        event_log log(folder);
        for (int i = 0; i < 100; ++i) log.line(file, "line " + std::to_string(i));
    }
    const auto content = read_file(file);
    check(content.rfind("first\nline 0\n", 0) == 0 && content.find("line 99\n") != std::string::npos, "the lines are in their file, in order, also at the end of the log");
}

static void test_files(const std::filesystem::path & folder) {
    write_file(folder / "spark-edge-20200101.jsonl", std::string(100, 'x') + "\n");
    std::filesystem::last_write_time(folder / "spark-edge-20200101.jsonl", std::filesystem::file_time_type::clock::now() - std::chrono::hours(24 * 30));
    write_file(folder / "spark-edge-20200102.jsonl", "{\"lvl\":\"info\",\"cmp\":\"x\",\"evt\":\"new enough\"}\n");
    write_file(folder / "spark-edge-notes.jsonl", "of the user\n");
    event_log::limits limits;
    limits.file_bytes = 2000;
    limits.total_bytes = 6500;
    {
        event_log log(folder, limits);
        for (int i = 0; i < 100; ++i) {
            log.write(log_level::info, "test", "number", std::string(100, 'a'), {{"i", i}});
            log.flush();
        }
        event_log::query filter;
        filter.component = "test";
        const auto rows = log.read(filter)["events"];
        check(!rows.empty() && rows[0]["i"] == 99, "the newest events are there");
        for (size_t i = 1; i < rows.size(); ++i) check(rows[i]["i"].get<int>() == 99 - static_cast<int>(i), "the events go on over the files without a gap");
        check(log.files().size() >= 3, "a full file starts another one");
        uint64_t total = 0;
        for (const auto & file : log.files()) {
            const auto size = std::filesystem::file_size(file);
            check(size <= 2000, "a file does not grow over its limit");
            total += size;
        }
        check(total <= 6500, "all the files stay under the limit");
    }
    check(!std::filesystem::exists(folder / "spark-edge-20200101.jsonl"), "an old file is deleted");
    check(std::filesystem::exists(folder / "spark-edge-notes.jsonl"), "another file is not touched");
    {
        event_log log(folder, limits);
        log.write(log_level::info, "test", "number", "", {{"i", 100}});
        check(log.read({})["events"][0]["i"] == 100, "a new start goes on in the newest file");
    }
}

static void test_a_full_queue(const std::filesystem::path & folder) {
    event_log::limits limits;
    limits.queue = 5;
    {
        event_log log(folder, limits);
        for (int i = 0; i < 20000; ++i) log.write(log_level::info, "test", "number", "", {{"i", i}});
    }
    event_log log(folder);
    event_log::query filter;
    filter.component = "log";
    check(!log.read(filter)["events"].empty(), "dropped lines are counted");
}

static int run() {
    const auto root = std::filesystem::temp_directory_path() / ("spark-edge-event-log-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    int number = 0;
    for (const auto test : {test_events_and_filters, test_text_lines, test_files, test_a_full_queue}) {
        const auto folder = root / std::to_string(++number);
        std::filesystem::create_directories(folder);
        test(folder);
    }
    std::error_code ignored;
    std::filesystem::remove_all(root, ignored);
    std::cout << "event log: OK\n";
    return 0;
}

int main() {
    try { return run(); }
    catch (const std::exception & error) { std::cerr << "FAILED: " << error.what() << '\n'; return 1; }
}
