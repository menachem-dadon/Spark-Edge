// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Parsing of llama-fit-params output and the split of context memory into per-token and fixed parts.
#include "memory-measure.h"
#include <cstdio>
#include <filesystem>
#include <fstream>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

int main() {
    using sparkmoe::measured_context_large;
    using sparkmoe::measured_context_small;
    constexpr uint64_t mib = 1024 * 1024;

    const auto host = sparkmoe::parse_fit_print("Host 1834 664 301 \n");
    CHECK(host && host->first == 664 && host->second == 301);
    const auto devices = sparkmoe::parse_fit_print("Vulkan0 Radeon 780M 120 40 80 \nHost 1834 600 300 \n");
    CHECK(devices && devices->first == 640 && devices->second == 380);
    CHECK(!sparkmoe::parse_fit_print(""));
    CHECK(!sparkmoe::parse_fit_print("error: failed to load model\n"));

    // a hybrid model: 20 KiB per token plus 64 MiB of recurrent state
    const uint64_t per_token = 20 * 1024, state = 64 * mib;
    const auto small = (per_token * measured_context_small + state) / mib;
    const auto large = (per_token * measured_context_large + state) / mib;
    const auto hybrid = sparkmoe::fit_measurement(small, large, 300);
    CHECK(hybrid.kv_bytes_per_token == per_token);
    CHECK(hybrid.state_bytes == state);
    CHECK(hybrid.compute_bytes == 300 * mib);

    // a model whose context does not grow, and a smaller large measurement, never yield negative parts
    const auto fixed = sparkmoe::fit_measurement(100, 100, 0);
    CHECK(fixed.kv_bytes_per_token == 0 && fixed.state_bytes == 100 * mib);
    const auto shrinking = sparkmoe::fit_measurement(100, 90, 0);
    CHECK(shrinking.kv_bytes_per_token == 0);

    // missing files are known, so the tool never runs for them
    const auto directory = std::filesystem::temp_directory_path() / "sparkmoe-test-memory-measure";
    std::filesystem::create_directories(directory);
    sparkmoe::memory_measurements cache(directory / "memory-measurements.json");
    sparkmoe::memory_measurement_request missing;
    missing.tool = directory / "missing-tool";
    missing.model = directory / "missing.gguf";
    CHECK(cache.known(missing));
    CHECK(!cache.find(missing));
    CHECK(!cache.measure(missing));

    // a tool that cannot run is cached as a failure and not tried again
    std::ofstream(directory / "model.gguf") << "GGUF";
    std::ofstream(directory / "tool") << "not a program";
    sparkmoe::memory_measurement_request broken;
    broken.tool = directory / "tool";
    broken.model = directory / "model.gguf";
    CHECK(!cache.known(broken));
    CHECK(!cache.measure(broken));
    CHECK(cache.known(broken));
    CHECK(!cache.find(broken));
    sparkmoe::memory_measurements reloaded(directory / "memory-measurements.json");
    CHECK(reloaded.known(broken));
    broken.cache_type_k = "q8_0";
    CHECK(!reloaded.known(broken));

    std::error_code ignored;
    std::filesystem::remove_all(directory, ignored);
    if (failures) { std::fprintf(stderr, "%d checks failed\n", failures); }
    return failures ? 1 : 0;
}
