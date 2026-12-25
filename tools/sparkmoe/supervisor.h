// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace sparkmoe {

// Counts the crashes of the model server and of each model process, and decides what comes after one.
// It has no clock and no process of its own, so a test can check every case. The caller guards it with its own lock.
class crash_guard {
public:
    // This many crashes in this much time end the automatic starts: safe mode.
    static constexpr int limit = 3;
    static constexpr int64_t window_ms = 10 * 60 * 1000;
    static constexpr int64_t longest_wait_ms = 60 * 1000;
    // The model server itself. Every other name is the ID of a model.
    static constexpr const char * server = "";

    struct record {
        std::vector<int64_t> times; // the crashes inside the window, the oldest first
        int exit_code = 0;
        bool safe = false;
    };

    // Returns how many milliseconds to wait before the automatic start, or nothing in safe mode.
    std::optional<int64_t> crashed(const std::string & name, int exit_code, int64_t now_ms);
    bool safe_mode(const std::string & name) const;
    // The user started it, so the count begins again.
    void forgive(const std::string & name);
    // The crashes that are still inside the window, or all of them in safe mode.
    int count(const std::string & name, int64_t now_ms) const;
    const std::map<std::string, record> & records() const { return records_; }

private:
    std::map<std::string, record> records_;
};

// Tells a model server that runs but does not answer from one that is busy.
class health_watch {
public:
    static constexpr int limit = 3;
    static constexpr int64_t pause_ms = 5000;

    // True when it is time for the next check.
    bool due(int64_t now_ms) const { return now_ms - last_ms_ >= pause_ms || now_ms < last_ms_; }
    // busy: a request or a model works now, so an answer may take long. Returns true when the server hangs.
    bool checked(bool answered, bool busy, int64_t now_ms);
    void reset() { failures_ = 0; }

private:
    int64_t last_ms_ = 0;
    int failures_ = 0;
};

// The last settings of each model that worked: it stayed loaded for a while and answered a request.
class known_good {
public:
    explicit known_good(int64_t hold_ms = 60 * 1000) : hold_ms_(hold_ms) {}
    void load(const nlohmann::ordered_json & saved);
    nlohmann::ordered_json to_json() const { return saved_; }

    void loaded(const std::string & model, const nlohmann::ordered_json & settings, int64_t now_ms);
    void answered(const std::string & model);
    void ended(const std::string & model);
    // Moves the settings that held long enough to the saved ones. Returns true when something changed.
    bool settle(int64_t now_ms);
    // Null when there are none.
    nlohmann::ordered_json settings(const std::string & model) const;

private:
    struct trial {
        nlohmann::ordered_json settings;
        int64_t since_ms = 0;
        bool answered = false;
    };
    const int64_t hold_ms_;
    std::map<std::string, trial> trials_;
    nlohmann::ordered_json saved_ = nlohmann::ordered_json::object();
};
}
