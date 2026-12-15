// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "hardware.h"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cstring>
#include <fstream>
#include <stdexcept>
#include <thread>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winioctl.h>
#include <dxgi.h>
#ifndef PF_AVX_INSTRUCTIONS_AVAILABLE
#define PF_AVX_INSTRUCTIONS_AVAILABLE 39
#endif
#ifndef PF_AVX2_INSTRUCTIONS_AVAILABLE
#define PF_AVX2_INSTRUCTIONS_AVAILABLE 40
#endif
#ifndef PF_AVX512F_INSTRUCTIONS_AVAILABLE
#define PF_AVX512F_INSTRUCTIONS_AVAILABLE 41
#endif
#else
#include <fcntl.h>
#include <sys/statvfs.h>
#include <sys/utsname.h>
#include <unistd.h>
#endif

namespace sparkmoe {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

namespace {

constexpr uint64_t mib = 1024 * 1024;
constexpr uint64_t block_bytes = 4 * mib;
constexpr int read_streams = 4;

std::string trim(std::string value) {
    const auto first = std::find_if_not(value.begin(), value.end(), [](unsigned char c) { return std::isspace(c) || c == 0; });
    const auto last = std::find_if_not(value.rbegin(), value.rend(), [](unsigned char c) { return std::isspace(c) || c == 0; }).base();
    return first < last ? std::string(first, last) : std::string();
}

// The nearest folder that exists, so a model folder that is not made yet still has a drive.
fs::path existing_folder(fs::path folder) {
    std::error_code error;
    while (!folder.empty() && !fs::exists(folder, error)) {
        const auto parent = folder.parent_path();
        if (parent == folder) break;
        folder = parent;
    }
    return folder;
}

// Random bytes, so a drive that compresses data cannot write or read the test file faster than a model.
void fill_random(unsigned char * data, size_t size, uint64_t & seed) {
    for (size_t i = 0; i + 8 <= size; i += 8) {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        std::memcpy(data + i, &seed, 8);
    }
}

#if defined(_WIN32)
std::string narrow(const std::wstring & value) {
    if (value.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, value.c_str(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    std::string result(static_cast<size_t>(std::max(size, 0)), '\0');
    if (size > 0) WideCharToMultiByte(CP_UTF8, 0, value.c_str(), static_cast<int>(value.size()), result.data(), size, nullptr, nullptr);
    return result;
}

std::wstring registry_text(HKEY root, const wchar_t * key, const wchar_t * name) {
    DWORD size = 0;
    if (RegGetValueW(root, key, name, RRF_RT_REG_SZ, nullptr, nullptr, &size) != ERROR_SUCCESS || size < sizeof(wchar_t)) return {};
    std::wstring value(size / sizeof(wchar_t), L'\0');
    if (RegGetValueW(root, key, name, RRF_RT_REG_SZ, nullptr, value.data(), &size) != ERROR_SUCCESS) return {};
    value.resize(wcsnlen(value.c_str(), value.size()));
    return value;
}

struct handle {
    HANDLE value = INVALID_HANDLE_VALUE;
    explicit handle(HANDLE h) : value(h) {}
    ~handle() { if (value != INVALID_HANDLE_VALUE && value) CloseHandle(value); }
    handle(const handle &) = delete;
    handle & operator=(const handle &) = delete;
    bool valid() const { return value != INVALID_HANDLE_VALUE && value; }
};

json cpu_json() {
    json isa = json::array();
    if (IsProcessorFeaturePresent(PF_AVX_INSTRUCTIONS_AVAILABLE)) isa.push_back("AVX");
    if (IsProcessorFeaturePresent(PF_AVX2_INSTRUCTIONS_AVAILABLE)) isa.push_back("AVX2");
    if (IsProcessorFeaturePresent(PF_AVX512F_INSTRUCTIONS_AVAILABLE)) isa.push_back("AVX512");
    int cores = 0, performance = 0, efficiency = 0;
    DWORD length = 0;
    GetLogicalProcessorInformationEx(RelationProcessorCore, nullptr, &length);
    std::vector<char> buffer(length);
    if (length && GetLogicalProcessorInformationEx(RelationProcessorCore, reinterpret_cast<PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>(buffer.data()), &length)) {
        BYTE top = 0;
        std::vector<BYTE> classes;
        for (DWORD offset = 0; offset < length;) {
            const auto * item = reinterpret_cast<const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX *>(buffer.data() + offset);
            if (item->Relationship == RelationProcessorCore) {
                classes.push_back(item->Processor.EfficiencyClass);
                top = std::max(top, item->Processor.EfficiencyClass);
            }
            offset += item->Size;
        }
        cores = static_cast<int>(classes.size());
        // A higher class is a faster core. Only a processor with two kinds of cores reports more than one class.
        if (top > 0) {
            performance = static_cast<int>(std::count(classes.begin(), classes.end(), top));
            efficiency = cores - performance;
        }
    }
    return {
        {"name", trim(narrow(registry_text(HKEY_LOCAL_MACHINE, L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", L"ProcessorNameString")))},
        {"cores", cores},
        {"threads", static_cast<int>(GetActiveProcessorCount(ALL_PROCESSOR_GROUPS))},
        {"performance_cores", performance},
        {"efficiency_cores", efficiency},
        {"isa", isa},
    };
}

json memory_json() {
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    if (!GlobalMemoryStatusEx(&memory)) return {{"total_mib", 0}, {"available_mib", 0}};
    return {{"total_mib", memory.ullTotalPhys / mib}, {"available_mib", memory.ullAvailPhys / mib}};
}

json gpus_json() {
    json result = json::array();
    IDXGIFactory1 * factory = nullptr;
    if (FAILED(CreateDXGIFactory1(__uuidof(IDXGIFactory1), reinterpret_cast<void **>(&factory))) || !factory) return result;
    IDXGIAdapter1 * adapter = nullptr;
    for (UINT index = 0; factory->EnumAdapters1(index, &adapter) != DXGI_ERROR_NOT_FOUND; ++index) {
        DXGI_ADAPTER_DESC1 desc{};
        const bool read = SUCCEEDED(adapter->GetDesc1(&desc));
        adapter->Release();
        // 0x1414 is Microsoft: the software renderer, not a card.
        if (!read || (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) || desc.VendorId == 0x1414) continue;
        const std::string vendor = desc.VendorId == 0x10DE ? "nvidia" : desc.VendorId == 0x1002 ? "amd" : desc.VendorId == 0x8086 ? "intel" :
            desc.VendorId == 0x5143 ? "qualcomm" : "other";
        const uint64_t dedicated = desc.DedicatedVideoMemory / mib;
        // A card inside the processor has little memory of its own and borrows from the computer.
        const bool integrated = vendor == "nvidia" ? false : vendor == "intel" ? dedicated < 2048 : dedicated < 1024;
        result.push_back({{"name", trim(narrow(desc.Description))}, {"vendor", vendor}, {"dedicated_mib", dedicated},
            {"shared_mib", desc.SharedSystemMemory / mib}, {"integrated", integrated}});
    }
    factory->Release();
    return result;
}

json os_json() {
    RTL_OSVERSIONINFOW info{};
    info.dwOSVersionInfoSize = sizeof(info);
    using get_version = LONG(WINAPI *)(PRTL_OSVERSIONINFOW);
    const auto function = reinterpret_cast<get_version>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion")));
    if (function) function(&info);
    const wchar_t * key = L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    std::wstring version = registry_text(HKEY_LOCAL_MACHINE, key, L"DisplayVersion");
    if (version.empty()) version = registry_text(HKEY_LOCAL_MACHINE, key, L"ReleaseId");
    // Windows 11 still reports version 10. Its builds start at 22000.
    const std::string name = info.dwMajorVersion == 10 ? (info.dwBuildNumber >= 22000 ? "Windows 11" : "Windows 10") :
        "Windows " + std::to_string(info.dwMajorVersion) + "." + std::to_string(info.dwMinorVersion);
    return {{"name", name}, {"version", narrow(version)}, {"build", info.dwBuildNumber}};
}
#else
std::string cpu_name() {
    std::ifstream input("/proc/cpuinfo");
    std::string line;
    while (std::getline(input, line)) {
        if (line.rfind("model name", 0) == 0 && line.find(':') != std::string::npos) return trim(line.substr(line.find(':') + 1));
    }
    return {};
}

json cpu_json() {
    json isa = json::array();
#if defined(__x86_64__) || defined(__i386__)
    __builtin_cpu_init();
    if (__builtin_cpu_supports("avx")) isa.push_back("AVX");
    if (__builtin_cpu_supports("avx2")) isa.push_back("AVX2");
    if (__builtin_cpu_supports("avx512f")) isa.push_back("AVX512");
#endif
    const long threads = sysconf(_SC_NPROCESSORS_ONLN);
    return {{"name", cpu_name()}, {"cores", 0}, {"threads", threads > 0 ? threads : 1}, {"performance_cores", 0}, {"efficiency_cores", 0}, {"isa", isa}};
}

json memory_json() {
    const long pages = sysconf(_SC_PHYS_PAGES), available = sysconf(_SC_AVPHYS_PAGES), size = sysconf(_SC_PAGE_SIZE);
    const auto to_mib = [&](long count) { return count > 0 && size > 0 ? static_cast<uint64_t>(count) * static_cast<uint64_t>(size) / mib : 0; };
    return {{"total_mib", to_mib(pages)}, {"available_mib", to_mib(available)}};
}

json gpus_json() { return json::array(); }

json os_json() {
    utsname name{};
    if (uname(&name) != 0) return {{"name", ""}, {"version", ""}, {"build", 0}};
    return {{"name", name.sysname}, {"version", name.release}, {"build", 0}};
}
#endif

}

json detect_drive(const fs::path & folder) {
    const fs::path existing = existing_folder(folder);
    json drive = {{"root", ""}, {"kind", "unknown"}, {"bus", ""}, {"model", ""}, {"total_bytes", 0}, {"free_bytes", 0}};
    std::error_code error;
    const auto space = fs::space(existing.empty() ? fs::current_path(error) : existing, error);
    if (!error) {
        drive["total_bytes"] = space.capacity;
        drive["free_bytes"] = space.available;
    }
#if defined(_WIN32)
    wchar_t root[MAX_PATH] = {};
    if (existing.empty() || !GetVolumePathNameW(existing.wstring().c_str(), root, MAX_PATH)) return drive;
    drive["root"] = narrow(root);
    wchar_t volume[MAX_PATH] = {};
    if (!GetVolumeNameForVolumeMountPointW(root, volume, MAX_PATH)) return drive;
    std::wstring device = volume;
    if (!device.empty() && device.back() == L'\\') device.pop_back();
    // No access rights are needed to ask a volume what kind of device it is.
    handle volume_handle(CreateFileW(device.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr));
    if (!volume_handle.valid()) return drive;
    STORAGE_PROPERTY_QUERY query{};
    query.PropertyId = StorageDeviceProperty;
    query.QueryType = PropertyStandardQuery;
    std::vector<char> buffer(4096);
    DWORD returned = 0;
    STORAGE_BUS_TYPE bus = BusTypeUnknown;
    if (DeviceIoControl(volume_handle.value, IOCTL_STORAGE_QUERY_PROPERTY, &query, sizeof(query), buffer.data(), static_cast<DWORD>(buffer.size()), &returned, nullptr) &&
            returned >= sizeof(STORAGE_DEVICE_DESCRIPTOR)) {
        const auto * descriptor = reinterpret_cast<const STORAGE_DEVICE_DESCRIPTOR *>(buffer.data());
        bus = descriptor->BusType;
        if (descriptor->ProductIdOffset && descriptor->ProductIdOffset < returned) {
            drive["model"] = trim(std::string(buffer.data() + descriptor->ProductIdOffset, strnlen(buffer.data() + descriptor->ProductIdOffset, returned - descriptor->ProductIdOffset)));
        }
    }
    drive["bus"] = bus == BusTypeNvme ? "nvme" : bus == BusTypeSata ? "sata" : bus == BusTypeUsb ? "usb" : bus == BusTypeSd || bus == BusTypeMmc ? "sd" :
        bus == BusTypeRAID ? "raid" : bus == BusTypeSas || bus == BusTypeScsi ? "scsi" : bus == BusTypeVirtual || bus == BusTypeFileBackedVirtual ? "virtual" : "";
    query.PropertyId = StorageDeviceSeekPenaltyProperty;
    DEVICE_SEEK_PENALTY_DESCRIPTOR seek{};
    const bool known = DeviceIoControl(volume_handle.value, IOCTL_STORAGE_QUERY_PROPERTY, &query, sizeof(query), &seek, sizeof(seek), &returned, nullptr) &&
        returned >= sizeof(seek);
    if (bus == BusTypeNvme) drive["kind"] = "nvme";
    else if (known) drive["kind"] = seek.IncursSeekPenalty ? "hdd" : "ssd";
#endif
    return drive;
}

json detect_gpus() {
    return gpus_json();
}

json detect_hardware(const fs::path & folder) {
    return {{"cpu", cpu_json()}, {"memory", memory_json()}, {"gpus", gpus_json()}, {"os", os_json()}, {"drive", detect_drive(folder)}};
}

#if defined(_WIN32)
read_speed measure_read_speed(const fs::path & file, std::chrono::milliseconds budget, uint64_t byte_limit) {
    const DWORD share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
    const auto open = [&]() { return CreateFileW(file.wstring().c_str(), GENERIC_READ, share, nullptr, OPEN_EXISTING, FILE_FLAG_NO_BUFFERING, nullptr); };
    LARGE_INTEGER size{};
    {
        handle probe(open());
        if (!probe.valid() || !GetFileSizeEx(probe.value, &size)) throw std::runtime_error("The file for the drive test cannot be read.");
    }
    const uint64_t blocks = static_cast<uint64_t>(size.QuadPart) / block_bytes;
    if (blocks < read_streams) throw std::runtime_error("The file for the drive test is too small.");
    std::atomic<uint64_t> total{0};
    std::atomic<bool> failed{false};
    const auto start = std::chrono::steady_clock::now();
    const auto deadline = start + budget;
    std::vector<std::thread> streams;
    for (int stream = 0; stream < read_streams; ++stream) {
        streams.emplace_back([&, stream]() {
            handle input(open());
            void * buffer = VirtualAlloc(nullptr, block_bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
            if (!input.valid() || !buffer) {
                failed = true;
                if (buffer) VirtualFree(buffer, 0, MEM_RELEASE);
                return;
            }
            // Each stream reads its own part of the file in order, and starts again at the beginning of its part.
            const uint64_t first = blocks * stream / read_streams, end = blocks * (stream + 1) / read_streams;
            uint64_t index = first;
            while (std::chrono::steady_clock::now() < deadline && total.load() < byte_limit) {
                const uint64_t offset = index * block_bytes;
                OVERLAPPED position{};
                position.Offset = static_cast<DWORD>(offset);
                position.OffsetHigh = static_cast<DWORD>(offset >> 32);
                DWORD read = 0;
                if (!ReadFile(input.value, buffer, static_cast<DWORD>(block_bytes), &read, &position) || read == 0) {
                    failed = true;
                    break;
                }
                total += read;
                if (++index == end) index = first;
            }
            VirtualFree(buffer, 0, MEM_RELEASE);
        });
    }
    for (auto & stream : streams) stream.join();
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count();
    if (failed || total == 0 || elapsed <= 0) throw std::runtime_error("Reading the file for the drive test failed.");
    return {total * 1000.0 / static_cast<double>(elapsed), total.load(), elapsed};
}

void write_test_file(const fs::path & file, uint64_t bytes) {
    handle output(CreateFileW(file.wstring().c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_FLAG_NO_BUFFERING | FILE_FLAG_WRITE_THROUGH, nullptr));
    if (!output.valid()) throw std::runtime_error("The file for the drive test cannot be written.");
    auto * buffer = static_cast<unsigned char *>(VirtualAlloc(nullptr, block_bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE));
    if (!buffer) throw std::runtime_error("No memory for the drive test.");
    uint64_t seed = 0x9E3779B97F4A7C15ull;
    bool ok = true;
    for (uint64_t written = 0; ok && written < bytes; written += block_bytes) {
        fill_random(buffer, block_bytes, seed);
        DWORD count = 0;
        ok = WriteFile(output.value, buffer, static_cast<DWORD>(block_bytes), &count, nullptr) && count == block_bytes;
    }
    VirtualFree(buffer, 0, MEM_RELEASE);
    if (!ok) throw std::runtime_error("Writing the file for the drive test failed. The drive may be full.");
}
#else
read_speed measure_read_speed(const fs::path & file, std::chrono::milliseconds budget, uint64_t byte_limit) {
    int flags = O_RDONLY;
#if defined(O_DIRECT)
    flags |= O_DIRECT;
#endif
    const int input = ::open(file.c_str(), flags);
    if (input < 0) throw std::runtime_error("The file for the drive test cannot be read.");
    const off_t size = lseek(input, 0, SEEK_END);
    const uint64_t blocks = size > 0 ? static_cast<uint64_t>(size) / block_bytes : 0;
    void * buffer = nullptr;
    if (blocks < 1 || posix_memalign(&buffer, 4096, block_bytes) != 0) {
        ::close(input);
        throw std::runtime_error("The file for the drive test is too small.");
    }
    uint64_t total = 0, index = 0;
    const auto start = std::chrono::steady_clock::now();
    while (std::chrono::steady_clock::now() - start < budget && total < byte_limit) {
        const ssize_t read = pread(input, buffer, block_bytes, static_cast<off_t>(index * block_bytes));
        if (read <= 0) break;
        total += static_cast<uint64_t>(read);
        if (++index == blocks) index = 0;
    }
    free(buffer);
    ::close(input);
    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count();
    if (total == 0 || elapsed <= 0) throw std::runtime_error("Reading the file for the drive test failed.");
    return {total * 1000.0 / static_cast<double>(elapsed), total, elapsed};
}

void write_test_file(const fs::path & file, uint64_t bytes) {
    std::ofstream output(file, std::ios::binary | std::ios::trunc);
    std::vector<unsigned char> buffer(block_bytes);
    uint64_t seed = 0x9E3779B97F4A7C15ull;
    for (uint64_t written = 0; output && written < bytes; written += block_bytes) {
        fill_random(buffer.data(), buffer.size(), seed);
        output.write(reinterpret_cast<const char *>(buffer.data()), static_cast<std::streamsize>(buffer.size()));
    }
    output.flush();
    if (!output) throw std::runtime_error("Writing the file for the drive test failed. The drive may be full.");
}
#endif
}
