// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// What the computer has (L-04, first version): processor, memory, graphics cards, Windows, and the drive of a folder.
// {cpu: {name, cores, threads, performance_cores, efficiency_cores, isa}, memory: {total_mib, available_mib},
//  gpus: [{name, vendor, dedicated_mib, shared_mib, integrated}], os: {name, version, build}, drive: {...}}
nlohmann::ordered_json detect_hardware(const std::filesystem::path & folder);

// The graphics cards: [{name, vendor (nvidia, amd, intel, qualcomm or other), dedicated_mib, shared_mib, integrated}].
nlohmann::ordered_json detect_gpus();

// The drive that holds a folder: {root, kind (nvme, ssd, hdd or unknown), bus, model, total_bytes, free_bytes}.
nlohmann::ordered_json detect_drive(const std::filesystem::path & folder);

struct read_speed {
    double bytes_per_second = 0;
    uint64_t bytes = 0;
    int64_t elapsed_ms = 0;
};

// Reads a file past the file cache of the system, in a few parallel streams, until the time or the byte limit ends.
// Throws when the file is too small or cannot be read.
read_speed measure_read_speed(const std::filesystem::path & file, std::chrono::milliseconds budget, uint64_t byte_limit);

// Writes a file of this size for a read test. The caller deletes it.
void write_test_file(const std::filesystem::path & file, uint64_t bytes);
}
