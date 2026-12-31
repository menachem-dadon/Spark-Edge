// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "load-progress.h"
#include "model-library.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <fstream>
#include <initializer_list>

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
    if (weights > 0 && !current.weights_from) {
        current.weights_from = now;
        current.weights_first = weights;
    }
    current.weights = std::max(current.weights, std::min(weights, 1.0));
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

load_progress::seconds load_progress::times(const std::string & model, int64_t now) {
    std::lock_guard<std::mutex> lock(mutex);
    seconds result;
    const auto found = loads.find(model);
    if (found == loads.end()) return result;
    load & current = found->second;
    if (current.from_start) result.elapsed = static_cast<int>((now - current.started) / 1000);
    const auto known = history.find(model);
    if (known == history.end()) return result;
    const durations & before = known->second;
    double left;
    if (!current.weights_from) {
        left = std::max(before[0] - static_cast<double>(now - current.started), 0.0) + before[1] + before[2];
    } else if (!current.weights_to) {
        // The pace of this load says more than the earlier ones, as soon as there is enough of it.
        const double read = current.weights - current.weights_first;
        const double whole = read >= 0.1 ? static_cast<double>(now - current.weights_from) / read : before[1];
        left = whole * (1 - current.weights) + before[2];
    } else {
        left = std::max(before[2] - static_cast<double>(now - current.weights_to), 0.0);
    }
    // A small correction does not make the time go up again.
    if (current.left >= 0 && left > current.left && left < current.left + 5000) left = current.left;
    current.left = left;
    result.left = static_cast<int>(std::ceil(left / 1000));
    return result;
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

// "0.00.168.377 E llama_model_load: error ..." -> the level letter and the text after it
static std::pair<char, std::string> split_level(const std::string & entry) {
    const auto space = entry.find(' ');
    if (space == std::string::npos || space + 3 > entry.size() || entry[space + 2] != ' ') return {' ', entry};
    return {entry[space + 1], entry.substr(space + 3)};
}

// The line of a failed check that ended the engine, without the folder: "folder/llama-graph.cpp:234: GGML_ASSERT(...) failed". Empty for another line.
static std::string stop_text(const std::string & entry) {
    for (const std::string ending : {".cpp:", ".c:", ".h:", ".cu:"}) {
        const auto at = entry.find(ending);
        if (at == std::string::npos) continue;
        const auto digits = at + ending.size(), after = entry.find_first_not_of("0123456789", digits);
        if (after == digits || after == std::string::npos || entry.compare(after, 2, ": ") != 0) continue;
        const auto folder = entry.find_last_of("\\/", at);
        return entry.substr(folder == std::string::npos ? 0 : folder + 1);
    }
    return {};
}

nlohmann::ordered_json load_failure(const std::vector<std::string> & lines) {
    nlohmann::ordered_json result = {{"code", "other"}, {"detail", ""}, {"text", ""}};
    const auto contains = [](const std::string & text, std::initializer_list<const char *> words) {
        std::string lower = text;
        std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return std::any_of(words.begin(), words.end(), [&](const char * word) { return lower.find(word) != std::string::npos; });
    };
    std::string first_error, stop;
    for (const auto & entry : lines) {
        const auto [level, text] = split_level(entry);
        if (std::string("DIWE").find(level) == std::string::npos) {
            if (const auto found = stop_text(entry); !found.empty()) stop = found;
        }
        // The engine tries a context while it fits the memory, and says that this error is normal.
        if (level != 'E' || contains(text, {"this warning is normal"})) continue;
        if (first_error.empty()) first_error = text;
        std::string code;
        if (contains(text, {"unknown model architecture"})) {
            code = "architecture";
            const auto open = text.find('\''), close = open == std::string::npos ? open : text.find('\'', open + 1);
            if (close != std::string::npos) result["detail"] = text.substr(open + 1, close - open - 1);
        } else if (contains(text, {"out of memory", "failed to allocate", "unable to allocate", "not enough memory", "bad_alloc", "outofdevicememory", "cudamalloc failed"})) {
            code = "memory";
        } else if (contains(text, {"failed to open", "no such file", "cannot open", "file not found", "failed to read"})) {
            code = "file";
        } else if (contains(text, {"invalid argument", "unknown argument", "error while handling argument", "invalid value", "not supported by this model", "is not supported",
                "requested but model", "does not support", "doesn't contain"})) {
            code = "setting";
            // the setting by name when the line names one
            const auto open = text.find('\''), close = open == std::string::npos ? open : text.find('\'', open + 1);
            if (contains(text, {"mtp"})) result["detail"] = "MTP";
            else if (close != std::string::npos) result["detail"] = text.substr(open + 1, close - open - 1);
        }
        if (!code.empty()) {
            result["code"] = code;
            result["text"] = text;
            return result;
        }
    }
    result["text"] = !stop.empty() ? stop : !first_error.empty() ? first_error : lines.empty() ? std::string() : split_level(lines.back()).second;
    return result;
}

}
