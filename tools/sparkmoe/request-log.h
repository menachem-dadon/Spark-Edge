// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

namespace sparkmoe {
// Who sent a request.
struct request_source {
    std::string kind = "api"; // chat, helper (titles and other background work of the app), prepare (the chat model reads its own answer ahead), agent, api
    std::string id;           // the connector, such as "claude-code"
    std::string name;         // the shown name, such as "Claude Code" or "curl"; empty for the app itself or when unknown
    bool network = false;     // it came from another computer
};

// The app asked for it by itself, and no answer waits for it.
inline bool in_background(const std::string & kind) { return kind == "helper" || kind == "prepare"; }

// Works out the source from the request headers. The text in a User-Agent comes from the other program, so only known characters of it are kept.
request_source source_from_headers(const std::string & user_agent, const std::string & originator, bool background);

struct request_info {
    request_source source;
    std::string protocol;     // chat, completion, responses, messages
    std::string model;
    std::string conversation; // the conversation of the app, when there is one
    bool stream = false;
    std::string request_id;   // X-Request-Id, also in the log
};

// Metadata of the generation requests: who, when, how long and how many tokens. Never the text of a request or an answer.
// Finished requests are kept in a file, so the list is there after a restart.
class request_log {
    struct entry;
public:
    // One request. The calls come from its transfer thread, in order.
    class tracker {
    public:
        tracker(request_log & log, std::shared_ptr<entry> row) : log(log), row(std::move(row)) {}
        // The request left the queue of the manager. loaded: the model was already in memory.
        void admitted(bool loaded);
        // Counter of bytes the engine read from the drive, before and after the request.
        void drive_start(uint64_t bytes);
        void drive_end(uint64_t bytes);
        void head(int status, bool events);
        void data(const char * bytes, size_t size);
        void refused(const std::string & code);
        // completed: the engine sent the whole answer. cancelled: the client closed the connection first.
        void finish(bool completed, bool cancelled);
        // One line for the session log.
        std::string summary() const;
        // The row of the request, as the request list shows it.
        nlohmann::ordered_json result() const;
    private:
        request_log & log;
        std::shared_ptr<entry> row;
        std::string buffer;
        int status = 0;
        bool events = false;
    };

    explicit request_log(std::filesystem::path file);
    ~request_log();
    std::unique_ptr<tracker> start(request_info info);
    // The app connects again to an answer that the engine kept writing. Null when there is none.
    std::unique_ptr<tracker> reattach(const std::string & conversation);
    // What the engine says about a model, for requests whose answer does not show it.
    void observe(const std::string & model, bool loaded, bool writing);
    // The live topic: a revision that changes when the list changes, the count of today, the running requests and who is connected.
    nlohmann::ordered_json live() const;
    // The newest requests first.
    nlohmann::ordered_json list(size_t limit) const;

private:
    void parse(entry & row, const std::string & text, bool event);
    void store(entry & row);
    mutable std::mutex mutex;
    std::filesystem::path file;
    std::deque<std::shared_ptr<entry>> entries;
    uint64_t revision = 1;
    uint64_t next_id = 1;
};

// Five minutes of engine numbers per model, in steps of five seconds, for the charts.
class activity_history {
public:
    static constexpr int64_t step_ms = 5000;
    static constexpr int64_t points = 60;
    // What happened since the last sample.
    struct delta {
        double ms = 0;
        double tokens = 0, write_ms = 0;
        double prompt_tokens = 0, prompt_ms = 0;
        double drive_bytes = 0;
        double hits = 0, lookups = 0;
        double wait_ms = 0, busy_ms = 0; // waiting for experts from the drive, out of the time the model worked
    };
    // How many times it was cleared. A sample that began before the last time has old numbers in it, so it is not added.
    uint64_t clears() const;
    void add(const std::string & model, int64_t now_ms, const delta & value, uint64_t clears_at_start);
    void clear();
    nlohmann::ordered_json to_json(int64_t now_ms) const;

private:
    mutable std::mutex mutex;
    std::map<std::string, std::map<int64_t, delta>> models;
    uint64_t clear_count = 0;
};
}
