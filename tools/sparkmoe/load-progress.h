// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <array>
#include <cstdint>
#include <filesystem>
#include <map>
#include <mutex>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace sparkmoe {

// How much of a model load is done. A load has three parts: the preparation before the weights, the weights, and the warm-up after them.
// The engine reports only the weights, so the time of the other parts is estimated from the earlier loads of the model.
class load_progress {
public:
    // The times of the earlier loads are kept in the file. An empty path keeps them in memory only.
    explicit load_progress(std::filesystem::path file);

    // A model that loads now. weights is the part of the weights that is read, or below 0 when the engine did not report it yet.
    // The answer grows with each call and stays below 1.
    double loading(const std::string & model, double weights, int64_t now_ms);
    // The times of a load that runs now, in whole seconds. Below 0: not known.
    struct seconds {
        int elapsed = -1;
        int left = -1; // only for a model that was loaded before on this computer
    };
    seconds times(const std::string & model, int64_t now_ms);
    // The model is ready. The times of this load are kept for the next one.
    void loaded(const std::string & model, int64_t now_ms);
    // The load stopped or failed.
    void ended(const std::string & model);
    bool active();

private:
    using durations = std::array<double, 3>; // milliseconds of the preparation, the weights and the warm-up
    struct load {
        int64_t started = 0;
        int64_t weights_from = 0;
        int64_t weights_to = 0;
        double weights_first = 0; // the part that was already read at weights_from
        double weights = 0;
        double left = -1; // milliseconds, the last answer of times()
        double shown = 0;
        bool from_start = true; // seen before the engine read the first weights
    };
    std::filesystem::path file;
    std::mutex mutex;
    std::map<std::string, load> loads;
    std::map<std::string, durations> history;
};

// Why a load failed, as {code, detail, text}, from the lines that the model process wrote, each as "time level text".
// code: architecture (the engine does not know the model type, detail = the type), memory, file, setting or other.
nlohmann::ordered_json load_failure(const std::vector<std::string> & lines);

}
