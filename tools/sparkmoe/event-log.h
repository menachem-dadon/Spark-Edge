// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

namespace sparkmoe {
enum class log_level { error, warn, info, debug, trace };

const char * log_level_name(log_level level);
std::optional<log_level> log_level_from(const std::string & name);

// The log of the manager: one JSON object per line in spark-edge-YYYYMMDD.jsonl. A caller never waits for the drive: the lines go
// to a queue in memory and a thread of its own writes them. A full day goes on in spark-edge-YYYYMMDD-2.jsonl and so on.
class event_log {
public:
    struct limits {
        uint64_t file_bytes = 20ULL * 1024 * 1024;
        uint64_t total_bytes = 200ULL * 1024 * 1024;
        int days = 7;
        size_t queue = 10000;   // more lines than this wait for the drive: the next ones are dropped and counted
    };

    event_log(std::filesystem::path folder, limits values);
    explicit event_log(std::filesystem::path folder) : event_log(std::move(folder), limits()) {}
    // Writes what still waits.
    ~event_log();

    void set_level(log_level level) { lowest = level; }
    log_level level() const { return lowest; }
    bool enabled(log_level level) const { return level <= lowest; }
    // Old files leave at once.
    void set_limits(uint64_t total_bytes, int days);

    // fields: the rest of the event, such as "rid" and "model". Never the text of a request or an answer.
    void write(log_level level, const std::string & component, const std::string & event, const std::string & message, nlohmann::ordered_json fields = nlohmann::ordered_json::object());
    // A line of text for another log file, in the same queue.
    void line(const std::filesystem::path & file, std::string text);
    // Waits until everything that was given before is in the files, at most this long.
    bool flush(int milliseconds = 2000);
    // Changes with every event.
    uint64_t revision() const { return written; }

    struct query {
        log_level level = log_level::trace;   // this level and the more serious ones
        std::string component, model, request, text;
        size_t limit = 200;
    };
    // The newest events first. "complete" is false when older events were not searched.
    nlohmann::ordered_json read(const query & filter);
    // The files, the newest first.
    std::vector<std::filesystem::path> files() const;

private:
    struct item {
        std::filesystem::path file;   // empty: the event file of the day
        std::string text;
    };
    void run();
    void write_items(const std::deque<item> & items);
    std::filesystem::path current_file(size_t more);
    void clean();

    const std::filesystem::path folder;
    std::atomic<log_level> lowest{log_level::info};
    std::atomic<uint64_t> written{0};
    mutable std::mutex mutex;
    std::condition_variable wakeup, idle;
    limits settings;
    std::deque<item> queue;
    uint64_t dropped = 0;
    bool writing = false, stopping = false, clean_asked = true;
    // only the writer thread
    std::filesystem::path open_file;
    std::string open_day;
    uint64_t open_size = 0;
    std::thread writer;
};
}
