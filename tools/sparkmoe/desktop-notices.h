// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

namespace sparkmoe {

// Something that ended while the user looked at another program.
struct desktop_notice {
    std::string kind;    // model-ready, model-failed, download-done, download-failed, agent-done
    std::string subject; // the shown name of the model, the file or the agent
    std::string route;   // the screen that a click opens; empty shows the window as it is
    int64_t duration_ms = 0;
    int64_t requests = 0;
};

// Title and text, in UTF-8.
std::pair<std::string, std::string> notice_text(const desktop_notice & notice, bool hebrew);

// The bar on the taskbar button.
struct taskbar_progress {
    enum class mode { none, unknown, value };
    mode state = mode::none;
    double value = 0;
    bool operator==(const taskbar_progress & other) const { return state == other.state && value == other.value; }
};

// models: the detailed list of public_models. downloads: the list of jobs. A model that loads goes before a download, as it ends first.
taskbar_progress progress_of(const nlohmann::ordered_json & models, const nlohmann::ordered_json & downloads);

// Compares each reading with the one before it and tells what ended.
class desktop_notices {
public:
    // Requests that ended before this moment are not news.
    explicit desktop_notices(int64_t started_ms) : started(started_ms) {}

    // The user asked for this load. A model that loads for a program, or after a restart, gives no notice.
    void load_asked(const std::string & model, int64_t now_ms);
    bool waits_for_load();
    // requests: the rows of request_log::list, the newest first.
    std::vector<desktop_notice> update(const nlohmann::ordered_json & models, const nlohmann::ordered_json & downloads, const nlohmann::ordered_json & requests, int64_t now_ms);

private:
    struct asked_load {
        int64_t since = 0;
        bool seen = false; // the engine reported that it loads
    };
    void update_loads(const nlohmann::ordered_json & models, int64_t now_ms, std::vector<desktop_notice> & notices);
    void update_downloads(const nlohmann::ordered_json & downloads, std::vector<desktop_notice> & notices);
    void update_agents(const nlohmann::ordered_json & requests, int64_t now_ms, std::vector<desktop_notice> & notices);

    const int64_t started;
    std::mutex mutex; // guards loads
    std::map<std::string, asked_load> loads;
    std::map<std::string, std::string> jobs;
    bool jobs_known = false;
    std::map<std::string, uint64_t> announced; // the last request of each agent run that got its notice
};

}
