// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "supervisor.h"
#include <algorithm>

namespace sparkmoe {
using json = nlohmann::ordered_json;

std::optional<int64_t> crash_guard::crashed(const std::string & name, int exit_code, int64_t now_ms) {
    auto & item = records_[name];
    if (!item.safe) {
        const auto old = std::remove_if(item.times.begin(), item.times.end(), [&](int64_t time) { return now_ms - time >= window_ms; });
        item.times.erase(old, item.times.end());
    }
    item.times.push_back(now_ms);
    item.exit_code = exit_code;
    item.safe = item.safe || static_cast<int>(item.times.size()) >= limit;
    if (item.safe) return std::nullopt;
    // 1 second, 2, 4 and so on
    const auto step = std::min<size_t>(item.times.size() - 1, 16);
    return std::min<int64_t>(longest_wait_ms, int64_t(1000) << step);
}

bool crash_guard::safe_mode(const std::string & name) const {
    const auto found = records_.find(name);
    return found != records_.end() && found->second.safe;
}

void crash_guard::forgive(const std::string & name) { records_.erase(name); }

int crash_guard::count(const std::string & name, int64_t now_ms) const {
    const auto found = records_.find(name);
    if (found == records_.end()) return 0;
    const auto & item = found->second;
    return static_cast<int>(std::count_if(item.times.begin(), item.times.end(), [&](int64_t time) { return item.safe || now_ms - time < window_ms; }));
}

bool health_watch::checked(bool answered, bool busy, int64_t now_ms) {
    // After a pause of the whole computer, such as sleep, the checks from before it say nothing.
    const bool paused = last_ms_ > 0 && now_ms - last_ms_ > 4 * pause_ms;
    last_ms_ = now_ms;
    if (answered || busy || paused) {
        failures_ = 0;
        return false;
    }
    if (++failures_ < limit) return false;
    failures_ = 0;
    return true;
}

void known_good::load(const json & saved) {
    if (!saved.is_object()) return;
    for (const auto & [model, settings] : saved.items()) if (settings.is_object()) saved_[model] = settings;
}

void known_good::loaded(const std::string & model, const json & settings, int64_t now_ms) {
    if (!trials_.count(model)) trials_[model] = {settings, now_ms, false};
}

void known_good::answered(const std::string & model) {
    const auto found = trials_.find(model);
    if (found != trials_.end()) found->second.answered = true;
}

void known_good::ended(const std::string & model) { trials_.erase(model); }

bool known_good::settle(int64_t now_ms) {
    bool changed = false;
    for (const auto & [model, item] : trials_) {
        if (!item.answered || now_ms - item.since_ms < hold_ms_ || settings(model) == item.settings) continue;
        saved_[model] = item.settings;
        changed = true;
    }
    return changed;
}

json known_good::settings(const std::string & model) const {
    const auto found = saved_.find(model);
    return found == saved_.end() ? json(nullptr) : *found;
}
}
