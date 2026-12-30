// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "memory-measure.h"
#include "model-library.h"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <fstream>
#include <sstream>
#include <thread>
#include <vector>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <poll.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace sparkmoe {
namespace {

using json = nlohmann::ordered_json;
constexpr int tool_timeout_seconds = 60;
constexpr size_t max_entries = 512;
constexpr uint64_t mib = 1024 * 1024;

std::vector<std::string> tool_arguments(const memory_measurement_request & request, uint32_t context) {
    return {"--fit-print", "on", "-c", std::to_string(context), "-b", std::to_string(request.batch_size),
        "-ub", std::to_string(request.ubatch_size), "-ctk", request.cache_type_k, "-ctv", request.cache_type_v,
        "-ngl", "0", "--log-disable"};
}

#if defined(_WIN32)
std::wstring quote(const std::wstring & value) {
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (wchar_t c : value) {
        if (c == L'\\') { ++slashes; continue; }
        result.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
        slashes = 0;
        result += c;
    }
    result.append(slashes * 2, L'\\');
    return result + L'"';
}

// Standard output of a run that exited with code 0 within the timeout.
std::optional<std::string> run_tool(const memory_measurement_request & request, uint32_t context) {
    std::wstring command = quote(request.tool.wstring()) + L" -m " + quote(request.model.wstring());
    for (const auto & argument : tool_arguments(request, context)) {
        command += L' ' + quote(std::wstring(argument.begin(), argument.end()));
    }
    SECURITY_ATTRIBUTES security = {sizeof(security), nullptr, TRUE};
    HANDLE read_pipe = nullptr, write_pipe = nullptr;
    if (!CreatePipe(&read_pipe, &write_pipe, &security, 0)) { return std::nullopt; }
    SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0);
    HANDLE null_device = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &security,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    // Only these handles are inherited, so the tool never holds a pipe of another child, such as the server log.
    HANDLE inherited[2] = {write_pipe, null_device};
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> storage(size);
    auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    const bool initialized = null_device != INVALID_HANDLE_VALUE && InitializeProcThreadAttributeList(attributes, 1, 0, &size);
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = null_device;
    startup.StartupInfo.hStdOutput = write_pipe;
    startup.StartupInfo.hStdError = null_device;
    startup.lpAttributeList = attributes;
    PROCESS_INFORMATION process{};
    const bool started = initialized &&
        UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof(inherited), nullptr, nullptr) &&
        CreateProcessW(request.tool.c_str(), command.data(), nullptr, nullptr, TRUE,
            CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS | EXTENDED_STARTUPINFO_PRESENT, nullptr,
            request.tool.parent_path().c_str(), &startup.StartupInfo, &process);
    if (initialized) { DeleteProcThreadAttributeList(attributes); }
    CloseHandle(write_pipe);
    if (null_device != INVALID_HANDLE_VALUE) { CloseHandle(null_device); }
    if (!started) {
        CloseHandle(read_pipe);
        return std::nullopt;
    }
    CloseHandle(process.hThread);
    std::string output;
    std::thread reader([&]() {
        char buffer[4096];
        DWORD count = 0;
        while (ReadFile(read_pipe, buffer, sizeof(buffer), &count, nullptr) && count > 0) { output.append(buffer, count); }
    });
    const bool finished = WaitForSingleObject(process.hProcess, tool_timeout_seconds * 1000) == WAIT_OBJECT_0;
    if (!finished) { TerminateProcess(process.hProcess, 1); }
    reader.join();
    DWORD code = 1;
    GetExitCodeProcess(process.hProcess, &code);
    CloseHandle(process.hProcess);
    CloseHandle(read_pipe);
    if (!finished || code != 0) { return std::nullopt; }
    return output;
}
#else
std::optional<std::string> run_tool(const memory_measurement_request & request, uint32_t context) {
    std::vector<std::string> owned = {request.tool.string(), "-m", request.model.string()};
    for (auto & argument : tool_arguments(request, context)) { owned.push_back(std::move(argument)); }
    std::vector<char *> argv;
    for (auto & argument : owned) { argv.push_back(argument.data()); }
    argv.push_back(nullptr);
    int fds[2] = {-1, -1};
    if (pipe(fds) != 0) { return std::nullopt; }
    const pid_t child = fork();
    if (child < 0) {
        close(fds[0]);
        close(fds[1]);
        return std::nullopt;
    }
    if (child == 0) {
        dup2(fds[1], STDOUT_FILENO);
        const int null_fd = open("/dev/null", O_RDWR);
        if (null_fd >= 0) {
            dup2(null_fd, STDIN_FILENO);
            dup2(null_fd, STDERR_FILENO);
        }
        close(fds[0]);
        close(fds[1]);
        execv(argv[0], argv.data());
        _exit(127);
    }
    close(fds[1]);
    std::string output;
    bool timed_out = false;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(tool_timeout_seconds);
    while (true) {
        const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now()).count();
        if (left <= 0) {
            timed_out = true;
            kill(child, SIGKILL);
            break;
        }
        pollfd entry = {fds[0], POLLIN, 0};
        const int ready = poll(&entry, 1, static_cast<int>(std::min<long long>(left, 1000)));
        if (ready < 0 && errno == EINTR) { continue; }
        if (ready < 0) {
            timed_out = true;
            kill(child, SIGKILL);
            break;
        }
        if (ready == 0) { continue; }
        char buffer[4096];
        const ssize_t count = read(fds[0], buffer, sizeof(buffer));
        if (count <= 0) { break; }
        output.append(buffer, static_cast<size_t>(count));
    }
    close(fds[0]);
    int status = 0;
    waitpid(child, &status, 0);
    if (timed_out || !WIFEXITED(status) || WEXITSTATUS(status) != 0) { return std::nullopt; }
    return output;
}
#endif

// Identifies the files by size and modification time, so a replaced model or engine is measured again.
std::optional<std::string> request_key(const memory_measurement_request & request) {
    std::error_code error;
    const auto model_size = std::filesystem::file_size(request.model, error);
    if (error) { return std::nullopt; }
    const auto model_time = std::filesystem::last_write_time(request.model, error);
    if (error) { return std::nullopt; }
    const auto tool_time = std::filesystem::last_write_time(request.tool, error);
    if (error) { return std::nullopt; }
    return json::array({request.model.u8string(), model_size, model_time.time_since_epoch().count(), request.tool.u8string(),
        tool_time.time_since_epoch().count(), request.cache_type_k, request.cache_type_v, request.batch_size, request.ubatch_size,
        measured_context_small, measured_context_large}).dump();
}

} // namespace

std::optional<std::pair<uint64_t, uint64_t>> parse_fit_print(const std::string & output) {
    std::istringstream lines(output);
    std::string line;
    uint64_t context = 0, compute = 0;
    bool parsed = false;
    while (std::getline(lines, line)) {
        // "<device> <model> <context> <compute>": the device name comes first and may contain spaces
        std::istringstream row(line);
        std::vector<std::string> words;
        for (std::string word; row >> word;) { words.push_back(word); }
        if (words.size() < 4) { continue; }
        const auto is_number = [](const std::string & word) {
            return std::all_of(word.begin(), word.end(), [](unsigned char c) { return std::isdigit(c) != 0; });
        };
        if (!std::all_of(words.end() - 3, words.end(), is_number)) { continue; }
        context += std::stoull(words[words.size() - 2]);
        compute += std::stoull(words.back());
        parsed = true;
    }
    if (!parsed) { return std::nullopt; }
    return std::make_pair(context, compute);
}

memory_measurement fit_measurement(uint64_t context_small_mib, uint64_t context_large_mib, uint64_t compute_mib) {
    memory_measurement result;
    const uint64_t span = measured_context_large - measured_context_small;
    if (context_large_mib > context_small_mib) {
        result.kv_bytes_per_token = ((context_large_mib - context_small_mib) * mib + span / 2) / span;
    }
    const uint64_t small_bytes = context_small_mib * mib;
    const uint64_t grown = result.kv_bytes_per_token * measured_context_small;
    result.state_bytes = small_bytes > grown ? small_bytes - grown : 0;
    result.compute_bytes = compute_mib * mib;
    return result;
}

memory_measurements::memory_measurements(std::filesystem::path cache_file) : cache_file(std::move(cache_file)) {
    std::ifstream input(this->cache_file, std::ios::binary);
    if (!input) { return; }
    try {
        const auto root = json::parse(input);
        if (root.value("version", 0) == 1 && root.contains("entries") && root["entries"].is_object()) { entries = root["entries"]; }
    } catch (...) {
        // a damaged cache only costs a new measurement
    }
}

std::optional<memory_measurement> memory_measurements::find(const memory_measurement_request & request) const {
    const auto key = request_key(request);
    if (!key) { return std::nullopt; }
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = entries.find(*key);
    if (found == entries.end() || !found->is_object() || found->contains("failed")) { return std::nullopt; }
    memory_measurement result;
    try {
        result.kv_bytes_per_token = found->value("kv_bytes_per_token", uint64_t(0));
        result.state_bytes = found->value("state_bytes", uint64_t(0));
        result.compute_bytes = found->value("compute_bytes", uint64_t(0));
    } catch (...) {
        return std::nullopt;
    }
    return result;
}

bool memory_measurements::known(const memory_measurement_request & request) const {
    const auto key = request_key(request);
    if (!key) { return true; }
    std::lock_guard<std::mutex> lock(mutex);
    return entries.contains(*key) || running.count(*key) != 0;
}

bool memory_measurements::measure(const memory_measurement_request & request) {
    const auto key = request_key(request);
    if (!key) { return false; }
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (entries.contains(*key) || !running.insert(*key).second) { return false; }
    }
    // A failure is cached too, so a model this engine cannot read is not measured again until the model or the engine changes.
    json result = {{"failed", true}};
    const auto small = run_tool(request, measured_context_small);
    const auto large = small ? run_tool(request, measured_context_large) : std::nullopt;
    const auto small_rows = small ? parse_fit_print(*small) : std::nullopt;
    const auto large_rows = large ? parse_fit_print(*large) : std::nullopt;
    if (small_rows && large_rows && large_rows->first >= small_rows->first) {
        const auto measurement = fit_measurement(small_rows->first, large_rows->first, large_rows->second);
        result = {{"kv_bytes_per_token", measurement.kv_bytes_per_token}, {"state_bytes", measurement.state_bytes},
            {"compute_bytes", measurement.compute_bytes}};
    }
    std::lock_guard<std::mutex> lock(mutex);
    running.erase(*key);
    entries[*key] = result;
    ++changes;
    while (entries.size() > max_entries) { entries.erase(entries.begin()); }
    try {
        save_locked();
    } catch (...) {
        // kept in memory for this session
    }
    return !result.contains("failed");
}

void memory_measurements::save_locked() const {
    if (cache_file.empty()) { return; }
    atomic_write(cache_file, json({{"version", 1}, {"entries", entries}}).dump(1) + '\n', false);
}

} // namespace sparkmoe
