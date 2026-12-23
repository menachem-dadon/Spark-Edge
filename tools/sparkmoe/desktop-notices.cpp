// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "desktop-notices.h"
#include <algorithm>
#include <cstdio>
#include <iterator>

using json = nlohmann::ordered_json;

namespace sparkmoe {
namespace {
// A shorter load ends while the user still looks at the window.
constexpr int64_t long_load_ms = 5000;
constexpr int64_t forget_load_ms = 10000;
// An agent that asks nothing for this long after a final answer waits for the user.
constexpr int64_t agent_quiet_ms = 5000;
constexpr int64_t agent_work_ms = 30000;
// A tool of an agent, such as a build, can take this long between two requests of one run.
constexpr int64_t agent_tool_ms = 30 * 60 * 1000;

std::string text(const json & row, const char * key) {
    const auto found = row.find(key);
    return found != row.end() && found->is_string() ? found->get<std::string>() : std::string();
}

int64_t number(const json & row, const char * key) {
    const auto found = row.find(key);
    return found != row.end() && found->is_number() ? found->get<int64_t>() : 0;
}

const json & object(const json & row, const char * key) {
    static const json none = json::object();
    const auto found = row.find(key);
    return found != row.end() && found->is_object() ? *found : none;
}

int64_t end_of(const json & row) { return number(row, "started_ms") + number(row, "duration_ms"); }

std::string length_text(int64_t ms, bool hebrew) {
    const int64_t seconds = (ms + 500) / 1000;
    char clock[32];
    std::snprintf(clock, sizeof(clock), "%d:%02d", static_cast<int>(seconds / 60), static_cast<int>(seconds % 60));
    if (seconds >= 60) return hebrew ? std::string(clock) + " דקות" : std::string(clock) + " minutes";
    return std::to_string(seconds) + (hebrew ? " שניות" : " seconds");
}
}

// Each Hebrew text starts with a Hebrew word: Windows takes the direction of the line from its first letter, and the names are English.
std::pair<std::string, std::string> notice_text(const desktop_notice & notice, bool hebrew) {
    const auto & name = notice.subject;
    if (notice.kind == "model-ready") {
        if (hebrew) return {"המודל מוכן", "נטען תוך " + length_text(notice.duration_ms, true) + ": " + name};
        return {"The model is ready", name + " loaded in " + length_text(notice.duration_ms, false)};
    }
    if (notice.kind == "model-failed") {
        if (hebrew) return {"המודל לא נטען", "הטעינה נכשלה: " + name + ". הסיבה מופיעה במסך המודלים."};
        return {"The model did not load", name + " failed to load. The Models screen shows why."};
    }
    if (notice.kind == "download-done") {
        if (hebrew) return {"ההורדה הסתיימה", "מוכן לטעינה: " + name};
        return {"The download is complete", name + " is ready to load."};
    }
    if (notice.kind == "download-failed") {
        if (hebrew) return {"ההורדה נעצרה", "לא הושלמה: " + name + ". הסיבה מופיעה במסך ההורדות."};
        return {"The download stopped", name + " did not finish. The Downloads screen shows why."};
    }
    const auto work = std::to_string(notice.requests);
    if (hebrew) return {"הסוכן סיים", "סיים לעבוד: " + name + " (" + (notice.requests == 1 ? "בקשה אחת" : work + " בקשות") + ", " + length_text(notice.duration_ms, true) + ")"};
    return {"The agent finished", name + " finished its work (" + work + (notice.requests == 1 ? " request, " : " requests, ") + length_text(notice.duration_ms, false) + ")"};
}

taskbar_progress progress_of(const json & models, const json & downloads) {
    for (const auto & model : models) {
        const auto & status = object(model, "status");
        if (text(status, "value") != "loading") continue;
        const auto load = status.find("load");
        if (load == status.end() || !load->is_number()) return {taskbar_progress::mode::unknown, 0};
        return {taskbar_progress::mode::value, std::clamp(load->get<double>(), 0.0, 1.0)};
    }
    double done = 0, total = 0;
    bool active = false;
    for (const auto & job : downloads) {
        const auto status = text(job, "status");
        if (status != "downloading" && status != "verifying" && status != "queued") continue;
        active = active || status != "queued";
        // The check of a file reads it once more, and its size is known.
        done += static_cast<double>(number(job, status == "verifying" ? "total_bytes" : "downloaded_bytes"));
        total += static_cast<double>(number(job, "total_bytes"));
    }
    if (!active) return {};
    if (total <= 0) return {taskbar_progress::mode::unknown, 0};
    return {taskbar_progress::mode::value, std::clamp(done / total, 0.0, 1.0)};
}

void desktop_notices::load_asked(const std::string & model, int64_t now_ms) {
    std::lock_guard<std::mutex> lock(mutex);
    loads[model] = {now_ms, false};
}

bool desktop_notices::waits_for_load() {
    std::lock_guard<std::mutex> lock(mutex);
    return !loads.empty();
}

std::vector<desktop_notice> desktop_notices::update(const json & models, const json & downloads, const json & requests, int64_t now_ms) {
    std::vector<desktop_notice> notices;
    update_loads(models, now_ms, notices);
    update_downloads(downloads, notices);
    update_agents(requests, now_ms, notices);
    return notices;
}

void desktop_notices::update_loads(const json & models, int64_t now_ms, std::vector<desktop_notice> & notices) {
    std::lock_guard<std::mutex> lock(mutex);
    for (auto item = loads.begin(); item != loads.end();) {
        const auto model = std::find_if(models.begin(), models.end(), [&](const json & row) { return text(row, "id") == item->first; });
        const auto & status = model == models.end() ? object(json::object(), "") : object(*model, "status");
        const auto value = text(status, "value");
        const int64_t length = now_ms - item->second.since;
        bool ended = false;
        if (value == "loading") item->second.seen = true;
        else if (value == "loaded" || value == "sleeping") {
            ended = true;
            if (length >= long_load_ms) notices.push_back({"model-ready", text(*model, "name"), "", length, 0});
        }
        // Right after the request the engine can still report the end of an earlier load.
        else if (item->second.seen || length >= forget_load_ms) {
            ended = true;
            if (status.value("failed", false)) notices.push_back({"model-failed", text(*model, "name"), "/#/models/" + item->first, length, 0});
        }
        item = ended ? loads.erase(item) : std::next(item);
    }
}

void desktop_notices::update_downloads(const json & downloads, std::vector<desktop_notice> & notices) {
    std::map<std::string, std::string> next;
    for (const auto & job : downloads) {
        const auto id = text(job, "id"), status = text(job, "status");
        next[id] = status;
        const auto before = jobs.find(id);
        if (!jobs_known || (before != jobs.end() && before->second == status)) continue;
        if (status == "completed" && before != jobs.end()) notices.push_back({"download-done", text(job, "filename"), "/#/models", 0, 0});
        if (status == "failed") notices.push_back({"download-failed", text(job, "filename"), "/#/discover/downloads", 0, 0});
    }
    jobs = std::move(next);
    jobs_known = true;
}

void desktop_notices::update_agents(const json & requests, int64_t now_ms, std::vector<desktop_notice> & notices) {
    std::map<std::string, std::vector<const json *>> agents;
    for (const auto & row : requests) {
        const auto & source = object(row, "source");
        if (text(source, "kind") == "agent") agents[text(source, "id") + '\n' + text(source, "name")].push_back(&row);
    }
    for (const auto & [key, rows] : agents) {
        const auto finished = [](const json & row) { const auto state = text(row, "state"); return state == "done" || state == "stopped" || state == "error"; };
        if (!std::all_of(rows.begin(), rows.end(), [&](const json * row) { return finished(*row); })) continue;
        const json & last = **std::max_element(rows.begin(), rows.end(), [](const json * a, const json * b) { return end_of(*a) < end_of(*b); });
        const int64_t end = end_of(last);
        if (end < started || now_ms - end < agent_quiet_ms || text(last, "state") != "done" || number(last, "tool_calls") > 0) continue;
        const auto id = static_cast<uint64_t>(number(last, "id"));
        const auto told = announced.find(key);
        if (told != announced.end() && told->second == id) continue;
        // One run goes back until the user had the turn: a final answer and then a pause.
        int64_t from = number(last, "started_ms"), count = 0, largest = 0;
        bool waits_for_tool = false, tool_seen = false;
        for (const json * row : rows) {
            const int64_t pause = from - end_of(*row);
            if (row != &last && (pause >= agent_tool_ms || (pause >= agent_quiet_ms && number(*row, "tool_calls") == 0))) break;
            ++count;
            from = std::min(from, number(*row, "started_ms"));
            if (number(*row, "tool_calls") > 0 && !tool_seen) {
                tool_seen = true;
                // The request with the result of a tool holds the conversation before it, so it is not smaller. Smaller ones are side requests, such as a title.
                waits_for_tool = largest < number(*row, "input_tokens");
            }
            largest = std::max(largest, number(*row, "input_tokens"));
        }
        if (waits_for_tool || end - from < agent_work_ms) continue;
        announced[key] = id;
        const auto & source = object(last, "source");
        notices.push_back({"agent-done", text(source, "name"), "/#/activity/requests", end - from, count});
    }
}

}
