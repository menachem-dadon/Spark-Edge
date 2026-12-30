// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <nlohmann/json.hpp>

#include <atomic>
#include <cstdint>
#include <filesystem>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <utility>

namespace sparkmoe {

// Memory a model needs besides its weights, measured by llama-fit-params without loading the model.
struct memory_measurement {
    uint64_t kv_bytes_per_token = 0; // grows with the context
    uint64_t state_bytes = 0;        // fixed per sequence (recurrent or sliding-window state); one context checkpoint holds about this much
    uint64_t compute_bytes = 0;      // compute buffers at the larger measured context
};

// The settings that change a measurement.
struct memory_measurement_request {
    std::filesystem::path tool; // llama-fit-params
    std::filesystem::path model;
    std::string cache_type_k = "f16";
    std::string cache_type_v = "f16";
    int batch_size = 1024;
    int ubatch_size = 512;
};

constexpr uint32_t measured_context_small = 16384;
constexpr uint32_t measured_context_large = 65536;

// Sums the context and compute columns, in MiB, of `llama-fit-params --fit-print on` output. Nullopt when no row parses.
std::optional<std::pair<uint64_t, uint64_t>> parse_fit_print(const std::string & output);

// Splits the context memory measured at measured_context_small and measured_context_large into its per-token and fixed parts.
memory_measurement fit_measurement(uint64_t context_small_mib, uint64_t context_large_mib, uint64_t compute_mib);

// Measurements cached per model file, tool build and settings, saved to a JSON file.
class memory_measurements {
public:
    explicit memory_measurements(std::filesystem::path cache_file);
    // A cached result. Never runs the tool.
    std::optional<memory_measurement> find(const memory_measurement_request & request) const;
    // True when the tool would not run: a result or a failure is cached, or the files are missing.
    bool known(const memory_measurement_request & request) const;
    // Runs the tool twice (about two seconds) unless known(). Call without holding other locks. True when a new result was cached.
    bool measure(const memory_measurement_request & request);
    // Grows with every new result, so a caller knows when to ask again.
    uint64_t revision() const { return changes; }

private:
    void save_locked() const;
    std::filesystem::path cache_file;
    mutable std::mutex mutex;
    nlohmann::ordered_json entries = nlohmann::ordered_json::object(); // key: result, or {"failed": true}
    std::set<std::string> running;
    std::atomic<uint64_t> changes{0};
};

} // namespace sparkmoe
