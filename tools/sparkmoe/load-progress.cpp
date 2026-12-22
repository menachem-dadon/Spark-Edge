// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "load-progress.h"
#include "model-library.h"

#include <algorithm>
#include <fstream>

namespace sparkmoe {

// A first load has no earlier times. These are the times of a small model that is read from the drive.
static constexpr std::array<double, 3> first_load = {4000, 5000, 700};

// The part of an estimated time that has passed. It slows down near the end and never reaches 1.
static double estimate(double elapsed, double expected) {
    expected = std::max(expected, 1.0);
    if (elapsed <= 0) return 0;
    if (elapsed <= expected) return 0.9 * elapsed / expected;
    return 1.0 - 0.1 * expected / elapsed;
}

load_progress::load_progress(std::filesystem::path path) : file(std::move(path)) {
    if (file.empty()) return;
    std::ifstream input(file, std::ios::binary);
    const auto saved = library_json::parse(input, nullptr, false);
    if (!saved.is_object() || !saved.contains("models") || !saved["models"].is_object()) return;
    for (const auto & [model, times] : saved["models"].items()) {
        if (!times.is_array() || times.size() != 3) continue;
        durations value;
        bool valid = true;
        for (size_t i = 0; i < 3; ++i) {
            valid = valid && times[i].is_number() && times[i].get<double>() >= 0;
            if (valid) value[i] = times[i].get<double>();
        }
        if (valid) history[model] = value;
    }
}

double load_progress::loading(const std::string & model, double weights, int64_t now) {
    std::lock_guard<std::mutex> lock(mutex);
    const auto added = loads.try_emplace(model);
    load & current = added.first->second;
    if (added.second) {
        current.started = now;
        current.from_start = weights <= 0;
    }
    // The engine reports 0 for a while before it reads the first weights. That time is a part of the preparation.
    if (weights > 0 && !current.weights_from) current.weights_from = now;
    if (weights >= 1 && !current.weights_to) current.weights_to = now;

    const auto known = history.find(model);
    durations expected = known != history.end() ? known->second : first_load;
    // A preparation shorter than expected takes only its true part, so the bar does not jump when the weights start.
    if (current.weights_from) expected[0] = std::min(expected[0], static_cast<double>(current.weights_from - current.started));
    const double total = std::max(expected[0] + expected[1] + expected[2], 1.0);
    double done;
    if (!current.weights_from) done = expected[0] * estimate(static_cast<double>(now - current.started), expected[0]);
    else if (!current.weights_to) done = expected[0] + expected[1] * weights;
    else done = expected[0] + expected[1] + expected[2] * estimate(static_cast<double>(now - current.weights_to), expected[2]);
    current.shown = std::clamp(done / total, current.shown, 0.99);
    return current.shown;
}

void load_progress::loaded(const std::string & model, int64_t now) {
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = loads.find(model);
    if (found == loads.end()) return;
    const load current = found->second;
    loads.erase(found);
    // A load that was seen only from its middle has no true times.
    if (!current.from_start) return;
    const int64_t from = current.weights_from ? current.weights_from : now;
    const int64_t to = current.weights_to ? current.weights_to : now;
    durations times = {static_cast<double>(from - current.started), static_cast<double>(to - from), static_cast<double>(now - to)};
    const auto known = history.find(model);
    if (known != history.end()) for (size_t i = 0; i < 3; ++i) times[i] = (times[i] + known->second[i]) / 2;
    history[model] = times;
    if (file.empty()) return;
    library_json models = library_json::object();
    for (const auto & [id, value] : history) models[id] = {static_cast<int64_t>(value[0]), static_cast<int64_t>(value[1]), static_cast<int64_t>(value[2])};
    // Without the file the next load only starts from the usual times.
    try { atomic_write(file, library_json{{"version", 1}, {"models", models}}.dump(1) + '\n', false); } catch (const std::exception &) {}
}

void load_progress::ended(const std::string & model) {
    std::lock_guard<std::mutex> lock(mutex);
    loads.erase(model);
}

bool load_progress::active() {
    std::lock_guard<std::mutex> lock(mutex);
    return !loads.empty();
}

}
