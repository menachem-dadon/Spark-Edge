// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "httplib.h"
#include "access-keys.h"
#include "model-library.h"
#include "http-facade.h"
#include "api-errors.h"
#include "desktop-window.h"
#include "connections.h"
#include "conversations.h"
#include "mcp-hub.h"
#include "tool-center.h"
#include "downloads.h"
#include "engine-packages.h"
#include "event-hub.h"
#include "memory-measure.h"
#include "request-log.h"
#include "ui.h"
#include "zip-store.h"
#include <nlohmann/json.hpp>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cctype>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iterator>
#include <limits>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <tuple>
#include <unordered_set>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <iphlpapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#else
#include <csignal>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

using json = nlohmann::ordered_json;

namespace {

constexpr int default_manager_port = 18080;
// A backstop only: a generation request ends when its client disconnects.
constexpr int generation_timeout_seconds = 24 * 60 * 60;
constexpr size_t max_log_read_bytes = 1024 * 1024;
// seconds a model has to write its conversations to the disk cache when it stops
constexpr int prompt_disk_stop_timeout = 30;

// The port in SPARKMOE_MANAGER_PORT, or 0. It wins over the saved port when the application starts.
int environment_manager_port() {
    static const int port = []() {
        const char * value = std::getenv("SPARKMOE_MANAGER_PORT");
        if (!value) {
            return 0;
        }
        try {
            const int parsed = std::stoi(value);
            return parsed >= 1024 && parsed <= 65535 ? parsed : 0;
        } catch (...) {
            return 0;
        }
    }();
    return port;
}

std::atomic<int> & listening_port() {
    static std::atomic<int> port{environment_manager_port() ? environment_manager_port() : default_manager_port};
    return port;
}

// The port that the manager serves now. A changed setting moves it when the server restarts.
int manager_port() {
    return listening_port();
}

// The manager never shares its port with another program.
void use_own_port(socket_t) {}

bool port_free(int port) {
    httplib::Server probe;
    probe.set_socket_options(use_own_port);
    const bool free = probe.bind_to_port("127.0.0.1", port);
    probe.stop();
    return free;
}

int any_free_port() {
    httplib::Server probe;
    probe.set_socket_options(use_own_port);
    const int port = probe.bind_to_any_port("127.0.0.1");
    probe.stop();
    if (port <= 0) throw std::runtime_error("cannot find a free port for the model server");
    return port;
}

struct router_config {
    std::string model_directory;
    // More folders that are scanned for models, after model_directory.
    std::vector<std::string> extra_model_directories;
    // The port of the model server, which only the manager uses. 0 takes a free port at every start.
    int port = 0;
    // The port of the application and its API.
    int manager_port = ::manager_port();
    int models_max = 1;
    bool models_autoload = true;
    // Background requests (titles, summaries) go to this model. The router gets one more model slot for it.
    std::string background_model;
    // Saved prompts that leave RAM, and the conversation of a model that stops, stay on disk for the next request.
    bool prompt_disk_cache = true;
    int prompt_disk_cache_gib = 16;
};

struct model_profile {
    std::string context_mode = "auto";
    std::string memory_mode = "auto";
    int gpu_layers = 0;
    int gpu_expert_cache_mib = 0;
    std::string worker_engine;
    std::string mode = "auto";
    int cache = 2048;
    int ple_cache_mib = 64;
    int slots = 0;
    int io_threads = 4;
    std::string io_mode = "buffered";
    // the hybrid cache lets the active layer use the whole expert cache and lends memory to the prompt cache
    std::string cache_policy = "hybrid";
    std::string overlap = "off";
    std::string prefetch = "off";
    std::string dense_residency = "auto";
    int paged_layers = 0;
    int inference_threads = 0;
    std::string cpu_repack = "auto";
    int ctx_size = 8192;
    int batch_size = 1024;
    // A paged model reads each expert that a microbatch uses once, so a larger microbatch reads less from the disk per token.
    int ubatch_size = 512;
    int parallel = 1;
    int ctx_checkpoints = 32;
    int cache_ram_mib = 8192;
    int cache_reuse = 256;
    std::string cache_type_k = "f16";
    std::string cache_type_v = "f16";
    bool context_shift = false;
    std::string reasoning = "default";
    std::string speculative_types;
    bool mtp_enabled = false;
    std::string mtp_model;
    // A Jinja file that replaces the chat template of the model file; empty uses the model file.
    std::string chat_template_file;
    int mtp_cache_mib = 512;
    int mtp_draft_tokens = 3;
    int mtp_min_tokens = 0;
    double mtp_p_min = 0.0;
    int mtp_threads = 0;
    bool mtp_backend_sampling = true;
    json ngram_options = json::object();
    // Off: the model loads without its mmproj, so it takes less memory and cannot read images.
    bool vision = true;
    // Tokens of one image for vision models with dynamic resolution, 0 = the model default.
    int image_max_tokens = 0;
    // Not saved: whether the memory plan of a resolved profile came from a measurement of the model.
    bool memory_measured = false;
};

// Settings saved before this revision can hold old defaults (migrate_defaults lists them).
constexpr int defaults_revision = 4;

struct app_state {
    std::mutex mutex;
    std::mutex log_mutex;
    router_config router;
    router_config applied_router;
    model_profile default_profile;
    std::map<std::string, json> overrides;
    std::map<std::string, json> applied_recipes;
    std::map<std::string, model_profile> applied_profiles;
    std::map<std::string, uint64_t> profile_revisions;
    json library = json::array();
    json application = {{"background_mode", false}, {"launch_at_login", false}, {"default_model", ""}, {"last_loaded_model", ""}, {"locale", "he"}, {"keepalive_seconds", 30}, {"power_saving_on_battery", false}};
    std::unique_ptr<sparkmoe::memory_measurements> measurements;
    std::unordered_set<std::string> loaded_models;
    json last_model_status = json::array();
    std::string engine_id;
    std::mutex engine_download_mutex;
    std::unordered_set<std::string> removed_paths;
    uint64_t revision = 1;
    uint64_t catalog_revision = 1;
    bool catalog_reload_pending = false;
    std::mutex operation_mutex;
    std::atomic<int> active_requests{0};
    std::map<std::string, int> model_requests;
    std::map<std::string, int64_t> model_last_used;
    std::atomic<int> keepalive_seconds{30};
    std::atomic<bool> power_saving_on_battery{false};
    std::atomic<bool> on_battery{false};
    std::atomic<bool> power_saving{false};
    std::atomic<bool> background_mode{false};
    std::atomic<bool> hebrew{true};
    std::unique_ptr<sparkmoe::request_log> requests;
    sparkmoe::activity_history activity;
    // Sends the live list of requests to the open windows. Set by run_manager.
    std::function<void()> requests_changed;
    std::function<void()> open_ui;
    std::function<void()> open_main_ui;
    std::function<void()> open_next_ui;
    std::function<void *()> native_window;
    // Ends the live event streams. Set by run_manager and called before every stop of the HTTP server.
    std::function<void()> stop_events;
    // UI preferences of the new UI (/api/ui-preferences): theme, detail level, chat and display settings.
    json ui = json::object();
    std::filesystem::path data_directory;
    std::filesystem::path config_path;
    std::filesystem::path preset_path;
    std::filesystem::path logs_directory;
    std::filesystem::path log_path;
    std::string log_session;
    std::string last_error;
    std::string configuration_warning;
    bool configuration_read_only = false;
    int previous_router_port = 0;
    // The running model server got its port from the automatic choice.
    bool automatic_port = false;
    // The manager serves this port as soon as its HTTP server ends. -1: the application exits.
    std::atomic<int> next_manager_port{0};
    std::unique_ptr<sparkmoe::access_keys> access;
    int64_t started_at_ms = 0;
    int last_exit_code = 0;
    bool has_exit_code = false;
    std::thread log_thread;
#if defined(_WIN32)
    HANDLE process = nullptr;
    HANDLE job = nullptr;
    DWORD pid = 0;
#else
    pid_t pid = -1;
#endif
};

std::string lowercase(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return value;
}

int64_t now_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string timestamp_string(bool filename) {
    const auto now = std::chrono::system_clock::now();
    const std::time_t value = std::chrono::system_clock::to_time_t(now);
    std::tm tm{};
#if defined(_WIN32)
    localtime_s(&tm, &value);
#else
    localtime_r(&value, &tm);
#endif
    std::ostringstream output;
    output << std::put_time(&tm, filename ? "%Y%m%d-%H%M%S" : "%Y-%m-%d %H:%M:%S");
    return output.str();
}

#if defined(_WIN32)
std::wstring utf8_to_wide(const std::string & value) {
    const int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(), -1, nullptr, 0);
    if (count <= 0) {
        throw std::runtime_error("text is not valid UTF-8");
    }
    std::wstring result(static_cast<size_t>(count), L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(), -1, result.data(), count);
    result.resize(static_cast<size_t>(count - 1));
    return result;
}

std::string wide_to_utf8(const std::wstring & value) {
    const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (count <= 0) {
        throw std::runtime_error("path cannot be converted to UTF-8");
    }
    std::string result(static_cast<size_t>(count), '\0');
    WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.c_str(), -1, result.data(), count, nullptr, nullptr);
    result.resize(static_cast<size_t>(count - 1));
    return result;
}

std::wstring quote_windows_arg(const std::wstring & value) {
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (wchar_t c : value) {
        if (c == L'\\') {
            ++slashes;
        } else {
            if (c == L'\"') {
                result.append(slashes * 2 + 1, L'\\');
            } else {
                result.append(slashes, L'\\');
            }
            slashes = 0;
            result.push_back(c);
        }
    }
    result.append(slashes * 2, L'\\');
    result.push_back(L'\"');
    return result;
}

std::filesystem::path executable_directory() {
    std::vector<wchar_t> path(32768);
    const DWORD count = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    if (count == 0 || count >= path.size()) {
        throw std::runtime_error("cannot determine launcher directory");
    }
    return std::filesystem::path(std::wstring(path.data(), count)).parent_path();
}

std::filesystem::path local_data_directory() {
    const wchar_t * override_path = _wgetenv(L"SPARKMOE_DATA_DIR");
    if (override_path && *override_path) {
        return std::filesystem::path(override_path);
    }
    PWSTR path = nullptr;
    const HRESULT result = SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_CREATE, nullptr, &path);
    if (FAILED(result) || !path) {
        if (path) {
            CoTaskMemFree(path);
        }
        throw std::runtime_error("cannot locate the local application data directory");
    }
    const std::filesystem::path directory = std::filesystem::path(path) / L"SparkMoE";
    CoTaskMemFree(path);
    return directory;
}
#else
std::filesystem::path executable_directory() {
    std::error_code error;
    const auto path = std::filesystem::read_symlink("/proc/self/exe", error);
    return error ? std::filesystem::current_path() : path.parent_path();
}

std::filesystem::path local_data_directory() {
    const char * override_path = std::getenv("SPARKMOE_DATA_DIR");
    if (override_path && *override_path) {
        return std::filesystem::path(override_path);
    }
    const char * xdg = std::getenv("XDG_STATE_HOME");
    if (xdg && *xdg) {
        return std::filesystem::path(xdg) / "SparkMoE";
    }
    const char * user_home = std::getenv("HOME");
    return user_home && *user_home ? std::filesystem::path(user_home) / ".local" / "state" / "SparkMoE" :
        std::filesystem::current_path() / ".sparkmoe";
}
#endif

std::string utf8_path(const std::filesystem::path & path) {
#if defined(_WIN32)
    return wide_to_utf8(path.wstring());
#else
    return path.string();
#endif
}

std::filesystem::path native_path(const std::string & path) {
#if defined(_WIN32)
    return std::filesystem::path(utf8_to_wide(path));
#else
    return std::filesystem::path(path);
#endif
}

void append_log(app_state & state, const std::string & message) {
    std::lock_guard<std::mutex> lock(state.log_mutex);
    if (state.log_path.empty()) {
        return;
    }
    std::ofstream output(state.log_path, std::ios::binary | std::ios::app);
    if (output) {
        output << '[' << timestamp_string(false) << "] Spark Edge: " << message << '\n';
    }
}

json router_config_json(const router_config & config) {
    return {
        {"model_directory", config.model_directory},
        {"extra_model_directories", config.extra_model_directories},
        {"port", config.port},
        {"manager_port", config.manager_port},
        {"models_max", config.models_max},
        {"models_autoload", config.models_autoload},
        {"background_model", config.background_model},
        {"prompt_disk_cache", config.prompt_disk_cache},
        {"prompt_disk_cache_gib", config.prompt_disk_cache_gib},
    };
}

router_config router_config_from_json(const json & input, const router_config & base) {
    router_config config = base;
    config.model_directory = input.value("model_directory", config.model_directory);
    config.extra_model_directories = input.value("extra_model_directories", config.extra_model_directories);
    config.port = input.value("port", config.port);
    config.manager_port = input.value("manager_port", config.manager_port);
    config.models_max = input.value("models_max", config.models_max);
    config.models_autoload = input.value("models_autoload", config.models_autoload);
    config.background_model = input.value("background_model", config.background_model);
    config.prompt_disk_cache = input.value("prompt_disk_cache", config.prompt_disk_cache);
    config.prompt_disk_cache_gib = input.value("prompt_disk_cache_gib", config.prompt_disk_cache_gib);
    return config;
}

json profile_json(const model_profile & profile) {
    return {
        {"context_mode", profile.context_mode},
        {"memory_mode", profile.memory_mode},
        {"gpu_layers", profile.gpu_layers},
        {"gpu_expert_cache_mib", profile.gpu_expert_cache_mib},
        {"worker_engine", profile.worker_engine},
        {"mode", profile.mode},
        {"cache", profile.cache},
        {"ple_cache_mib", profile.ple_cache_mib},
        {"slots", profile.slots},
        {"io_threads", profile.io_threads},
        {"io_mode", profile.io_mode},
        {"cache_policy", profile.cache_policy},
        {"overlap", profile.overlap},
        {"prefetch", profile.prefetch},
        {"dense_residency", profile.dense_residency},
        {"paged_layers", profile.paged_layers},
        {"inference_threads", profile.inference_threads},
        {"cpu_repack", profile.cpu_repack},
        {"ctx_size", profile.ctx_size},
        {"batch_size", profile.batch_size},
        {"ubatch_size", profile.ubatch_size},
        {"parallel", profile.parallel},
        {"ctx_checkpoints", profile.ctx_checkpoints},
        {"cache_ram_mib", profile.cache_ram_mib},
        {"cache_reuse", profile.cache_reuse},
        {"cache_type_k", profile.cache_type_k},
        {"cache_type_v", profile.cache_type_v},
        {"context_shift", profile.context_shift},
        {"reasoning", profile.reasoning},
        {"speculative_types", profile.speculative_types},
        {"mtp_enabled", profile.mtp_enabled},
        {"mtp_model", profile.mtp_model},
        {"chat_template_file", profile.chat_template_file},
        {"mtp_cache_mib", profile.mtp_cache_mib},
        {"mtp_draft_tokens", profile.mtp_draft_tokens},
        {"mtp_min_tokens", profile.mtp_min_tokens},
        {"mtp_p_min", profile.mtp_p_min},
        {"mtp_threads", profile.mtp_threads},
        {"mtp_backend_sampling", profile.mtp_backend_sampling},
        {"ngram_options", profile.ngram_options},
        {"vision", profile.vision},
        {"image_max_tokens", profile.image_max_tokens},
    };
}

model_profile profile_from_json(const json & input, const model_profile & base) {
    model_profile profile = base;
    profile.context_mode = input.value("context_mode", profile.context_mode);
    profile.memory_mode = input.value("memory_mode", profile.memory_mode);
    profile.gpu_layers = input.value("gpu_layers", profile.gpu_layers);
    profile.gpu_expert_cache_mib = input.value("gpu_expert_cache_mib", profile.gpu_expert_cache_mib);
    profile.worker_engine = input.value("worker_engine", profile.worker_engine);
    profile.mode = input.value("mode", profile.mode);
    profile.cache = input.value("cache", profile.cache);
    profile.ple_cache_mib = input.value("ple_cache_mib", profile.ple_cache_mib);
    profile.slots = input.value("slots", profile.slots);
    profile.io_threads = input.value("io_threads", profile.io_threads);
    profile.io_mode = input.value("io_mode", profile.io_mode);
    profile.cache_policy = input.value("cache_policy", profile.cache_policy);
    profile.overlap = input.value("overlap", profile.overlap);
    profile.prefetch = input.value("prefetch", profile.prefetch);
    profile.dense_residency = input.value("dense_residency", profile.dense_residency);
    profile.paged_layers = input.value("paged_layers", profile.paged_layers);
    profile.inference_threads = input.value("inference_threads", profile.inference_threads);
    profile.cpu_repack = input.value("cpu_repack", profile.cpu_repack);
    profile.ctx_size = input.value("ctx_size", profile.ctx_size);
    profile.batch_size = input.value("batch_size", profile.batch_size);
    profile.ubatch_size = input.value("ubatch_size", profile.ubatch_size);
    profile.parallel = input.value("parallel", profile.parallel);
    profile.ctx_checkpoints = input.value("ctx_checkpoints", profile.ctx_checkpoints);
    profile.cache_ram_mib = input.value("cache_ram_mib", profile.cache_ram_mib);
    profile.cache_reuse = input.value("cache_reuse", profile.cache_reuse);
    profile.cache_type_k = input.value("cache_type_k", profile.cache_type_k);
    profile.cache_type_v = input.value("cache_type_v", profile.cache_type_v);
    profile.context_shift = input.value("context_shift", profile.context_shift);
    profile.reasoning = input.value("reasoning", profile.reasoning);
    if (profile.reasoning == "auto") profile.reasoning = "default";
    if (profile.reasoning == "on") profile.reasoning = "max";
    profile.speculative_types = input.value("speculative_types", profile.speculative_types);
    profile.mtp_enabled = input.value("mtp_enabled", profile.mtp_enabled);
    profile.mtp_model = input.value("mtp_model", profile.mtp_model);
    profile.chat_template_file = input.value("chat_template_file", profile.chat_template_file);
    profile.mtp_cache_mib = input.value("mtp_cache_mib", profile.mtp_cache_mib);
    profile.mtp_draft_tokens = input.value("mtp_draft_tokens", profile.mtp_draft_tokens);
    profile.mtp_min_tokens = input.value("mtp_min_tokens", profile.mtp_min_tokens);
    profile.mtp_p_min = input.value("mtp_p_min", profile.mtp_p_min);
    profile.mtp_threads = input.value("mtp_threads", profile.mtp_threads);
    profile.mtp_backend_sampling = input.value("mtp_backend_sampling", profile.mtp_backend_sampling);
    profile.ngram_options = input.value("ngram_options", profile.ngram_options);
    profile.vision = input.value("vision", profile.vision);
    profile.image_max_tokens = input.value("image_max_tokens", profile.image_max_tokens);
    return profile;
}

// The space that the saved conversations take. clear removes them; a file that a model reads now stays.
json prompt_disk_usage(const std::filesystem::path & folder, bool clear) {
    std::vector<std::pair<std::filesystem::path, uint64_t>> files;
    std::error_code error;
    for (const auto & item : std::filesystem::recursive_directory_iterator(folder, error)) {
        std::error_code item_error;
        if (item.path().extension() != ".spc" || !item.is_regular_file(item_error)) continue;
        const uint64_t size = item.file_size(item_error);
        if (!item_error) files.emplace_back(item.path(), size);
    }
    uint64_t bytes = 0;
    int entries = 0;
    for (const auto & [path, size] : files) {
        std::error_code remove_error;
        if (clear && std::filesystem::remove(path, remove_error)) continue;
        bytes += size;
        ++entries;
    }
    return {{"folder", utf8_path(folder)}, {"used_mib", bytes >> 20}, {"entries", entries}};
}

void validate_router_config(const router_config & config) {
    if (config.port != 0 && (config.port < 1024 || config.port > 65535 || config.port == manager_port() || config.port == config.manager_port)) {
        throw std::runtime_error("server port must be 1024..65535 and cannot match the manager port");
    }
    if (config.manager_port < 1024 || config.manager_port > 65535) {
        throw std::runtime_error("The port must be between 1024 and 65535.");
    }
    if (config.models_max < 0 || config.models_max > 64) {
        throw std::runtime_error("models-max must be between 0 and 64");
    }
    if (config.prompt_disk_cache_gib < 1 || config.prompt_disk_cache_gib > 1024) {
        throw std::runtime_error("the prompt disk cache must be between 1 and 1024 GiB");
    }
    if (config.extra_model_directories.size() > 32) {
        throw std::runtime_error("Spark Edge can scan at most 33 model folders.");
    }
    for (const auto & folder : config.extra_model_directories) {
        if (folder.empty() || folder.size() > 1024 || folder.find_first_of("\r\n") != std::string::npos) {
            throw std::runtime_error("A model folder path is not valid.");
        }
    }
}

// The scanned model folders: model_directory first, without duplicates.
std::vector<std::string> model_folders(const router_config & config) {
    std::vector<std::string> folders;
    if (!config.model_directory.empty()) folders.push_back(config.model_directory);
    for (const auto & folder : config.extra_model_directories) {
        if (!folder.empty() && std::find(folders.begin(), folders.end(), folder) == folders.end()) folders.push_back(folder);
    }
    return folders;
}

// A path in one form for comparisons; on Windows the letter case does not matter.
std::string path_key(const std::string & value) {
    auto text = native_path(value).lexically_normal().generic_u8string();
#if defined(_WIN32)
    text = lowercase(text);
#endif
    while (text.size() > 1 && text.back() == '/') text.pop_back();
    return text;
}

// True when a file path is inside a folder.
bool path_inside(const std::string & file, const std::string & folder) {
    const auto base = path_key(folder), path = path_key(file);
    return !base.empty() && path.size() > base.size() && path.compare(0, base.size(), base) == 0 && path[base.size()] == '/';
}

bool local_gguf_is_valid(const std::string & path) {
    if (path.empty()) {
        return true;
    }
    const std::string lower = lowercase(path);
    if (lower.size() < 5 || lower.substr(lower.size() - 5) != ".gguf") {
        return false;
    }
    std::error_code error;
    return std::filesystem::is_regular_file(native_path(path), error) && !error;
}

std::string speculative_types(const model_profile & profile) {
    return profile.speculative_types.empty() ? (profile.mtp_enabled ? "draft-mtp" : "none") : profile.speculative_types;
}

struct ngram_option {
    const char * method;
    const char * name;
    int minimum;
    int maximum;
};

constexpr ngram_option ngram_options[] = {
    {"ngram-simple", "size-n", 1, 1024}, {"ngram-simple", "size-m", 1, 1024}, {"ngram-simple", "min-hits", 1, 65535},
    {"ngram-map-k", "size-n", 1, 1024}, {"ngram-map-k", "size-m", 1, 1024}, {"ngram-map-k", "min-hits", 1, 65535},
    {"ngram-map-k4v", "size-n", 1, 1024}, {"ngram-map-k4v", "size-m", 1, 1024}, {"ngram-map-k4v", "min-hits", 1, 65535},
    {"ngram-mod", "n-match", 1, 1024}, {"ngram-mod", "n-min", 0, 1024}, {"ngram-mod", "n-max", 0, 1024},
};

std::string ngram_key(const ngram_option & option) {
    return std::string(option.method) + "-" + option.name;
}

void validate_profile(const model_profile & profile, bool validate_files = true) {
    static const std::unordered_set<std::string> supported = {
        "none", "draft-simple", "draft-eagle3", "draft-mtp", "draft-dflash", "draft-dflash2", "draft-dspark", "draft-lilicorr",
        "ngram-simple", "ngram-map-k", "ngram-map-k4v", "ngram-mod", "ngram-cache",
    };
    if (profile.gpu_expert_cache_mib < 0 || profile.gpu_expert_cache_mib > 262144) {
        throw std::runtime_error("Choose a GPU expert cache between 0 and 262144 MiB.");
    }
    const auto modes = speculative_types(profile);
    std::istringstream methods(modes);
    std::unordered_set<std::string> used;
    std::string method;
    int drafts = 0;
    while (std::getline(methods, method, ',')) {
        if (!supported.count(method) || !used.insert(method).second) {
            throw std::runtime_error("Choose supported speculative decoding methods without duplicates.");
        }
        if (method.rfind("draft-", 0) == 0) ++drafts;
    }
    if (modes.back() == ',' || drafts > 1 || (used.count("none") && used.size() != 1)) {
        throw std::runtime_error("Choose one draft method and compatible n-gram methods, or turn speculation off.");
    }
    if (drafts && !used.count("draft-mtp") && profile.mtp_model.empty()) {
        throw std::runtime_error("This speculative decoding method requires a compatible draft GGUF.");
    }
    if (!profile.ngram_options.is_object()) throw std::runtime_error("Invalid n-gram settings.");
    for (auto it = profile.ngram_options.begin(); it != profile.ngram_options.end(); ++it) {
        const auto option = std::find_if(std::begin(ngram_options), std::end(ngram_options),
            [&](const ngram_option & entry) { return it.key() == ngram_key(entry); });
        if (option == std::end(ngram_options) || !it.value().is_number_integer() ||
                it.value() < option->minimum || it.value() > option->maximum) {
            throw std::runtime_error("Invalid n-gram setting: " + it.key());
        }
    }
    if (profile.ngram_options.value("ngram-mod-n-min", 48) > profile.ngram_options.value("ngram-mod-n-max", 64)) {
        throw std::runtime_error("The minimum n-gram draft length must not exceed the maximum.");
    }
    static const std::unordered_set<std::string> cache_types = {
        "f16", "bf16", "q8_0", "q4_0", "q4_1", "iq4_nl", "q5_0", "q5_1",
    };
    if ((profile.context_mode != "auto" && profile.context_mode != "manual") ||
            (profile.memory_mode != "auto" && profile.memory_mode != "manual") || profile.gpu_layers < -1 || profile.gpu_layers > 4096) {
        throw std::runtime_error("invalid automatic model settings");
    }
    if (profile.mode != "explicit" && profile.mode != "auto" && profile.mode != "os" && profile.mode != "off") {
        throw std::runtime_error("invalid paging mode");
    }
    if (profile.cache < 0 || profile.slots < 0 || profile.io_threads < 1 || profile.io_threads > 128 ||
            profile.ple_cache_mib < 1 || profile.ple_cache_mib > 4096 || profile.inference_threads < 0 ||
            profile.inference_threads > 128 || profile.paged_layers < 0 || profile.paged_layers > 4096) {
        throw std::runtime_error("invalid loading profile");
    }
    if ((profile.mode == "explicit" || profile.mode == "auto") && profile.cache == 0 && profile.slots == 0) {
        throw std::runtime_error("explicit or auto mode requires a cache budget or slot count");
    }
    if ((profile.mode == "explicit" || profile.mode == "auto") && profile.parallel != 1) {
        throw std::runtime_error("expert paging currently requires one parallel chat slot");
    }
    if (profile.io_mode != "buffered" && profile.io_mode != "direct") {
        throw std::runtime_error("invalid expert storage I/O mode");
    }
    if (profile.cache_policy != "lru" && profile.cache_policy != "hybrid") {
        throw std::runtime_error("invalid expert cache policy");
    }
    if ((profile.overlap != "on" && profile.overlap != "off") ||
            (profile.prefetch != "off" && profile.prefetch != "temporal")) {
        throw std::runtime_error("invalid overlap or prefetch policy");
    }
    if (profile.dense_residency != "auto" && profile.dense_residency != "mmap" &&
            profile.dense_residency != "resident" && profile.dense_residency != "locked") {
        throw std::runtime_error("invalid dense weight policy");
    }
    if (profile.cpu_repack != "auto" && profile.cpu_repack != "on" && profile.cpu_repack != "off") {
        throw std::runtime_error("invalid CPU repack mode");
    }
    if (profile.ctx_size < 0 || profile.ctx_size > 1048576 || profile.batch_size < 1 ||
            profile.batch_size > 16384 || profile.ubatch_size < 1 || profile.ubatch_size > profile.batch_size ||
            profile.parallel < 1 || profile.parallel > 32 || profile.ctx_checkpoints < 0 ||
            profile.ctx_checkpoints > 128 || profile.cache_ram_mib < -1 || profile.cache_ram_mib > 1048576 ||
            profile.cache_reuse < 0 || profile.cache_reuse > 65536) {
        throw std::runtime_error("invalid context profile");
    }
    if (cache_types.count(profile.cache_type_k) == 0 || cache_types.count(profile.cache_type_v) == 0) {
        throw std::runtime_error("unsupported KV cache type");
    }
    if (profile.reasoning != "default" && profile.reasoning != "off" && profile.reasoning != "low" &&
            profile.reasoning != "medium" && profile.reasoning != "high" && profile.reasoning != "max") {
        throw std::runtime_error("invalid reasoning effort");
    }
    if (validate_files && !local_gguf_is_valid(profile.mtp_model)) {
        throw std::runtime_error("MTP sidecar must be a readable local .gguf file");
    }
    if (!profile.chat_template_file.empty()) {
        const std::string lower = lowercase(profile.chat_template_file);
        std::error_code error;
        const bool jinja = lower.size() > 6 && (lower.substr(lower.size() - 6) == ".jinja" || lower.substr(lower.size() - 7) == ".jinja2" ||
            lower.substr(lower.size() - 4) == ".txt");
        if (!jinja || (validate_files && (!std::filesystem::is_regular_file(native_path(profile.chat_template_file), error) || error))) {
            throw std::runtime_error("The chat template must be a readable .jinja file.");
        }
    }
    if (profile.mtp_cache_mib < 1 || profile.mtp_cache_mib > 65536 ||
            profile.mtp_draft_tokens < 1 || profile.mtp_draft_tokens > 64 || profile.mtp_min_tokens < 0 ||
            profile.mtp_min_tokens > profile.mtp_draft_tokens || profile.mtp_p_min < 0.0 ||
            profile.mtp_p_min > 1.0 || profile.mtp_threads < 0 || profile.mtp_threads > 128) {
        throw std::runtime_error("invalid MTP profile");
    }
    if (profile.image_max_tokens != 0 && (profile.image_max_tokens < 16 || profile.image_max_tokens > 16384)) {
        throw std::runtime_error("invalid image token limit");
    }
}

void validate_model_id(const std::string & model) {
    if (model.empty() || model == "*" || model.find(']') != std::string::npos ||
            model.find('\n') != std::string::npos || model.find('\r') != std::string::npos) {
        throw std::runtime_error("invalid model identifier");
    }
}

void validate_ini_value(const std::string & value) {
    if (value.find('\n') != std::string::npos || value.find('\r') != std::string::npos) {
        throw std::runtime_error("profile paths cannot contain line breaks");
    }
}

void write_profile(std::ostream & output, const model_profile & profile) {
    validate_ini_value(profile.mtp_model);
    validate_ini_value(profile.chat_template_file);
    output << "n-gpu-layers = " << profile.gpu_layers << '\n';
    if (!profile.chat_template_file.empty()) output << "chat-template-file = " << profile.chat_template_file << '\n';
    if (profile.gpu_expert_cache_mib > 0) output << "moe-cache-mib = " << profile.gpu_expert_cache_mib << '\n';
    output << "ctx-size = " << profile.ctx_size << '\n';
    output << "batch-size = " << profile.batch_size << '\n';
    output << "ubatch-size = " << profile.ubatch_size << '\n';
    output << "parallel = " << profile.parallel << '\n';
    output << "ctx-checkpoints = " << profile.ctx_checkpoints << '\n';
    output << "cache-ram = " << profile.cache_ram_mib << '\n';
    output << "cache-reuse = " << profile.cache_reuse << '\n';
    output << "cache-type-k = " << profile.cache_type_k << '\n';
    output << "cache-type-v = " << profile.cache_type_v << '\n';
    output << "context-shift = " << (profile.context_shift ? "true" : "false") << '\n';
    if (profile.reasoning == "default") {
        output << "reasoning = auto\n";
    } else if (profile.reasoning == "off") {
        output << "reasoning = off\n";
    } else {
        output << "reasoning = on\n";
        output << "reasoning-effort = " << profile.reasoning << '\n';
        if (profile.reasoning == "low") output << "reasoning-budget = 512\n";
        if (profile.reasoning == "medium") output << "reasoning-budget = 2048\n";
        if (profile.reasoning == "high") output << "reasoning-budget = 8192\n";
        if (profile.reasoning == "max") output << "reasoning-budget = -1\n";
    }
    output << "moe-paging = " << profile.mode << '\n';
    if (profile.cache > 0) {
        output << "moe-paging-cache-mib = " << profile.cache << '\n';
    }
    if (profile.slots > 0) {
        output << "moe-slots = " << profile.slots << '\n';
    }
    output << "moe-io-threads = " << profile.io_threads << '\n';
    output << "moe-ple-cache-mib = " << profile.ple_cache_mib << '\n';
    output << "moe-io-mode = " << profile.io_mode << '\n';
    output << "moe-cache-policy = " << profile.cache_policy << '\n';
    output << "moe-overlap = " << profile.overlap << '\n';
    output << "moe-prefetch = " << profile.prefetch << '\n';
    output << "moe-paged-layers = " << profile.paged_layers << '\n';
    output << "moe-dense-residency = " <<
        (profile.mode == "off" && profile.dense_residency == "auto" ? "resident" : profile.dense_residency) << '\n';
    if (profile.inference_threads > 0) {
        output << "threads = " << profile.inference_threads << '\n';
        output << "threads-batch = " << profile.inference_threads << '\n';
    }
    if (profile.cpu_repack == "on") {
        output << "repack = true\n";
    } else if (profile.cpu_repack == "off") {
        output << "repack = false\n";
    }
    const auto speculation = speculative_types(profile);
    output << "spec-type = " << speculation << '\n';
    const std::string methods = "," + speculation + ",";
    for (const auto & option : ngram_options) {
        const auto key = ngram_key(option);
        if (profile.ngram_options.contains(key) && methods.find(std::string(",") + option.method + ",") != std::string::npos) {
            output << "spec-" << key << " = " << profile.ngram_options.at(key).get<int>() << '\n';
        }
    }
    if (speculation != "none") {
        if (speculation.find("draft-") != std::string::npos && !profile.mtp_model.empty()) {
            output << "model-draft = " << profile.mtp_model << '\n';
        }
        if (speculation.find("draft-mtp") != std::string::npos) {
            output << "moe-draft-cache-mib = " << profile.mtp_cache_mib << '\n';
        }
        output << "spec-draft-n-max = " << profile.mtp_draft_tokens << '\n';
        output << "spec-draft-n-min = " << profile.mtp_min_tokens << '\n';
        output << "spec-draft-p-min = " << profile.mtp_p_min << '\n';
        output << "spec-draft-backend-sampling = " << (profile.mtp_backend_sampling ? "true" : "false") << '\n';
        if (profile.mtp_threads > 0) {
            output << "spec-draft-threads = " << profile.mtp_threads << '\n';
        }
    }
}

model_profile resolved_profile(const app_state & state, const std::string & model);

json recipe_locked(const app_state & state, const std::string & model) {
    json recipe = profile_json(state.default_profile);
    const auto found = state.overrides.find(model);
    if (found != state.overrides.end()) recipe.update(found->second);
    return recipe;
}

std::string canonical_model(const app_state & state, const std::string & id) {
    for (const auto & model : state.library) if (model["id"] == id) return id;
    for (const auto & model : state.library) {
        for (const auto & alias : model.value("legacy_ids", json::array())) {
            if (alias == id) return model["id"].get<std::string>();
        }
    }
    return id;
}

bool model_files_present(const json & model) {
    std::error_code error;
    if (!std::filesystem::is_regular_file(native_path(model["path"].get<std::string>()), error) || error) return false;
    for (const auto & file : model.value("files", json::array())) {
        if (!std::filesystem::is_regular_file(native_path(file.get<std::string>()), error) || error) return false;
    }
    return true;
}

void write_preset_locked(app_state & state) {
    std::ostringstream output;
    output << "# Generated by Spark Edge. Edit model settings in the app.\n\n[*]\n";
    write_profile(output, state.default_profile);
    if (state.applied_router.prompt_disk_cache) {
        const auto folder = utf8_path(state.data_directory / "prompt-cache");
        validate_ini_value(folder);
        output << "prompt-cache-disk = " << folder << '\n';
        output << "prompt-cache-disk-mib = " << state.applied_router.prompt_disk_cache_gib * 1024 << '\n';
        output << "stop-timeout = " << prompt_disk_stop_timeout << '\n';
    }
#if defined(_WIN32)
    const sparkmoe::engine_packages engines(state.data_directory / "engines");
    std::map<std::string, std::string> workers;
    const auto installed = engines.installed();
    const bool router_can_fallback = engines.supports_worker_fallback(state.engine_id);
    const auto bundled = utf8_path(executable_directory() / L"llama-server.exe");
    const auto resolve_engine = [&](const std::string & id) -> const std::string & {
        auto [entry, first] = workers.try_emplace(id);
        if (first) {
            try {
                entry->second = utf8_path(engines.executable(id));
                validate_ini_value(entry->second);
            } catch (const std::exception & error) {
                entry->second.clear();
                append_log(state, std::string("Cannot use engine ") + id + ": " + error.what());
            }
        }
        return entry->second;
    };
#endif
    for (const auto & model : state.library) {
        if (model.contains("error") || sparkmoe::is_draft_model(model) || !model_files_present(model)) continue;
        const auto id = model["id"].get<std::string>();
        validate_model_id(id);
        const auto path = model["path"].get<std::string>();
        validate_ini_value(path);
        output << "\n[" << id << "]\nmodel = " << path << '\n';
        std::string aliases;
        for (const auto & alias : model.value("legacy_ids", json::array())) {
            const auto value = alias.get<std::string>();
            validate_ini_value(value);
            if (value != id && value.find(',') == std::string::npos && canonical_model(state, value) == id) {
                if (!aliases.empty()) aliases += ',';
                aliases += value;
            }
        }
        if (!aliases.empty()) output << "alias = " << aliases << '\n';
        const auto applied = state.applied_profiles.find(id);
        const auto profile = applied == state.applied_profiles.end() ? resolved_profile(state, id) : applied->second;
        const auto projector = model.value("mmproj", std::string());
        if (!projector.empty() && profile.vision) {
            validate_ini_value(projector);
            output << "mmproj = " << projector << '\n';
            if (profile.image_max_tokens > 0) output << "image-max-tokens = " << profile.image_max_tokens << '\n';
        }
        write_profile(output, profile);
#if defined(_WIN32)
        std::string primary = state.engine_id;
        if (!profile.worker_engine.empty()) {
            const auto & worker = resolve_engine(profile.worker_engine);
            if (!worker.empty()) {
                output << "spark-edge-engine = " << worker << '\n';
                primary = profile.worker_engine;
            }
        }
        if (router_can_fallback && !primary.empty()) {
            const auto backend = primary.substr(0, primary.find('-'));
            std::string fallbacks;
            for (const auto & row : installed) {
                const auto alternate = row.at("id").get<std::string>();
                if (alternate == primary || row.at("backend") != backend) continue;
                const auto & path = resolve_engine(alternate);
                if (path.empty()) continue;
                fallbacks = path + '|';
                break;
            }
            validate_ini_value(bundled);
            output << "spark-edge-engine-fallback = " << fallbacks << bundled << '\n';
        }
#endif
    }
    sparkmoe::atomic_write(state.preset_path, output.str(), false);
}

void save_config_locked(app_state & state) {
    if (state.configuration_read_only) throw std::runtime_error("These settings require a newer Spark Edge version. Install that version before saving changes.");
    const json root = {
        {"version", 2},
        {"defaults_revision", defaults_revision},
        {"revision", state.revision},
        {"router", router_config_json(state.router)},
        {"default_profile", profile_json(state.default_profile)},
        {"profiles", state.overrides},
        {"profile_revisions", state.profile_revisions},
        {"library", state.library},
        {"removed_paths", state.removed_paths},
        {"application", state.application},
        {"ui", state.ui},
    };
    sparkmoe::atomic_write(state.config_path, root.dump(2) + '\n');
}

// Saved settings can hold every field, so values left at an old default are dropped and the new default applies.
void migrate_defaults(json & profile, int saved_revision) {
    if (!profile.is_object()) return;
    // each old default, with the defaults revision that replaced it
    const std::tuple<int, const char *, json> old_defaults[] = {
        {2, "ctx_checkpoints", 4}, {2, "cache_ram_mib", 0}, {2, "context_shift", true}, {3, "cache_policy", "lru"},
        {4, "ubatch_size", 128}};
    for (const auto & [revision, key, value] : old_defaults) {
        if (saved_revision < revision && profile.contains(key) && profile[key] == value) profile.erase(key);
    }
}

void load_config(app_state & state) {
    if (!std::filesystem::exists(state.config_path)) {
        std::lock_guard<std::mutex> lock(state.mutex);
        save_config_locked(state);
        return;
    }
    std::ifstream input(state.config_path, std::ios::binary);
    if (!input) {
        throw std::runtime_error("cannot read the Spark Edge configuration");
    }
    const json root = json::parse(input);
    const int version = root.value("version", 1);
    if (version > 2) throw std::runtime_error("Settings were created by a newer Spark Edge version.");
    router_config router = router_config_from_json(root.value("router", json::object()), state.router);
    const int saved_revision = root.value("defaults_revision", 0);
    json saved_default = root.value("default_profile", json::object());
    migrate_defaults(saved_default, saved_revision);
    model_profile default_profile = profile_from_json(saved_default, state.default_profile);
    // The default microbatch grew to 512 in revision 4. A smaller saved batch caps it, so the saved settings stay valid.
    const auto cap_microbatch = [&](model_profile & profile) {
        if (saved_revision >= 4 || profile.ubatch_size <= profile.batch_size || profile.batch_size < 1) return false;
        profile.ubatch_size = profile.batch_size;
        return true;
    };
    cap_microbatch(default_profile);
    if (version == 1) {
        default_profile.context_mode = "manual";
        default_profile.memory_mode = "manual";
    }
    std::map<std::string, json> profiles;
    const json saved_profiles = root.value("profiles", json::object());
    if (!saved_profiles.is_object()) {
        throw std::runtime_error("saved model profiles are invalid");
    }
    if (environment_manager_port() || router.manager_port < 1024 || router.manager_port > 65535) router.manager_port = manager_port();
    if (router.port != 0 && (router.port < 1024 || router.port > 65535 || router.port == router.manager_port)) throw std::runtime_error("Invalid saved server port.");
    validate_profile(default_profile, false);
    for (const auto & item : saved_profiles.items()) {
        validate_model_id(item.key());
        json saved = item.value();
        migrate_defaults(saved, saved_revision);
        model_profile profile = profile_from_json(saved, default_profile);
        if (cap_microbatch(profile)) saved["ubatch_size"] = profile.ubatch_size;
        validate_profile(profile, false);
        profiles[item.key()] = version == 1 ? profile_json(profile) : saved;
    }
    std::lock_guard<std::mutex> lock(state.mutex);
    state.router = router;
    state.default_profile = default_profile;
    state.overrides = std::move(profiles);
    state.library = root.value("library", json::array());
    state.application.update(root.value("application", json::object()));
    const json saved_ui = root.value("ui", json::object());
    state.ui = saved_ui.is_object() ? saved_ui : json::object();
    state.background_mode = state.application.value("background_mode", false);
    state.hebrew = state.application.value("locale", "he") == std::string("he");
    state.keepalive_seconds = state.application.value("keepalive_seconds", 30);
    state.power_saving_on_battery = state.application.value("power_saving_on_battery", false);
    state.revision = root.value("revision", uint64_t(1));
    state.profile_revisions = root.value("profile_revisions", std::map<std::string, uint64_t>());
    state.removed_paths = root.value("removed_paths", std::unordered_set<std::string>());
    if (version == 1) std::filesystem::copy_file(state.config_path, state.data_directory / "config-v1-backup.json", std::filesystem::copy_options::skip_existing);
}

json recommendation_json() {
    uint64_t total_mib = 0;
    uint64_t available_mib = 0;
    uint32_t cpu_threads = 1;
#if defined(_WIN32)
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    if (GlobalMemoryStatusEx(&memory)) {
        total_mib = memory.ullTotalPhys / (1024ULL * 1024ULL);
        available_mib = memory.ullAvailPhys / (1024ULL * 1024ULL);
    }
    cpu_threads = std::max<DWORD>(1, GetActiveProcessorCount(ALL_PROCESSOR_GROUPS));
#else
    const long pages = sysconf(_SC_PHYS_PAGES);
    const long page_size = sysconf(_SC_PAGE_SIZE);
    if (pages > 0 && page_size > 0) {
        total_mib = static_cast<uint64_t>(pages) * static_cast<uint64_t>(page_size) / (1024ULL * 1024ULL);
    }
    const long available_pages = sysconf(_SC_AVPHYS_PAGES);
    if (available_pages > 0 && page_size > 0) {
        available_mib = static_cast<uint64_t>(available_pages) * static_cast<uint64_t>(page_size) / (1024ULL * 1024ULL);
    }
    const long online = sysconf(_SC_NPROCESSORS_ONLN);
    cpu_threads = online > 0 ? static_cast<uint32_t>(online) : 1;
#endif
    const uint64_t cache_mib = total_mib <= 8192 ? 1024 : total_mib <= 16384 ? 1536 :
        total_mib <= 32768 ? 4096 : std::min<uint64_t>(8192, total_mib / 8);
    const uint64_t ctx_size = total_mib <= 8192 ? 4096 : total_mib <= 16384 ? 8192 :
        total_mib <= 32768 ? 16384 : 32768;
    return {
        {"total_ram_mib", total_mib},
        {"available_ram_mib", available_mib},
        {"used_ram_mib", total_mib > available_mib ? total_mib - available_mib : 0},
        {"cpu_threads", cpu_threads},
        {"cache_mib", cache_mib},
        {"io_threads", std::max<uint32_t>(1, std::min<uint32_t>(4, cpu_threads / 4))},
        {"ctx_size", ctx_size},
        {"batch_size", 1024},
        {"ubatch_size", 512},
        {"reason", "Keeps RAM headroom. A paged model reads each expert once per microbatch, so a large microbatch reads less from the SSD."},
    };
}

void configure_initial_recommendation(app_state & state) {
    const json recommendation = recommendation_json();
    state.default_profile.cache = recommendation["cache_mib"].get<int>();
    state.default_profile.io_threads = recommendation["io_threads"].get<int>();
    state.default_profile.ctx_size = recommendation["ctx_size"].get<int>();
    state.default_profile.batch_size = recommendation["batch_size"].get<int>();
    state.default_profile.ubatch_size = recommendation["ubatch_size"].get<int>();
}

// llama-fit-params of the bundled engine. Engine packages share its llama.cpp version, so its CPU measurement holds for them.
std::filesystem::path measurement_tool() {
#if defined(_WIN32)
    return executable_directory() / L"llama-fit-params.exe";
#else
    return executable_directory() / "llama-fit-params";
#endif
}

sparkmoe::memory_measurement_request measurement_request(const std::string & model_path, const model_profile & profile) {
    sparkmoe::memory_measurement_request request;
    request.tool = measurement_tool();
    request.model = native_path(model_path);
    request.cache_type_k = profile.cache_type_k;
    request.cache_type_v = profile.cache_type_v;
    request.batch_size = profile.batch_size;
    request.ubatch_size = profile.ubatch_size;
    return request;
}

// The measurement that the memory plan of a model with its saved settings uses. Nullopt for models that cannot load.
std::optional<sparkmoe::memory_measurement_request> measurement_request_locked(const app_state & state, const std::string & id) {
    for (const auto & model : state.library) {
        if (model["id"] != id) continue;
        if (model.contains("error") || sparkmoe::is_draft_model(model) || !model_files_present(model)) return std::nullopt;
        return measurement_request(model["path"].get<std::string>(), profile_from_json(recipe_locked(state, id), state.default_profile));
    }
    return std::nullopt;
}

// Measures a model unless a result is cached. The first time takes about two seconds: call without state.mutex.
void measure_model(app_state & state, const std::string & id) {
    std::optional<sparkmoe::memory_measurement_request> request;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        request = measurement_request_locked(state, id);
    }
    if (request && state.measurements) state.measurements->measure(*request);
}

// Measures the first model without a cached result. False when every model is measured.
bool measure_next_model(app_state & state) {
    std::optional<sparkmoe::memory_measurement_request> next;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!state.measurements) return false;
        for (const auto & model : state.library) {
            const auto request = measurement_request_locked(state, model["id"].get<std::string>());
            if (request && !state.measurements->known(*request)) {
                next = request;
                break;
            }
        }
    }
    if (!next) return false;
    state.measurements->measure(*next);
    return true;
}

json model_recommendation(const app_state & state, const std::string & id, const model_profile & profile);

// The memory that the background model takes when it loads with its plan. Other plans keep it free while the background model is not loaded.
uint64_t background_reserve_mib(const app_state & state, const std::string & id) {
    const auto & helper = state.router.background_model;
    if (helper.empty() || helper == id || state.loaded_models.count(helper)) return 0;
    const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == helper; });
    if (model == state.library.end() || model->contains("error") || !model_files_present(*model)) return 0;
    const auto profile = resolved_profile(state, helper);
    const json plan = model_recommendation(state, helper, profile);
    return plan["resident_mib"].get<uint64_t>() + plan["expert_mib"].get<uint64_t>() + plan["compute_mib"].get<uint64_t>() +
        plan["estimated_kv_mib"].get<uint64_t>() + static_cast<uint64_t>(profile.ctx_checkpoints) * plan["checkpoint_mib"].get<uint64_t>() +
        static_cast<uint64_t>(std::max(0, profile.cache_ram_mib));
}

// The memory plan of a model: context, expert cache, prompt cache and checkpoints. It uses a measurement of the model when one is cached, and an estimate from metadata otherwise.
json model_recommendation(const app_state & state, const std::string & id, const model_profile & profile) {
    constexpr uint64_t mib = 1048576;
    json result = recommendation_json();
    json metadata = json::object();
    std::string path;
    std::string projector;
    for (const auto & model : state.library) {
        if (model["id"] != id) continue;
        metadata = model.value("metadata", json::object());
        path = model.value("path", std::string());
        projector = model.value("mmproj", std::string());
    }
    // The mmproj loads whole into RAM next to the model, and only while vision is on.
    uint64_t projector_mib = 0;
    if (!projector.empty() && profile.vision) {
        std::error_code error;
        const auto bytes = std::filesystem::file_size(std::filesystem::u8path(projector), error);
        if (!error) projector_mib = (bytes + mib - 1) / mib;
    }
    const json overrides = state.overrides.count(id) ? state.overrides.at(id) : json::object();
    auto number = [&](const char * key, uint64_t fallback = 0) -> uint64_t {
        return metadata.contains(key) && metadata[key].is_number_integer() && metadata[key].get<int64_t>() > 0 ? metadata[key].get<uint64_t>() : fallback;
    };
    const uint64_t total = result["total_ram_mib"].get<uint64_t>();
    const uint64_t available = result["available_ram_mib"].get<uint64_t>();
    const uint64_t reserve = std::max<uint64_t>(1024, total / 8);
    const uint64_t background_reserve = background_reserve_mib(state, id);
    const uint64_t budget = available > reserve + background_reserve ? available - reserve - background_reserve : 0;
    // Background requests are short: the background model gets a small context and no prompt cache.
    const bool background = !state.router.background_model.empty() && state.router.background_model == id;
    // a table that the engine streams from disk (the qwen4exp per-layer embeddings) takes only its row cache
    const uint64_t resident = number("resident_bytes") / mib + (number("streamed_bytes") ? static_cast<uint64_t>(profile.ple_cache_mib) : 0) + projector_mib;
    const uint64_t experts = (number("expert_bytes") + mib - 1) / mib;
    const uint64_t trained = number("context_length", 4096);
    const bool has_weights = metadata.contains("expert_bytes") && metadata.contains("resident_bytes");
    const auto measured = path.empty() || !state.measurements ? std::nullopt : state.measurements->find(measurement_request(path, profile));
    uint64_t kv_per_token = 0;
    uint64_t state_mib = 0;
    // the compute buffers at the microbatch of the saved settings, and the runtime overhead
    uint64_t buffers = 256;
    if (measured) {
        kv_per_token = measured->kv_bytes_per_token;
        state_mib = (measured->state_bytes + mib - 1) / mib;
        buffers = (measured->compute_bytes + mib - 1) / mib;
    } else {
        const uint64_t layers = number("block_count", 32);
        const uint64_t heads = number("attention.head_count", 32);
        const uint64_t kv_heads = number("attention.head_count_kv", heads);
        const uint64_t dimension = number("embedding_length", 4096) / std::max<uint64_t>(1, heads);
        kv_per_token = 2 * layers * kv_heads * (number("attention.key_length", dimension) + number("attention.value_length", dimension));
    }
    const uint64_t compute = buffers + 256;
    // The expert cache keeps at least twice the experts that one token reads, so lending memory never makes it thrash.
    // With little memory it still gets this floor: the engine does not load with less, and a slow model is better than one that fails.
    const uint64_t expert_count = number("expert_count");
    const uint64_t expert_used = number("expert_used_count");
    const uint64_t expert_floor = std::min(experts, std::max<uint64_t>(512,
        expert_count && expert_used ? 2 * experts * expert_used / expert_count : experts / 16));
    // memory for the context, the experts and the prompt cache
    uint64_t free = budget > resident + compute ? budget - resident - compute : 0;
    const uint64_t full_free = free > experts ? free - experts : 0;
    // A checkpoint copies the fixed state. In automatic memory mode checkpoints get at most an eighth of the free memory, and at least the two that each request makes.
    uint64_t checkpoints = static_cast<uint64_t>(profile.ctx_checkpoints);
    if (profile.memory_mode == "auto" && !overrides.contains("ctx_checkpoints") && state_mib > 0) {
        checkpoints = std::min<uint64_t>(checkpoints, std::max<uint64_t>(2, free / 8 / state_mib));
    }
    const uint64_t checkpoint_mib = checkpoints * state_mib;
    const auto kv_mib = [&](uint64_t context) { return (context * kv_per_token + mib - 1) / mib + state_mib; };
    // a saved prompt holds its context and its checkpoints
    const auto copy_mib = [&](uint64_t context) { return kv_mib(context) + checkpoint_mib; };
    // the running context, plus one saved copy when the prompt cache cannot borrow from the expert cache
    const auto context_mib = [&](uint64_t context, bool with_copy) {
        return kv_mib(context) + checkpoint_mib + (with_copy ? copy_mib(context) : 0);
    };
    const auto largest = [&](uint64_t start, const std::function<bool(uint64_t)> & fits) {
        uint64_t context = std::min(start, trained);
        while (context > 4096 && !fits(context)) context = std::max<uint64_t>(4096, context / 2);
        return context;
    };
    // only the hybrid expert cache can shrink while the model runs
    const bool shared = profile.cache_policy == "hybrid";
    bool fits_in_ram = profile.mode == "os" || profile.mode == "off";
    if (profile.mode == "auto" && profile.slots == 0 && has_weights) {
        fits_in_ram = experts == 0 || context_mib(std::min<uint64_t>(32768, trained), true) <= full_free;
    }
    // A paged model reads each expert that a microbatch uses once, so a larger microbatch reads less from the disk per token.
    // The hybrid cache lets the active layer use all of its experts, so the engine keeps this microbatch. The lru cache cuts it to its slots.
    // A model in RAM also processes a prompt faster in large microbatches, while their compute buffers fit.
    const uint64_t ubatch = !fits_in_ram ? (shared ? 512 : std::min<uint64_t>(128, std::max<uint64_t>(2, free / 64))) :
        std::min<uint64_t>(512, std::max<uint64_t>(2, free / 16));
    // The compute buffers grow at most in proportion to the microbatch. resolved_profile applies the planned microbatch only in these modes.
    const uint64_t saved_ubatch = static_cast<uint64_t>(std::max(1, profile.ubatch_size));
    const bool planned_ubatch = profile.context_mode == "auto" && profile.memory_mode == "auto" && !overrides.contains("ubatch_size");
    const uint64_t used_ubatch = planned_ubatch ? std::min<uint64_t>(ubatch, static_cast<uint64_t>(std::max(1, profile.batch_size))) : saved_ubatch;
    const uint64_t extra_compute = used_ubatch > saved_ubatch ? buffers * (used_ubatch - saved_ubatch) / saved_ubatch : 0;
    free = free > extra_compute ? free - extra_compute : 0;
    uint64_t context = 0;
    if (fits_in_ram) {
        context = largest(131072, [&](uint64_t value) { return context_mib(value, true) <= full_free; });
    } else {
        // balanced: 64K while the context takes at most half of the free memory, 32K otherwise, and less only to keep the expert floor
        context = largest(65536, [&](uint64_t value) { return value <= 32768 || context_mib(value, !shared) <= free / 2; });
        context = largest(context, [&](uint64_t value) { return context_mib(value, !shared) + expert_floor <= free; });
    }
    if (background) context = std::min<uint64_t>(context, 16384);
    const uint64_t loaded_context = profile.context_mode == "auto" ? context : profile.ctx_size > 0 ? static_cast<uint64_t>(profile.ctx_size) : trained;
    const uint64_t kv = kv_mib(loaded_context);
    const uint64_t copy = copy_mib(loaded_context);
    const uint64_t room = fits_in_ram ? full_free : free;
    const uint64_t left = room > kv + checkpoint_mib ? room - kv - checkpoint_mib : 0;
    uint64_t cache = 0;
    uint64_t prompt_cache = 0;
    if (fits_in_ram) {
        // no expert cache to share: the prompt cache takes what is left, up to the upstream default or one saved context
        prompt_cache = std::min<uint64_t>(std::max<uint64_t>(8192, copy), left);
        cache = std::max<uint64_t>(64, std::min<uint64_t>(8192, left));
    } else if (shared) {
        // The expert cache lends the prompt cache its memory while saved prompts need it (sparkmoe_share_prompt_cache), and holds it otherwise.
        prompt_cache = std::min<uint64_t>(std::max<uint64_t>(8192, copy), left > expert_floor ? left - expert_floor : 0);
        cache = std::max<uint64_t>({64, expert_floor, std::min<uint64_t>(left, 8192 + prompt_cache)});
    } else {
        // the lru expert cache cannot shrink, so the prompt cache gets a fixed slice of at least one saved context
        cache = std::max<uint64_t>({64, expert_floor, std::min<uint64_t>(8192, left > copy ? left - copy : 0)});
        prompt_cache = std::min<uint64_t>(std::max<uint64_t>(8192, copy), left > cache ? left - cache : 0);
    }
    if (background) prompt_cache = 0;
    const bool enough = fits_in_ram ? kv + checkpoint_mib <= full_free : kv + checkpoint_mib + expert_floor <= free;
    result["ctx_size"] = context;
    result["cache_mib"] = cache;
    result["prompt_cache_mib"] = prompt_cache;
    result["prompt_cache_shared"] = shared && !fits_in_ram;
    result["ctx_checkpoints"] = checkpoints;
    result["checkpoint_mib"] = state_mib;
    result["estimated_kv_mib"] = kv;
    result["resident_mib"] = resident;
    result["expert_mib"] = experts;
    result["expert_floor_mib"] = expert_floor;
    result["kv_bytes_per_token"] = kv_per_token;
    result["compute_mib"] = compute + extra_compute;
    result["memory_budget_mib"] = budget;
    result["has_weight_estimate"] = has_weights;
    result["fits_in_ram"] = fits_in_ram;
    result["agent_ready"] = loaded_context >= 32768;
    result["headroom_mib"] = reserve;
    result["background_model"] = background;
    result["background_reserve_mib"] = background_reserve;
    result["memory_source"] = measured ? "measured" : "estimated";
    result["estimate"] = !measured;
    result["memory_fit"] = !enough ? "limited" : measured ? "measured" : "estimated";
    result["reason"] = !enough ? "Available memory is limited. A smaller model or context may be needed." :
        measured ? "Based on a memory measurement of this model and the available memory." : "Based on model metadata and available memory.";
    result["supports_reasoning"] = metadata.value("supports_reasoning", json(nullptr));
    result["supports_mtp"] = metadata.value("supports_mtp", json(false));
    result["supports_vision"] = !projector.empty();
    result["projector_mib"] = projector_mib;
    result["ubatch_size"] = ubatch;
    return result;
}

model_profile resolved_profile(const app_state & state, const std::string & id) {
    model_profile profile = profile_from_json(recipe_locked(state, id), state.default_profile);
    const json recommendation = model_recommendation(state, id, profile);
    const json overrides = state.overrides.count(id) ? state.overrides.at(id) : json::object();
    if (profile.context_mode == "auto") profile.ctx_size = recommendation["ctx_size"].get<int>();
    if (profile.memory_mode == "auto") {
        profile.cache = recommendation["cache_mib"].get<int>();
        // a value the user set for this model wins
        if (!overrides.contains("cache_ram_mib")) profile.cache_ram_mib = recommendation["prompt_cache_mib"].get<int>();
        if (!overrides.contains("ctx_checkpoints")) profile.ctx_checkpoints = recommendation["ctx_checkpoints"].get<int>();
    }
    if (profile.mode == "auto" && recommendation["fits_in_ram"].get<bool>()) profile.mode = "os";
    if (profile.context_mode == "auto" && profile.memory_mode == "auto" && !overrides.contains("ubatch_size")) {
        profile.ubatch_size = std::min(profile.batch_size, recommendation["ubatch_size"].get<int>());
    }
    profile.memory_measured = recommendation["memory_source"] == "measured";
    return profile;
}

json model_profile_response(app_state & state, const std::string & requested) {
    const std::string id = canonical_model(state, requested);
    const auto recipe = recipe_locked(state, id);
    const auto applied = state.applied_recipes.find(id);
    return {{"model", id}, {"is_override", state.overrides.count(id) != 0}, {"profile", recipe},
        {"revision", state.profile_revisions[id]}, {"recommendation", model_recommendation(state, id, profile_from_json(recipe, state.default_profile))},
        {"applied_profile", state.applied_profiles.count(id) ? profile_json(state.applied_profiles.at(id)) : json(nullptr)},
        {"pending", applied != state.applied_recipes.end() && applied->second != recipe}};
}

void merge_library_locked(app_state & state, const json & discovered, bool explicit_import = false) {
    const auto previous_library = state.library;
    const auto previous_overrides = state.overrides;
    const auto previous_removed = state.removed_paths;
    for (auto entry : discovered) {
        const auto path = entry["path"].get<std::string>();
        entry["missing"] = false;
        if (explicit_import) state.removed_paths.erase(path);
        if (state.removed_paths.count(path)) continue;
        auto existing = std::find_if(state.library.begin(), state.library.end(), [&](const json & model) { return model["path"] == path; });
        if (existing != state.library.end()) {
            entry["id"] = (*existing)["id"];
            entry["display_name"] = (*existing)["display_name"];
            entry["favorite"] = (*existing)["favorite"];
            for (const auto & alias : (*existing)["legacy_ids"]) {
                if (std::find(entry["legacy_ids"].begin(), entry["legacy_ids"].end(), alias) == entry["legacy_ids"].end()) entry["legacy_ids"].push_back(alias);
            }
            *existing = entry;
        } else {
            const auto stem = entry["id"].get<std::string>();
            std::string id = stem;
            for (int suffix = 2; std::any_of(state.library.begin(), state.library.end(), [&](const json & model) { return model["id"] == id; }); ++suffix) id = stem + "-" + std::to_string(suffix);
            entry["id"] = id;
            state.library.push_back(entry);
        }
        const auto id = entry["id"].get<std::string>();
        if (!state.overrides.count(id)) {
            for (const auto & alias : entry["legacy_ids"]) {
                const auto found = state.overrides.find(alias.get<std::string>());
                if (found != state.overrides.end()) {
                    state.overrides[id] = found->second;
                    if (found->first != id) state.overrides.erase(found);
                    break;
                }
            }
        }
    }
    if (state.library == previous_library && state.overrides == previous_overrides && state.removed_paths == previous_removed) return;
    ++state.revision;
    try {
        save_config_locked(state);
        ++state.catalog_revision;
    }
    catch (...) {
        state.library = previous_library;
        state.overrides = previous_overrides;
        state.removed_paths = previous_removed;
        --state.revision;
        throw;
    }
}

json library_response_locked(app_state & state) {
    auto models = state.library;
    for (auto & model : models) {
        const bool present = model_files_present(model);
        model["available"] = present && !model.contains("error");
        model["missing"] = !present;
        model["draft_only"] = sparkmoe::is_draft_model(model);
        // When a request last used the model in this session, in Unix milliseconds; 0 = not yet.
        const auto used = state.model_last_used.find(model["id"].get<std::string>());
        model["last_used"] = used == state.model_last_used.end() ? 0 : used->second;
    }
    return {{"models", models}, {"revision", state.revision}, {"catalog_revision", state.catalog_revision}};
}

void apply_all_locked(app_state & state) {
    state.applied_router = state.router;
    for (const auto & model : state.library) {
        const auto id = model["id"].get<std::string>();
        state.applied_profiles[id] = resolved_profile(state, id);
        state.applied_recipes[id] = recipe_locked(state, id);
    }
    write_preset_locked(state);
}

std::vector<std::string> router_arguments(const app_state & state) {
    // 0 is no limit. The manager keeps the other models at the user's limit (make_room).
    const int models_max = state.router.models_max > 0 && !state.router.background_model.empty() ? state.router.models_max + 1 : state.router.models_max;
    std::vector<std::string> arguments = {
        "--host", "127.0.0.1",
        "--port", std::to_string(state.applied_router.port),
        "--models-preset", utf8_path(state.preset_path),
        "--models-max", std::to_string(models_max),
        state.router.models_autoload ? "--models-autoload" : "--no-models-autoload",
        "--timeout", std::to_string(generation_timeout_seconds),
        "--metrics",
        "--log-colors", "off",
        "--log-timestamps",
    };
    return arguments;
}

void join_log_thread_locked(app_state & state) {
    if (state.log_thread.joinable()) {
        state.log_thread.join();
    }
}

bool process_running_locked(app_state & state) {
#if defined(_WIN32)
    if (!state.process) {
        return false;
    }
    DWORD code = 0;
    if (GetExitCodeProcess(state.process, &code) && code == STILL_ACTIVE) {
        return true;
    }
    if (code != STILL_ACTIVE) {
        state.last_exit_code = static_cast<int>(code);
        state.has_exit_code = true;
    }
    CloseHandle(state.process);
    state.process = nullptr;
    state.pid = 0;
    if (state.job) {
        CloseHandle(state.job);
        state.job = nullptr;
    }
#else
    if (state.pid <= 0) {
        return false;
    }
    int status = 0;
    const pid_t result = waitpid(state.pid, &status, WNOHANG);
    if (result == 0) {
        return true;
    }
    if (result == state.pid) {
        state.last_exit_code = WIFEXITED(status) ? WEXITSTATUS(status) : 128;
        state.has_exit_code = true;
    }
    state.pid = -1;
#endif
    join_log_thread_locked(state);
    return false;
}

void begin_log_session_locked(app_state & state) {
    const std::string stem = "session-" + timestamp_string(true);
    state.log_session = stem + ".log";
    for (int suffix = 1; std::filesystem::exists(state.logs_directory / state.log_session); ++suffix) {
        state.log_session = stem + "-" + std::to_string(suffix) + ".log";
    }
    state.log_path = state.logs_directory / state.log_session;
    std::ofstream output(state.log_path, std::ios::binary | std::ios::trunc);
    if (!output) {
        throw std::runtime_error("cannot create the Spark Edge session log");
    }
    output << '[' << timestamp_string(false) << "] Spark Edge " << SPARKMOE_VERSION << " session started\n";
}

void start_router_locked(app_state & state) {
    if (process_running_locked(state)) {
        throw std::runtime_error("the llama.cpp router is already running");
    }
    validate_router_config(state.router);
    validate_profile(state.default_profile);
    const int last_port = state.automatic_port ? state.applied_router.port : 0;
    apply_all_locked(state);
    state.automatic_port = state.router.port == 0;
    if (state.automatic_port) {
        // The same port again while it is free, so open pages of the model server stay valid.
        state.applied_router.port = last_port && last_port != manager_port() && port_free(last_port) ? last_port : any_free_port();
    }
    begin_log_session_locked(state);
    state.last_error.clear();
    state.has_exit_code = false;
    const std::vector<std::string> arguments = router_arguments(state);

#if defined(_WIN32)
    const std::filesystem::path executable = state.engine_id.empty()
        ? executable_directory() / L"llama-server.exe"
        : sparkmoe::engine_packages(state.data_directory / "engines").executable(state.engine_id);
    if (!std::filesystem::is_regular_file(executable)) {
        throw std::runtime_error("llama-server.exe is not next to SparkMoE.exe");
    }
    SECURITY_ATTRIBUTES security{};
    security.nLength = sizeof(security);
    security.bInheritHandle = TRUE;
    HANDLE read_pipe = nullptr;
    HANDLE write_pipe = nullptr;
    if (!CreatePipe(&read_pipe, &write_pipe, &security, 0) ||
            !SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0)) {
        if (read_pipe) CloseHandle(read_pipe);
        if (write_pipe) CloseHandle(write_pipe);
        throw std::runtime_error("cannot create the server log pipe");
    }
    HANDLE null_input = CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
        &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    std::wstring command = quote_windows_arg(executable.wstring());
    for (const auto & argument : arguments) {
        command += L" " + quote_windows_arg(utf8_to_wide(argument));
    }
    std::vector<wchar_t> mutable_command(command.begin(), command.end());
    mutable_command.push_back(L'\0');
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = null_input;
    startup.hStdOutput = write_pipe;
    startup.hStdError = write_pipe;
    PROCESS_INFORMATION process{};
    const DWORD flags = CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_SUSPENDED;
    if (!CreateProcessW(executable.c_str(), mutable_command.data(), nullptr, nullptr, TRUE,
            flags, nullptr, executable.parent_path().c_str(), &startup, &process)) {
        const DWORD error = GetLastError();
        CloseHandle(read_pipe);
        CloseHandle(write_pipe);
        if (null_input != INVALID_HANDLE_VALUE) CloseHandle(null_input);
        throw std::runtime_error("CreateProcessW failed with code " + std::to_string(error));
    }
    CloseHandle(write_pipe);
    if (null_input != INVALID_HANDLE_VALUE) CloseHandle(null_input);

    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) ||
                !AssignProcessToJobObject(job, process.hProcess)) {
            CloseHandle(job);
            job = nullptr;
        }
    }
    ResumeThread(process.hThread);
    CloseHandle(process.hThread);
    state.process = process.hProcess;
    state.job = job;
    state.pid = process.dwProcessId;
    const std::filesystem::path log_path = state.log_path;
    state.log_thread = std::thread([read_pipe, log_path]() {
        std::ofstream output(log_path, std::ios::binary | std::ios::app);
        std::vector<char> buffer(64 * 1024);
        DWORD bytes_read = 0;
        while (ReadFile(read_pipe, buffer.data(), static_cast<DWORD>(buffer.size()), &bytes_read, nullptr) && bytes_read > 0) {
            if (output) {
                output.write(buffer.data(), bytes_read);
                output.flush();
            }
        }
        CloseHandle(read_pipe);
    });
#else
    const std::filesystem::path executable = executable_directory() / "llama-server";
    int pipe_fds[2] = {-1, -1};
    if (pipe(pipe_fds) != 0) {
        throw std::runtime_error("cannot create the server log pipe");
    }
    const pid_t child = fork();
    if (child < 0) {
        close(pipe_fds[0]);
        close(pipe_fds[1]);
        throw std::runtime_error("fork failed");
    }
    if (child == 0) {
        close(pipe_fds[0]);
        dup2(pipe_fds[1], STDOUT_FILENO);
        dup2(pipe_fds[1], STDERR_FILENO);
        close(pipe_fds[1]);
        std::vector<std::string> owned;
        owned.push_back(utf8_path(executable));
        owned.insert(owned.end(), arguments.begin(), arguments.end());
        std::vector<char *> argv;
        for (auto & argument : owned) {
            argv.push_back(argument.data());
        }
        argv.push_back(nullptr);
        execv(argv[0], argv.data());
        _exit(127);
    }
    close(pipe_fds[1]);
    state.pid = child;
    const std::filesystem::path log_path = state.log_path;
    state.log_thread = std::thread([read_fd = pipe_fds[0], log_path]() {
        std::ofstream output(log_path, std::ios::binary | std::ios::app);
        std::vector<char> buffer(64 * 1024);
        ssize_t count = 0;
        while ((count = read(read_fd, buffer.data(), buffer.size())) > 0) {
            if (output) {
                output.write(buffer.data(), count);
                output.flush();
            }
        }
        close(read_fd);
    });
#endif
    state.started_at_ms = now_ms();
}

void save_conversations_before_stop(app_state & state);

void stop_router_locked(app_state & state) {
    if (!process_running_locked(state)) {
        return;
    }
#if defined(_WIN32)
    if (state.job) {
        TerminateJobObject(state.job, 0);
    } else {
        TerminateProcess(state.process, 0);
    }
    WaitForSingleObject(state.process, 5000);
    DWORD code = 0;
    if (GetExitCodeProcess(state.process, &code)) {
        state.last_exit_code = static_cast<int>(code);
        state.has_exit_code = true;
    }
    CloseHandle(state.process);
    state.process = nullptr;
    state.pid = 0;
    if (state.job) {
        CloseHandle(state.job);
        state.job = nullptr;
    }
#else
    kill(state.pid, SIGTERM);
    int status = 0;
    waitpid(state.pid, &status, 0);
    state.last_exit_code = WIFEXITED(status) ? WEXITSTATUS(status) : 128;
    state.has_exit_code = true;
    state.pid = -1;
#endif
    join_log_thread_locked(state);
    state.started_at_ms = 0;
}

bool router_ready_locked(const app_state & state) {
    httplib::Client client("127.0.0.1", state.applied_router.port);
    client.set_connection_timeout(0, 250000);
    client.set_read_timeout(0, 500000);
    const auto response = client.Get("/health");
    return response && response->status == 200;
}

#if defined(_WIN32)
// Windows slows background processes on its own (EcoQoS). Spark Edge and its model processes run at full speed, unless the user allows power saving and the computer runs on battery.
void apply_power_policy(app_state & state) {
    SYSTEM_POWER_STATUS power{};
    const bool on_battery = GetSystemPowerStatus(&power) && power.ACLineStatus == 0;
    const bool saving = on_battery && state.power_saving_on_battery;
    state.on_battery = on_battery;
    state.power_saving = saving;
    PROCESS_POWER_THROTTLING_STATE throttling{};
    throttling.Version = PROCESS_POWER_THROTTLING_CURRENT_VERSION;
    throttling.ControlMask = PROCESS_POWER_THROTTLING_EXECUTION_SPEED;
    throttling.StateMask = saving ? PROCESS_POWER_THROTTLING_EXECUTION_SPEED : 0;
    SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, &throttling, sizeof(throttling));
    std::vector<DWORD> processes;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!state.job) return;
        // the router and every model process it starts stay in its job
        std::vector<char> buffer(sizeof(JOBOBJECT_BASIC_PROCESS_ID_LIST) + 255 * sizeof(ULONG_PTR));
        auto list = reinterpret_cast<JOBOBJECT_BASIC_PROCESS_ID_LIST *>(buffer.data());
        if (!QueryInformationJobObject(state.job, JobObjectBasicProcessIdList, list, static_cast<DWORD>(buffer.size()), nullptr) &&
                GetLastError() != ERROR_MORE_DATA) {
            return;
        }
        for (DWORD i = 0; i < list->NumberOfProcessIdsInList; ++i) processes.push_back(static_cast<DWORD>(list->ProcessIdList[i]));
    }
    for (const DWORD id : processes) {
        HANDLE process = OpenProcess(PROCESS_SET_INFORMATION, FALSE, id);
        if (!process) continue;
        SetProcessInformation(process, ProcessPowerThrottling, &throttling, sizeof(throttling));
        CloseHandle(process);
    }
}
#endif

// Saved settings that the running server does not use yet.
bool settings_pending_locked(const app_state & state) {
    json saved = router_config_json(state.router), applied = router_config_json(state.applied_router);
    if (state.automatic_port) applied["port"] = 0;
    applied["manager_port"] = manager_port();
    return saved != applied;
}

json status_json(app_state & state) {
    std::lock_guard<std::mutex> lock(state.mutex);
    const bool running = process_running_locked(state);
    const bool ready = running && router_ready_locked(state);
    const std::string phase = ready ? "ready" : running ? "starting" : state.has_exit_code ? "exited" : "stopped";
    return {
        {"running", running},
        {"server_ready", ready},
        {"phase", phase},
        {"port", state.applied_router.port},
        {"revision", state.revision},
        {"catalog_revision", state.catalog_revision},
        {"pending", settings_pending_locked(state)},
        {"active_requests", state.active_requests.load()},
        {"engine", state.engine_id},
        {"upstream_commit", SPARK_EDGE_UPSTREAM},
        {"manager_port", manager_port()},
        {"started_at_ms", state.started_at_ms},
        {"last_error", state.last_error},
        {"configuration_warning", state.configuration_warning},
        {"last_exit_code", state.has_exit_code ? json(state.last_exit_code) : json(nullptr)},
        {"log_session", state.log_session},
        {"config", router_config_json(state.router)},
        {"power", {{"on_battery", state.on_battery.load()}, {"saving_on_battery", state.power_saving_on_battery.load()},
            {"saving", state.power_saving.load()}}},
#if defined(_WIN32)
        {"pid", state.pid},
#else
        {"pid", state.pid > 0 ? state.pid : 0},
#endif
    };
}

json browse_models_directory(const std::string & initial_directory, bool file = false, void * owner_window = nullptr, bool template_file = false) {
#if defined(_WIN32)
    const HRESULT initialized = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    const bool uninitialize = SUCCEEDED(initialized);
    if (FAILED(initialized) && initialized != RPC_E_CHANGED_MODE) {
        throw std::runtime_error("cannot initialize the Windows folder picker");
    }
    IFileOpenDialog * dialog = nullptr;
    HRESULT result = CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog));
    DWORD options = 0;
    if (SUCCEEDED(result)) result = dialog->GetOptions(&options);
    if (SUCCEEDED(result)) result = dialog->SetOptions(options | (file ? FOS_FILEMUSTEXIST : FOS_PICKFOLDERS) | FOS_FORCEFILESYSTEM |
        FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR | FOS_DONTADDTORECENT);
    if (SUCCEEDED(result)) result = dialog->SetTitle(template_file ? L"Choose a chat template" : file ? L"Add model" : L"Add model folder");
    if (SUCCEEDED(result)) result = dialog->SetOkButtonLabel(L"Select");
    const COMDLG_FILTERSPEC filters[] = {{L"GGUF models", L"*.gguf"}};
    const COMDLG_FILTERSPEC template_filters[] = {{L"Chat templates", L"*.jinja;*.jinja2;*.txt"}};
    if (SUCCEEDED(result) && file) result = dialog->SetFileTypes(1, template_file ? template_filters : filters);
    if (SUCCEEDED(result) && !initial_directory.empty()) {
        IShellItem * initial_item = nullptr;
        const HRESULT folder_result = SHCreateItemFromParsingName(
            utf8_to_wide(initial_directory).c_str(), nullptr, IID_PPV_ARGS(&initial_item));
        if (SUCCEEDED(folder_result)) {
            dialog->SetFolder(initial_item);
            initial_item->Release();
        }
    }
    HWND owner = static_cast<HWND>(owner_window);
    if (owner && !IsWindowVisible(owner)) owner = nullptr;
    if (SUCCEEDED(result)) result = dialog->Show(owner);
    if (result == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
        if (dialog) dialog->Release();
        if (uninitialize) CoUninitialize();
        return {{"cancelled", true}};
    }
    IShellItem * item = nullptr;
    if (SUCCEEDED(result)) result = dialog->GetResult(&item);
    PWSTR path = nullptr;
    if (SUCCEEDED(result)) result = item->GetDisplayName(SIGDN_FILESYSPATH, &path);
    const std::wstring selected = SUCCEEDED(result) && path ? path : L"";
    if (path) CoTaskMemFree(path);
    if (item) item->Release();
    if (dialog) dialog->Release();
    if (uninitialize) CoUninitialize();
    if (FAILED(result) || selected.empty()) {
        throw std::runtime_error("the selected folder does not have a local filesystem path");
    }
    return {{"cancelled", false}, {"directory", wide_to_utf8(selected)}, {"path", wide_to_utf8(selected)}};
#else
    throw std::runtime_error("native folder selection is currently available on Windows only");
#endif
}

std::filesystem::path resolve_log_session(const app_state & state, const std::string & session) {
    if (session.empty() || session.find('/') != std::string::npos || session.find('\\') != std::string::npos ||
            session.rfind("session-", 0) != 0 || session.size() < 13 ||
            session.substr(session.size() - 4) != ".log") {
        throw std::runtime_error("invalid log session");
    }
    const std::filesystem::path path = state.logs_directory / native_path(session);
    std::error_code error;
    if (!std::filesystem::is_regular_file(path, error) || error) {
        throw std::runtime_error("log session does not exist");
    }
    return path;
}

json log_sessions_json(app_state & state) {
    std::lock_guard<std::mutex> lock(state.mutex);
    std::vector<json> sessions;
    std::error_code error;
    for (std::filesystem::directory_iterator it(state.logs_directory, error), end; !error && it != end; it.increment(error)) {
        if (!it->is_regular_file(error) || error) {
            error.clear();
            continue;
        }
        const std::string name = utf8_path(it->path().filename());
        if (name.rfind("session-", 0) != 0 || lowercase(utf8_path(it->path().extension())) != ".log") {
            continue;
        }
        const uintmax_t size = it->file_size(error);
        sessions.push_back({
            {"name", name},
            {"size", error ? 0 : size},
            {"current", name == state.log_session},
        });
        error.clear();
    }
    std::sort(sessions.begin(), sessions.end(), [](const json & left, const json & right) {
        return left["name"].get<std::string>() > right["name"].get<std::string>();
    });
    if (sessions.size() > 100) {
        sessions.resize(100);
    }
    return {{"sessions", sessions}, {"directory", utf8_path(state.logs_directory)}};
}

json read_log_json(app_state & state, const std::string & session, uint64_t requested_offset, bool has_offset, size_t limit) {
    std::filesystem::path path;
    std::string resolved_session;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        resolved_session = session.empty() ? state.log_session : session;
        path = resolve_log_session(state, resolved_session);
    }
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) {
        throw std::runtime_error("cannot read the log session");
    }
    const uint64_t total = static_cast<uint64_t>(input.tellg());
    const uint64_t offset = has_offset ? std::min(requested_offset, total) : (total > limit ? total - limit : 0);
    const size_t count = static_cast<size_t>(std::min<uint64_t>(limit, total - offset));
    std::string content(count, '\0');
    input.seekg(static_cast<std::streamoff>(offset));
    input.read(content.data(), static_cast<std::streamsize>(count));
    content.resize(static_cast<size_t>(input.gcount()));
    return {
        {"session", resolved_session},
        {"content", content},
        {"offset", offset},
        {"next_offset", offset + content.size()},
        {"total_size", total},
        {"truncated", offset > 0},
    };
}

void open_browser(int port, const std::string & route = "/") {
    if (std::getenv("SPARKMOE_NO_BROWSER")) {
        return;
    }
    const std::string url = "http://127.0.0.1:" + std::to_string(port) + route;
#if defined(_WIN32)
    ShellExecuteW(nullptr, L"open", utf8_to_wide(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
#else
    const pid_t child = fork();
    if (child == 0) {
        execlp("xdg-open", "xdg-open", url.c_str(), static_cast<char *>(nullptr));
        _exit(127);
    }
#endif
}

#if defined(_WIN32)
constexpr int sparkmoe_icon_resource = 101;
constexpr UINT tray_callback_message = WM_APP + 1;
constexpr UINT tray_timer_id = 1;
constexpr UINT tray_command_open = 1001;
constexpr UINT tray_command_start = 1002;
constexpr UINT tray_command_stop = 1003;
constexpr UINT tray_command_exit = 1004;
constexpr UINT tray_command_next = 1005;

// Ends the HTTP server, so the application exits. An open event stream keeps a server thread busy, so the streams end first.
void stop_http_server(app_state & state, httplib::Server & server) {
    state.next_manager_port = -1;
    if (state.stop_events) state.stop_events();
    server.stop();
}

class notification_area {
public:
    notification_area(app_state & state, httplib::Server & server) : state_(state), server_(server) {
    }

    ~notification_area() {
        stop();
    }

    bool start() {
        thread_ = std::thread([this]() { run(); });
        std::unique_lock<std::mutex> lock(lifecycle_mutex_);
        lifecycle_condition_.wait(lock, [this]() { return initialized_; });
        const bool ready = ready_;
        lock.unlock();
        if (!ready && thread_.joinable()) {
            thread_.join();
        }
        return ready;
    }

    void stop() {
        HWND window = nullptr;
        {
            std::lock_guard<std::mutex> lock(lifecycle_mutex_);
            window = window_;
        }
        if (window) {
            PostMessageW(window, WM_CLOSE, 0, 0);
        }
        if (thread_.joinable()) {
            thread_.join();
        }
    }

private:
    static constexpr const wchar_t * window_class_name = L"SparkMoE.NotificationArea";

    struct snapshot {
        bool running;
        int port;
    };

    snapshot current_snapshot() {
        std::lock_guard<std::mutex> lock(state_.mutex);
        return {process_running_locked(state_), state_.applied_router.port};
    }

    std::wstring tooltip_text(const snapshot & value) const {
        if (!value.running) {
            return L"Spark Edge - Router stopped";
        }
        return L"Spark Edge - Router running on port " + std::to_wstring(value.port);
    }

    bool add_icon(HWND window) {
        icon_data_ = {};
        icon_data_.cbSize = sizeof(icon_data_);
        icon_data_.hWnd = window;
        icon_data_.uID = 1;
        icon_data_.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
        icon_data_.uCallbackMessage = tray_callback_message;
        icon_data_.hIcon = static_cast<HICON>(LoadImageW(
            GetModuleHandleW(nullptr), MAKEINTRESOURCEW(sparkmoe_icon_resource), IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED));
        if (!icon_data_.hIcon) {
            icon_data_.hIcon = LoadIconW(nullptr, MAKEINTRESOURCEW(32512));
        }
        const std::wstring tooltip = tooltip_text(current_snapshot());
        lstrcpynW(icon_data_.szTip, tooltip.c_str(), ARRAYSIZE(icon_data_.szTip));
        if (!Shell_NotifyIconW(NIM_ADD, &icon_data_)) {
            return false;
        }
        icon_data_.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &icon_data_);
        icon_added_ = true;
        return true;
    }

    void remove_icon() {
        if (icon_added_) {
            Shell_NotifyIconW(NIM_DELETE, &icon_data_);
            icon_added_ = false;
        }
    }

    void update_tooltip() {
        if (!icon_added_) {
            return;
        }
        const std::wstring tooltip = tooltip_text(current_snapshot());
        icon_data_.uFlags = NIF_TIP | NIF_SHOWTIP;
        lstrcpynW(icon_data_.szTip, tooltip.c_str(), ARRAYSIZE(icon_data_.szTip));
        Shell_NotifyIconW(NIM_MODIFY, &icon_data_);
    }

    void show_error(const std::string & message) {
        {
            std::lock_guard<std::mutex> lock(state_.mutex);
            state_.last_error = message;
        }
        append_log(state_, message);
        MessageBoxW(window_, utf8_to_wide(message).c_str(), L"Spark Edge", MB_OK | MB_ICONERROR | MB_TASKMODAL);
    }

    void open_ui() {
        if (state_.open_ui) state_.open_ui();
    }

    void start_router() {
        try {
            {
                std::lock_guard<std::mutex> lock(state_.mutex);
                start_router_locked(state_);
            }
            append_log(state_, "Router started from the notification area");
        } catch (const std::exception & error) {
            show_error(std::string("Router start failed: ") + error.what());
        }
        update_tooltip();
    }

    void stop_router() {
        std::lock_guard<std::mutex> operation(state_.operation_mutex);
        if (state_.active_requests > 0) {
            show_error(state_.hebrew ? "שרת המודלים עדיין מטפל בבקשה." : "The model server is still handling a request.");
            return;
        }
        save_conversations_before_stop(state_);
        {
            std::lock_guard<std::mutex> lock(state_.mutex);
            stop_router_locked(state_);
        }
        append_log(state_, "Router stopped from the notification area");
        update_tooltip();
    }

    void exit_application() {
        append_log(state_, "Spark Edge exit requested from the notification area");
        save_conversations_before_stop(state_);
        {
            std::lock_guard<std::mutex> lock(state_.mutex);
            stop_router_locked(state_);
        }
        stop_http_server(state_, server_);
        DestroyWindow(window_);
    }

    void show_menu() {
        const snapshot value = current_snapshot();
        HMENU menu = CreatePopupMenu();
        if (!menu) {
            return;
        }
        AppendMenuW(menu, MF_STRING | MF_DEFAULT, tray_command_open, state_.hebrew ? L"פתיחת Spark Edge" : L"Open Spark Edge");
        AppendMenuW(menu, MF_STRING, tray_command_next, state_.hebrew ? L"ממשק חדש (תצוגה מקדימה)" : L"New interface (preview)");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        const std::wstring status = value.running ?
            L"Router: Running on port " + std::to_wstring(value.port) : L"Router: Stopped";
        AppendMenuW(menu, MF_STRING | MF_DISABLED | MF_GRAYED, 0, status.c_str());
        AppendMenuW(menu, MF_STRING | (value.running ? MF_GRAYED : 0), tray_command_start, state_.hebrew ? L"הפעלת שרת" : L"Start server");
        AppendMenuW(menu, MF_STRING | (value.running ? 0 : MF_GRAYED), tray_command_stop, state_.hebrew ? L"עצירת שרת" : L"Stop server");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, tray_command_exit, state_.hebrew ? L"יציאה מ־Spark Edge" : L"Exit Spark Edge");

        POINT point{};
        GetCursorPos(&point);
        SetForegroundWindow(window_);
        const UINT command = TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD | TPM_NONOTIFY,
            point.x, point.y, 0, window_, nullptr);
        DestroyMenu(menu);
        PostMessageW(window_, WM_NULL, 0, 0);
        if (command) {
            handle_command(command);
        }
    }

    void handle_command(UINT command) {
        switch (command) {
            case tray_command_open:
                if (state_.open_main_ui) state_.open_main_ui();
                break;
            case tray_command_next:
                if (state_.open_next_ui) state_.open_next_ui();
                break;
            case tray_command_start:
                start_router();
                break;
            case tray_command_stop:
                stop_router();
                break;
            case tray_command_exit:
                exit_application();
                break;
        }
    }

    LRESULT window_message(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
        if (message == taskbar_created_message_) {
            icon_added_ = false;
            add_icon(window);
            return 0;
        }
        switch (message) {
            case tray_callback_message: {
                const UINT event = LOWORD(lparam);
                if (event == WM_CONTEXTMENU || event == WM_RBUTTONUP) {
                    show_menu();
                } else if (event == NIN_SELECT || event == NIN_KEYSELECT || event == WM_LBUTTONDBLCLK) {
                    open_ui();
                }
                return 0;
            }
            case WM_COMMAND:
                handle_command(LOWORD(wparam));
                return 0;
            case WM_TIMER:
                if (wparam == tray_timer_id) {
                    update_tooltip();
                }
                return 0;
            case WM_QUERYENDSESSION:
                return TRUE;
            case WM_ENDSESSION:
                if (wparam) {
                    stop_http_server(state_, server_);
                }
                return 0;
            case WM_CLOSE:
                DestroyWindow(window);
                return 0;
            case WM_DESTROY:
                KillTimer(window, tray_timer_id);
                remove_icon();
                {
                    std::lock_guard<std::mutex> lock(lifecycle_mutex_);
                    window_ = nullptr;
                }
                PostQuitMessage(0);
                return 0;
        }
        return DefWindowProcW(window, message, wparam, lparam);
    }

    static LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam) {
        notification_area * self = reinterpret_cast<notification_area *>(GetWindowLongPtrW(window, GWLP_USERDATA));
        if (message == WM_NCCREATE) {
            const auto * create = reinterpret_cast<const CREATESTRUCTW *>(lparam);
            self = static_cast<notification_area *>(create->lpCreateParams);
            SetWindowLongPtrW(window, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        }
        return self ? self->window_message(window, message, wparam, lparam) :
            DefWindowProcW(window, message, wparam, lparam);
    }

    void run() {
        const HINSTANCE instance = GetModuleHandleW(nullptr);
        taskbar_created_message_ = RegisterWindowMessageW(L"TaskbarCreated");
        WNDCLASSEXW window_class{};
        window_class.cbSize = sizeof(window_class);
        window_class.lpfnWndProc = window_proc;
        window_class.hInstance = instance;
        window_class.lpszClassName = window_class_name;
        const ATOM registered = RegisterClassExW(&window_class);
        const bool class_ready = registered != 0 || GetLastError() == ERROR_CLASS_ALREADY_EXISTS;
        HWND window = class_ready ? CreateWindowExW(WS_EX_TOOLWINDOW, window_class_name, L"Spark Edge",
            WS_OVERLAPPED, 0, 0, 0, 0, nullptr, nullptr, instance, this) : nullptr;
        const bool ready = window && add_icon(window);
        if (ready) {
            SetTimer(window, tray_timer_id, 2000, nullptr);
        }
        {
            std::lock_guard<std::mutex> lock(lifecycle_mutex_);
            window_ = window;
            ready_ = ready;
            initialized_ = true;
        }
        lifecycle_condition_.notify_one();

        if (ready) {
            MSG message{};
            while (GetMessageW(&message, nullptr, 0, 0) > 0) {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        } else if (window) {
            DestroyWindow(window);
        }
        if (registered) {
            UnregisterClassW(window_class_name, instance);
        }
    }

    app_state & state_;
    httplib::Server & server_;
    std::thread thread_;
    std::mutex lifecycle_mutex_;
    std::condition_variable lifecycle_condition_;
    HWND window_ = nullptr;
    NOTIFYICONDATAW icon_data_{};
    UINT taskbar_created_message_ = 0;
    bool initialized_ = false;
    bool ready_ = false;
    bool icon_added_ = false;
};
#endif

std::string request_origin(const httplib::Request & request) {
    return request.has_header("Origin") ? request.get_header_value("Origin") : std::string();
}

bool origin_allowed(const httplib::Request & request, app_state & state) {
    const auto host = lowercase(request.get_header_value("Host"));
    if (host != "127.0.0.1:" + std::to_string(manager_port()) && host != "localhost:" + std::to_string(manager_port())) return false;
    const std::string origin = request_origin(request);
    if (origin.empty()) {
        return true;
    }
    int port = 8080;
    int previous_port = 0;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        port = state.applied_router.port;
        previous_port = state.previous_router_port;
    }
    std::vector<std::string> allowed = {
        "http://127.0.0.1:" + std::to_string(manager_port()),
        "http://localhost:" + std::to_string(manager_port()),
        "http://127.0.0.1:" + std::to_string(port),
        "http://localhost:" + std::to_string(port),
    };
    if (previous_port > 0) {
        allowed.push_back("http://127.0.0.1:" + std::to_string(previous_port));
        allowed.push_back("http://localhost:" + std::to_string(previous_port));
    }
    return std::find(allowed.begin(), allowed.end(), origin) != allowed.end();
}

void set_cors_headers(const httplib::Request & request, httplib::Response & response) {
    const std::string origin = request_origin(request);
    if (!origin.empty()) {
        response.set_header("Access-Control-Allow-Origin", origin);
        response.set_header("Vary", "Origin");
    }
    response.set_header("Access-Control-Allow-Headers", "Content-Type");
    response.set_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
}

void json_response(httplib::Response & response, const json & value, int status = 200) {
    response.status = status;
    response.set_content(value.dump(-1, ' ', false, json::error_handler_t::replace), "application/json; charset=utf-8");
}

// The key of an API request, in the header of either protocol.
std::string request_token(const httplib::Request & request) {
    const auto bearer = httplib::get_bearer_token_auth(request);
    return bearer.empty() ? request.get_header_value("x-api-key") : bearer;
}

// The pages of Spark Edge need no key. A browser adds one of these headers to every request of a page, and origin_allowed refuses other origins.
bool from_own_page(const httplib::Request & request) {
    return !request_origin(request).empty() || lowercase(request.get_header_value("Sec-Fetch-Site")) == "same-origin";
}

// What other computers may use: the API itself, and nothing that manages Spark Edge or the engine.
bool network_route(const std::string & method, const std::string & path) {
    static const std::unordered_set<std::string> reads = {"/v1/models", "/v1/health"};
    static const std::unordered_set<std::string> writes = {
        "/v1/chat/completions", "/v1/chat/completions/input_tokens", "/v1/completions", "/v1/responses", "/v1/responses/input_tokens",
        "/v1/messages", "/v1/messages/count_tokens", "/v1/embeddings", "/v1/rerank", "/v1/reranking", "/v1/audio/transcriptions", "/v1/audio/speech",
    };
    return (method == "GET" && reads.count(path)) || (method == "POST" && writes.count(path));
}

// The addresses of this computer on the networks that have a way out, so not those of virtual machines.
std::vector<std::string> network_addresses() {
    std::vector<std::string> addresses;
#if defined(_WIN32)
    ULONG size = 32 * 1024;
    std::vector<char> buffer;
    ULONG result = ERROR_BUFFER_OVERFLOW;
    for (int attempt = 0; attempt < 3 && result == ERROR_BUFFER_OVERFLOW; ++attempt) {
        buffer.resize(size);
        result = GetAdaptersAddresses(AF_INET, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_INCLUDE_GATEWAYS,
            nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(buffer.data()), &size);
    }
    if (result != NO_ERROR) return addresses;
    for (auto adapter = reinterpret_cast<IP_ADAPTER_ADDRESSES *>(buffer.data()); adapter; adapter = adapter->Next) {
        if (adapter->OperStatus != IfOperStatusUp || adapter->IfType == IF_TYPE_SOFTWARE_LOOPBACK || !adapter->FirstGatewayAddress) continue;
        for (auto address = adapter->FirstUnicastAddress; address; address = address->Next) {
            char text[INET_ADDRSTRLEN] = {};
            const auto ip = reinterpret_cast<const sockaddr_in *>(address->Address.lpSockaddr);
            if (inet_ntop(AF_INET, &ip->sin_addr, text, sizeof(text))) addresses.emplace_back(text);
        }
    }
#endif
    return addresses;
}

// The second HTTP server, for other computers. It runs only while the user allows it.
class network_listener {
public:
    explicit network_listener(std::function<void(httplib::Server &)> routes) : routes_(std::move(routes)) {}
    ~network_listener() { stop(); }

    bool start(int port) {
        std::lock_guard<std::mutex> lock(mutex_);
        stop_locked();
        auto server = std::make_unique<httplib::Server>();
        server->set_socket_options(use_own_port);
        routes_(*server);
        // tests listen on an address that other computers cannot reach
        const char * host = std::getenv("SPARKMOE_NETWORK_HOST");
        failed_ = !server->bind_to_port(host && *host ? host : "0.0.0.0", port);
        if (failed_) return false;
        server_ = std::move(server);
        thread_ = std::thread([running = server_.get()]() { running->listen_after_bind(); });
        return true;
    }

    // Open answers end too.
    void stop() {
        std::lock_guard<std::mutex> lock(mutex_);
        stop_locked();
        failed_ = false;
    }

    bool listening() const { std::lock_guard<std::mutex> lock(mutex_); return server_ != nullptr; }
    bool failed() const { std::lock_guard<std::mutex> lock(mutex_); return failed_; }

private:
    void stop_locked() {
        if (!server_) return;
        server_->stop();
        if (thread_.joinable()) thread_.join();
        server_.reset();
    }

    const std::function<void(httplib::Server &)> routes_;
    mutable std::mutex mutex_;
    std::unique_ptr<httplib::Server> server_;
    std::thread thread_;
    bool failed_ = false;
};

bool reload_router_models(const router_config & config) {
    httplib::Client client("127.0.0.1", config.port);
    client.set_connection_timeout(0, 500000);
    client.set_read_timeout(60, 0);
    const auto response = client.Get("/models?reload=1");
    return response && response->status >= 200 && response->status < 300;
}

json scan_model_directory(const std::string & directory) {
    if (directory.empty() || !std::filesystem::is_directory(native_path(directory))) return json::array();
    return sparkmoe::discover_models(native_path(directory));
}

json scan_model_folders(const std::vector<std::string> & folders) {
    json result = json::array();
    for (const auto & folder : folders) {
        for (auto & entry : scan_model_directory(folder)) result.push_back(std::move(entry));
    }
    return result;
}

sparkmoe::model_files model_folders_snapshot(const std::vector<std::string> & folders) {
    sparkmoe::model_files files;
    for (const auto & folder : folders) files.merge(sparkmoe::model_directory_snapshot(native_path(folder)));
    return files;
}

// Called with operation_mutex held.
void refresh_model_directory(app_state & state, const std::vector<std::string> & folders, const json & discovered) {
    std::lock_guard<std::mutex> lock(state.mutex);
    if (model_folders(state.router) != folders) return;
    const auto revision = state.catalog_revision;
    merge_library_locked(state, discovered);
    write_preset_locked(state);
    if (state.catalog_revision == revision) ++state.catalog_revision;
    state.applied_router.model_directory = state.router.model_directory;
    state.applied_router.extra_model_directories = state.router.extra_model_directories;
    state.catalog_reload_pending = true;
}

void publish_model_directory(app_state & state) {
    router_config router;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!state.catalog_reload_pending || state.active_requests > 0 || !process_running_locked(state) || !router_ready_locked(state)) return;
        router = state.applied_router;
    }
    if (reload_router_models(router)) {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.catalog_reload_pending = false;
    }
}

json router_models(int port) {
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(0, 300000);
    client.set_read_timeout(3);
    const auto response = client.Get("/models");
    if (!response || response->status != 200) return nullptr;
    const auto payload = json::parse(response->body, nullptr, false);
    if (!payload.is_object() || !payload.contains("data") || !payload["data"].is_array()) return nullptr;
    return payload["data"];
}

std::string model_status(const json & models, const std::string & id) {
    for (const auto & model : models) if (model.value("id", "") == id) return model.value("status", json::object()).value("value", "unloaded");
    return "unloaded";
}

bool model_running(const std::string & status) { return status == "loaded" || status == "loading" || status == "sleeping"; }

// A model writes its conversations to the disk cache when it stops, but the router stops by force.
// So the manager unloads the loaded models first, and waits at most the stop-timeout of the preset. Call without state.mutex.
void save_conversations_before_stop(app_state & state) {
    int port = 0;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!process_running_locked(state) || !state.applied_router.prompt_disk_cache) return;
        port = state.applied_router.port;
    }
    const json models = router_models(port);
    if (!models.is_array()) return;
    std::vector<std::string> loaded;
    for (const auto & model : models) {
        const auto id = model.value("id", std::string());
        if (!id.empty() && model_status(models, id) == "loaded") loaded.push_back(id);
    }
    if (loaded.empty()) return;
    append_log(state, "Saving the conversations of " + std::to_string(loaded.size()) + " model(s) before the server stops");
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(1);
    client.set_read_timeout(5);
    for (const auto & id : loaded) client.Post("/models/unload", json({{"model", id}}).dump(), "application/json");
    const int64_t start = now_ms();
    while (now_ms() - start < (prompt_disk_stop_timeout + 5) * 1000) {
        const json current = router_models(port);
        if (!current.is_array()) break;
        if (std::none_of(loaded.begin(), loaded.end(), [&](const std::string & id) { return model_running(model_status(current, id)); })) {
            append_log(state, "Conversations saved in " + std::to_string(now_ms() - start) + " ms");
            return;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
    }
    append_log(state, "The models did not stop in time, the server stops without saving their conversations");
}

bool model_failed(const json & models, const std::string & id) {
    for (const auto & model : models) if (model.value("id", "") == id) return model.value("status", json::object()).value("failed", false);
    return false;
}

// Load progress in percent over all load stages, or -1 when the router reports none.
int load_percent(const json & progress) {
    if (!progress.is_object() || !progress.contains("value") || !progress["value"].is_number()) return -1;
    double value = std::clamp(progress["value"].get<double>(), 0.0, 1.0);
    const auto stages = progress.value("stages", json::array());
    if (stages.is_array() && !stages.empty()) {
        const auto current = std::find(stages.begin(), stages.end(), progress.value("current", json()));
        if (current != stages.end()) value = (static_cast<double>(current - stages.begin()) + value) / static_cast<double>(stages.size());
    }
    return static_cast<int>(value * 100.0);
}

// Counts one generation request from admission until its response is finished. Create it with operation_mutex held, so actions that check active requests see it.
struct request_lease {
    request_lease(app_state & state, std::string model) : state(state), model(std::move(model)) {
        ++state.active_requests;
        std::lock_guard<std::mutex> lock(state.mutex);
        ++state.model_requests[this->model];
        state.model_last_used[this->model] = now_ms();
    }
    ~request_lease() {
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            if (--state.model_requests[model] <= 0) state.model_requests.erase(model);
        }
        --state.active_requests;
    }
    request_lease(const request_lease &) = delete;
    request_lease & operator=(const request_lease &) = delete;
    app_state & state;
    std::string model;
};

// With a background model the router allows one more model, so the manager keeps the other models at the user's limit: before another model loads, it unloads the idle one used least recently.
// Call with operation_mutex held. Returns false while all of them are busy.
bool make_room(app_state & state, const router_config & router, const std::string & id, const json & runtime) {
    if (router.background_model.empty() || router.models_max <= 0 || id == router.background_model) return true;
    std::string idle;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        // a model with an admitted request counts before the router starts to load it
        std::unordered_set<std::string> others;
        for (const auto & entry : state.model_requests) others.insert(entry.first);
        for (const auto & row : runtime) {
            const auto other = row.value("id", std::string());
            if (model_running(model_status(runtime, other))) others.insert(other);
        }
        others.erase(id);
        others.erase(router.background_model);
        if (static_cast<int>(others.size()) < router.models_max) return true;
        int64_t oldest = std::numeric_limits<int64_t>::max();
        for (const auto & other : others) {
            if (state.model_requests.count(other)) continue;
            const auto used = state.model_last_used.find(other);
            const int64_t time = used == state.model_last_used.end() ? 0 : used->second;
            if (time < oldest) { oldest = time; idle = other; }
        }
    }
    if (idle.empty()) return false;
    httplib::Client client("127.0.0.1", router.port);
    client.set_connection_timeout(1);
    client.set_read_timeout(30);
    if (!client.Post("/models/unload", json({{"model", idle}}).dump(), "application/json")) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
    for (int attempt = 0; attempt < 300; ++attempt) {
        if (!model_running(model_status(router_models(router.port), idle))) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    throw sparkmoe::spark_error("SE-BUSY-UNLOADING");
}

// request: a generation request; the router loads the model when the request reaches it.
// start: load the model if it is not running.
// apply: also reload a running model whose saved settings changed.
enum class prepare_mode { request, start, apply };

// Call with operation_mutex held. Requests keep their applied settings until the next load.
// Returns false when a request must wait until no request is active before settings are applied.
bool prepare_model(app_state & state, const std::string & requested, prepare_mode mode) {
    std::string id;
    router_config router;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        id = canonical_model(state, requested);
        const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
        if (model == state.library.end() || sparkmoe::is_draft_model(*model)) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", {{"model", requested}});
        if (model->contains("error") || !model_files_present(*model)) throw sparkmoe::spark_error("SE-LOAD-FILES-MISSING", {{"model", id}});
        if (!process_running_locked(state)) start_router_locked(state);
        router = state.applied_router;
    }
    httplib::Client client("127.0.0.1", router.port);
    client.set_connection_timeout(1);
    client.set_read_timeout(120);
    for (int attempt = 0; attempt < 100; ++attempt) {
        const auto health = client.Get("/health");
        if (health && health->status == 200) break;
        if (attempt == 99) throw sparkmoe::spark_error("SE-ENGINE-STARTING");
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    const auto runtime = router_models(router.port);
    const auto status = model_status(runtime, id);
    const bool running = model_running(status);
    if (mode == prepare_mode::request && !running && !router.models_autoload) throw sparkmoe::spark_error("SE-REQ-AUTOLOAD-DISABLED");
    if (!running) measure_model(state, id);
    bool pending;
    bool remeasured;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        pending = !state.applied_recipes.count(id) || state.applied_recipes.at(id) != recipe_locked(state, id);
        // A model that is not running loads with its measured memory plan. Only its own preset section changes, so running models are untouched.
        remeasured = !pending && !running && !state.applied_profiles.at(id).memory_measured && resolved_profile(state, id).memory_measured;
    }
    if (running && (mode != prepare_mode::apply || !pending)) return true;
    if (!running && !make_room(state, router, id, runtime)) {
        if (mode == prepare_mode::request) return false;
        throw sparkmoe::spark_error("SE-BUSY-LIMIT");
    }
    if (mode == prepare_mode::request && !pending && !remeasured) return true;
    // Loading a model with its applied settings leaves the other models alone. Applying new settings reloads the presets, which restarts every running model whose preset changed, including through [*].
    if (pending && state.active_requests > 0) {
        if (mode == prepare_mode::request) return false;
        throw sparkmoe::spark_error("SE-BUSY-ACTIVE-REQUESTS");
    }
    const bool rewrite = pending || remeasured;
    std::map<std::string, model_profile> previous_profiles;
    std::map<std::string, json> previous_recipes;
    if (rewrite) {
        std::lock_guard<std::mutex> lock(state.mutex);
        previous_profiles = state.applied_profiles;
        previous_recipes = state.applied_recipes;
        state.applied_profiles[id] = resolved_profile(state, id);
        state.applied_recipes[id] = recipe_locked(state, id);
        try { write_preset_locked(state); }
        catch (...) { state.applied_profiles = previous_profiles; state.applied_recipes = previous_recipes; throw; }
    }
    try {
        if (rewrite && !reload_router_models(router)) throw sparkmoe::spark_error("SE-ENGINE-ERROR", "The model server could not read the saved settings.");
        if (mode == prepare_mode::request) return true;
        const auto load_status = rewrite ? model_status(router_models(router.port), id) : status;
        if (load_status == "unloaded" || load_status == "failed") {
            const auto response = client.Post("/models/load", json({{"model", id}}).dump(), "application/json");
            if (!response) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
            if (response->status != 200) {
                const auto error = sparkmoe::upstream_error(response->status, response->body);
                throw error.code == "SE-BUSY-LIMIT" ? error : sparkmoe::spark_error("SE-LOAD-FAILED", {{"detail", error.what()}});
            }
        }
    } catch (...) {
        if (rewrite) {
            std::lock_guard<std::mutex> lock(state.mutex);
            state.applied_profiles = previous_profiles;
            state.applied_recipes = previous_recipes;
            write_preset_locked(state);
        }
        throw;
    }
    return true;
}

// Waits without holding operation_mutex while settings wait for active requests to finish. Runs on the proxy transfer thread, so keepalive covers the wait.
std::shared_ptr<request_lease> admit_request(app_state & state, const std::string & model, const std::function<bool()> & stopped) {
    const auto start = std::chrono::steady_clock::now();
    bool reported = false;
    while (true) {
        {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            if (prepare_model(state, model, prepare_mode::request)) {
                if (reported) append_log(state, "A request for model " + model + " starts after it waited");
                return std::make_shared<request_lease>(state, model);
            }
        }
        // The session log shows a request that waits before it reaches the model server, with what it waits for.
        if (!reported && std::chrono::steady_clock::now() - start > std::chrono::seconds(30)) {
            reported = true;
            append_log(state, "A request for model " + model + " is waiting: its new settings need a reload, or no model slot is free, while " +
                std::to_string(state.active_requests.load()) + " request(s) are active");
        }
        if (stopped()) throw std::runtime_error("The client closed the connection.");
        std::this_thread::sleep_for(std::chrono::milliseconds(250));
    }
}

// Clients that have a setting for a small or fast model can use this ID. It is not listed in /v1/models.
constexpr const char * background_model_alias = "spark-edge-background";

// A background request (titles, summaries) goes to the background model when one is set, did not fail to load and the request fits in about half of its context. Otherwise it stays on the requested model; without one it goes to the model that ran last and is still loaded.
// An empty result means the default model.
std::string background_target(app_state & state, const std::string & requested, size_t body_bytes) {
    router_config router;
    std::string helper;
    int64_t helper_context = 0;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        router = state.applied_router;
        const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == router.background_model; });
        if (!router.background_model.empty() && model != state.library.end() && !model->contains("error") && model_files_present(*model)) {
            helper = router.background_model;
            const auto applied = state.applied_profiles.find(helper);
            helper_context = applied != state.applied_profiles.end() ? applied->second.ctx_size : resolved_profile(state, helper).ctx_size;
            // 0 loads the context the model was trained with
            const auto trained = model->value("metadata", json::object()).value("context_length", json());
            if (helper_context <= 0 && trained.is_number_integer()) helper_context = trained.get<int64_t>();
        }
    }
    const auto runtime = router_models(router.port);
    if (!helper.empty() && body_bytes <= static_cast<size_t>(helper_context) * 2 && !model_failed(runtime, helper)) return helper;
    if (!requested.empty()) return requested;
    std::vector<std::pair<int64_t, std::string>> recent;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        for (const auto & [id, time] : state.model_last_used) if (id != helper) recent.emplace_back(time, id);
    }
    std::sort(recent.rbegin(), recent.rend());
    for (const auto & entry : recent) if (model_running(model_status(runtime, entry.second))) return entry.second;
    return {};
}

// Text of the SSE comments that a waiting stream gets.
std::string wait_status(app_state & state, const std::string & model, bool admitted) {
    std::string suffix = " model=" + model;
    // the ID ends up in the stream, so a line break must not end the comment
    std::replace_if(suffix.begin(), suffix.end(), [](unsigned char c) { return c < 0x20 || c == 0x7f; }, '?');
    if (!admitted) return "spark-edge status=waiting" + suffix;
    int port;
    { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
    const auto runtime = router_models(port);
    for (const auto & row : runtime) {
        if (row.value("id", "") != model) continue;
        const auto status = row.value("status", json::object());
        const auto value = status.value("value", std::string("unloaded"));
        if (value == "loading") {
            const int percent = load_percent(status.value("progress", json()));
            return "spark-edge status=loading" + suffix + (percent >= 0 ? " progress=" + std::to_string(percent) : std::string());
        }
        if (value == "loaded" || value == "sleeping") return "spark-edge status=queued" + suffix;
    }
    return "spark-edge status=starting" + suffix;
}

json public_models(app_state & state, bool detailed) {
    int port;
    { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
    auto runtime = router_models(port);
    std::lock_guard<std::mutex> lock(state.mutex);
    const bool stale = runtime.is_null() && process_running_locked(state);
    if (stale) {
        runtime = state.last_model_status;
    } else {
        state.last_model_status = runtime.is_array() ? runtime : json::array();
    }
    const auto library = library_response_locked(state).at("models");
    std::unordered_set<std::string> loaded;
    auto latest = state.application.value("last_loaded_model", std::string{});
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string{});
        const auto status = model_status(runtime, id);
        if (!id.empty() && (status == "loaded" || status == "sleeping")) {
            loaded.insert(id);
            if (!state.loaded_models.count(id)) latest = id;
        }
    }
    state.loaded_models = std::move(loaded);
    if (latest != state.application.value("last_loaded_model", std::string{})) {
        const auto previous = state.application["last_loaded_model"];
        state.application["last_loaded_model"] = latest;
        try { save_config_locked(state); }
        catch (const std::exception & error) {
            state.application["last_loaded_model"] = previous;
            append_log(state, error.what());
        }
    }
    json result = json::array();
    for (const auto & entry : library) {
        if (!entry.value("available", false) || entry.value("draft_only", false)) continue;
        const auto id = entry["id"].get<std::string>();
        json model = {{"id", id}, {"object", "model"}, {"created", 0}, {"owned_by", "sparkmoe"},
                      {"status", {{"value", model_status(runtime, id)}}}};
        if (detailed) {
            for (const auto & current : runtime) if (current.value("id", "") == id) model = current;
            if (!model.contains("status")) model["status"] = {{"value", "unloaded"}};
            model["name"] = entry["display_name"];
            model["sparkmoe"] = {{"favorite", entry.value("favorite", false)}, {"is_default", state.application.value("default_model", "") == id}, {"last_loaded", state.application.value("last_loaded_model", "") == id}};
        }
        result.push_back(std::move(model));
    }
    return {{"object", "list"}, {"data", result}, {"models", result}, {"status_stale", stale}};
}

// Totals of one loaded model at one moment, so the event publisher can turn them into rates.
struct engine_sample {
    int64_t at_ms = 0;
    double tokens = 0;              // llamacpp:tokens_predicted_total
    double token_seconds = 0;       // llamacpp:tokens_predicted_seconds_total
    double prompt_tokens = 0;       // llamacpp:prompt_tokens_total
    double prompt_seconds = 0;      // llamacpp:prompt_seconds_total
    double finished_tokens = 0;     // tokens without the answers that are still being written
    double bytes_read = 0;          // expert bytes read from the drive
    double hits = 0;                // experts that were in memory when a layer needed them
    double misses = 0;
    double wait_us = 0;             // time that layers waited for experts
    bool busy = false;
    bool writing = false;
    double tokens_per_second = 0;   // the last generation speed seen
    double prompt_per_second = 0;   // the last prompt reading speed seen
    std::deque<std::pair<double, double>> recent; // tokens and milliseconds of the last samples while the model writes
};

// Reads the unlabeled llamacpp:* values of a Prometheus text page.
std::map<std::string, double> engine_counters(const std::string & text) {
    std::map<std::string, double> values;
    std::istringstream lines(text);
    std::string line;
    while (std::getline(lines, line)) {
        if (line.rfind("llamacpp:", 0) != 0) continue;
        const auto space = line.find(' ');
        if (space == std::string::npos || line.find('{') < space) continue;
        try { values[line.substr(9, space - 9)] = std::stod(line.substr(space + 1)); } catch (...) {}
    }
    return values;
}

json system_memory_json() {
#if defined(_WIN32)
    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    if (GlobalMemoryStatusEx(&memory)) {
        // Steps of 64 MiB, so small changes do not send an event every second.
        constexpr uint64_t step = 64ULL << 20;
        return {{"total_bytes", memory.ullTotalPhys}, {"available_bytes", memory.ullAvailPhys / step * step}};
    }
#endif
    return {{"total_bytes", 0}, {"available_bytes", 0}};
}

// Live numbers of every loaded model. autoload=0 makes sure that asking never loads a model.
json live_metrics(int port, const json & runtime, std::map<std::string, engine_sample> & samples, sparkmoe::activity_history & history) {
    std::map<std::string, engine_sample> next;
    json models = json::object();
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(0, 250000);
    client.set_read_timeout(1);
    const int64_t now = now_ms();
    for (const auto & row : runtime.is_array() ? runtime : json::array()) {
        const auto id = row.value("id", std::string());
        if (id.empty() || model_status(runtime, id) != "loaded") continue;
        const auto query = "?model=" + httplib::encode_query_component(id) + "&autoload=0";
        engine_sample sample;
        sample.at_ms = now;
        double processing = 0;
        bool have_engine = false;
        if (const auto result = client.Get("/metrics" + query); result && result->status == 200) {
            const auto counters = engine_counters(result->body);
            const auto value = [&](const char * name) {
                const auto found = counters.find(name);
                return found == counters.end() ? 0.0 : found->second;
            };
            sample.tokens = sample.finished_tokens = value("tokens_predicted_total");
            sample.token_seconds = value("tokens_predicted_seconds_total");
            sample.prompt_tokens = value("prompt_tokens_total");
            sample.prompt_seconds = value("prompt_seconds_total");
            processing = value("requests_processing");
            have_engine = true;
        }
        sample.busy = processing > 0;
        // The engine counts the tokens of an answer only when the answer ends, so the running ones come from its slots.
        if (sample.busy) {
            if (const auto result = client.Get("/slots" + query); result && result->status == 200) {
                const auto slots = json::parse(result->body, nullptr, false);
                for (const auto & slot : slots.is_array() ? slots : json::array()) {
                    if (!slot.value("is_processing", false)) continue;
                    const auto next_token = slot.value("next_token", json::array());
                    const double decoded = next_token.is_array() && !next_token.empty() ? next_token[0].value("n_decoded", 0.0) : 0.0;
                    sample.tokens += decoded;
                    sample.writing = sample.writing || decoded > 0;
                }
            }
        }
        json paging = nullptr;
        if (const auto result = client.Get("/sparkmoe/v1/paging" + query); result && result->status == 200) {
            const auto body = json::parse(result->body, nullptr, false);
            if (body.is_object()) {
                sample.bytes_read = body.value("bytes_read", 0.0);
                sample.hits = body.value("cache_hits", 0.0);
                sample.misses = body.value("cache_misses", 0.0);
                sample.wait_us = body.value("remap_wait_us", 0.0) + body.value("compute_wait_us", 0.0);
                paging = {
                    {"enabled", body.value("enabled", false)},
                    {"process_rss_bytes", body.value("process_rss_bytes", uint64_t(0))},
                    {"cache_hit_rate", std::round(body.value("cache_hit_rate", 0.0) * 1000.0) / 1000.0},
                    {"cache_committed_bytes", body.value("cache_committed_bytes", uint64_t(0))},
                    {"cache_limit_bytes", body.value("cache_limit_bytes", uint64_t(0))},
                    {"resident_experts", body.value("resident_experts", uint64_t(0))},
                    {"bytes_read", body.value("bytes_read", uint64_t(0))},
                    {"experts", body.value("experts", json())},
                };
            }
        }
        double drive_bytes_per_second = 0;
        const auto previous = samples.find(id);
        // A gap of more than 5 seconds means nobody watched, so it gives no honest rate.
        if (previous != samples.end() && now - previous->second.at_ms > 0 && now - previous->second.at_ms <= 5000) {
            const auto & last = previous->second;
            const double elapsed = static_cast<double>(now - last.at_ms);
            const auto grown = [](double now_value, double before) { return std::max(0.0, now_value - before); };
            // An edge, where the state changed between two samples, counts as half of the time.
            const auto share = [&](bool now_value, bool before) { return elapsed * ((now_value ? 0.5 : 0.0) + (before ? 0.5 : 0.0)); };
            sample.tokens_per_second = last.tokens_per_second;
            sample.prompt_per_second = last.prompt_per_second;
            // An answer that ends between the two reads is missing from both, until the next sample. A lower count of finished tokens is a new start of the engine.
            const bool restarted = sample.finished_tokens < last.finished_tokens;
            if (!restarted) sample.tokens = std::max(sample.tokens, last.tokens);
            sparkmoe::activity_history::delta change;
            change.ms = elapsed;
            if (!restarted && have_engine) {
                change.tokens = grown(sample.tokens, last.tokens);
                change.write_ms = change.tokens > 0 ? std::max(share(sample.writing, last.writing), elapsed * 0.5) : share(sample.writing && last.writing, sample.writing && last.writing);
                change.prompt_tokens = grown(sample.prompt_tokens, last.prompt_tokens);
                change.prompt_ms = grown(sample.prompt_seconds, last.prompt_seconds) * 1000.0;
                change.drive_bytes = grown(sample.bytes_read, last.bytes_read);
                change.hits = grown(sample.hits, last.hits);
                change.lookups = change.hits + grown(sample.misses, last.misses);
                change.wait_ms = grown(sample.wait_us, last.wait_us) / 1000.0;
                change.busy_ms = share(sample.busy, last.busy);
            }
            history.add(id, now, change);
            if (sample.writing) {
                if (last.writing) sample.recent = last.recent;
                sample.recent.emplace_back(change.tokens, change.write_ms);
                // The first sample has a part of the prompt in it.
                while (sample.recent.size() > 5 || (sample.recent.size() > 1 && sample.recent.front().second < elapsed * 0.75)) sample.recent.pop_front();
                double tokens = 0, milliseconds = 0;
                for (const auto & [count, time] : sample.recent) { tokens += count; milliseconds += time; }
                if (tokens > 0 && milliseconds > 0) sample.tokens_per_second = tokens * 1000.0 / milliseconds;
            } else if (sample.finished_tokens > last.finished_tokens && sample.token_seconds > last.token_seconds) {
                // The engine's own measure of the answers that just ended.
                sample.tokens_per_second = (sample.finished_tokens - last.finished_tokens) / (sample.token_seconds - last.token_seconds);
            }
            if (change.prompt_tokens > 0 && change.prompt_ms > 0) sample.prompt_per_second = change.prompt_tokens * 1000.0 / change.prompt_ms;
            drive_bytes_per_second = change.drive_bytes * 1000.0 / elapsed;
        } else if (previous != samples.end()) {
            sample.tokens_per_second = previous->second.tokens_per_second;
            sample.prompt_per_second = previous->second.prompt_per_second;
        }
        const auto round1 = [](double value) { return std::round(value * 10.0) / 10.0; };
        models[id] = {
            {"generating", sample.busy},
            {"writing", sample.writing},
            {"tokens_per_second", round1(sample.tokens_per_second)},
            {"prompt_tokens_per_second", round1(sample.prompt_per_second)},
            {"drive_bytes_per_second", std::llround(drive_bytes_per_second / 65536.0) * 65536},
            {"engine", have_engine},
            {"paging", paging},
        };
        next[id] = sample;
    }
    samples = std::move(next);
    return {{"models", models}, {"memory", system_memory_json()}};
}

json ui_preferences_json_locked(const app_state & state) {
    return {{"revision", state.revision}, {"values", state.ui}};
}

// The request list learns from the engine which models are loaded and which ones write.
void observe_requests(app_state & state, const json & runtime, const json & metrics) {
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string());
        const auto status = model_status(runtime, id);
        const auto live = metrics["models"].value(id, json::object());
        state.requests->observe(id, status == "loaded" || status == "sleeping", live.is_object() && live.value("writing", false));
    }
}

// The size of the running log, so a window knows when to read more of it.
json log_size_json(app_state & state) {
    std::lock_guard<std::mutex> lock(state.mutex);
    std::error_code error;
    const auto size = state.log_path.empty() ? 0 : std::filesystem::file_size(state.log_path, error);
    return {{"session", state.log_session}, {"size", error ? 0 : size}};
}

// Every topic of the live event stream, read once. Returns the live numbers of the engine.
json publish_live_state(app_state & state, sparkmoe::event_hub & events, sparkmoe::downloads & downloads, std::map<std::string, engine_sample> & samples) {
    events.publish("status", status_json(state));
    const json models = public_models(state, true);
    events.publish("models", {{"data", models["data"]}, {"stale", models["status_stale"]}});
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        port = state.applied_router.port;
        events.publish("library", library_response_locked(state));
        auto application = state.application;
        application["revision"] = state.revision;
        events.publish("application", application);
        events.publish("ui", ui_preferences_json_locked(state));
    }
    events.publish("downloads", downloads.dispatch("list", json::object()));
    const json metrics = live_metrics(port, models["data"], samples, state.activity);
    observe_requests(state, models["data"], metrics);
    events.publish("metrics", metrics);
    events.publish("requests", state.requests->live());
    events.publish("activity", state.activity.to_json(now_ms()));
    events.publish("log", log_size_json(state));
    return metrics;
}

// The answer of the computer_status tool: short, and in units that a model reads well.
json computer_status_for_model(app_state & state, const json & metrics) {
    const auto gigabytes = [](double bytes) { return std::round(bytes / (1 << 30) * 10.0) / 10.0; };
    const json memory = system_memory_json();
    const json status = status_json(state);
    const json library = public_models(state, true);
    json models = json::array();
    for (const auto & model : library["data"]) {
        const std::string id = model.value("id", std::string());
        json row = {{"name", id}, {"status", model_status(json::array({model}), id)}};
        if (model.contains("size_bytes") && model["size_bytes"].is_number()) row["size_gb"] = gigabytes(model["size_bytes"].get<double>());
        const json live = metrics.value("models", json::object()).value(id, json::object());
        if (live.is_object() && !live.empty()) {
            row["tokens_per_second_now"] = live.value("tokens_per_second", 0.0);
            row["drive_read_mb_per_second_now"] = std::round(live.value("drive_bytes_per_second", 0.0) / 1000000.0);
        }
        models.push_back(std::move(row));
    }
    json result = {{"memory", {{"total_gb", gigabytes(memory["total_bytes"].get<double>())}, {"free_gb", gigabytes(memory["available_bytes"].get<double>())}}},
        {"engine", {{"state", status["phase"]}, {"requests_now", status["active_requests"]}}}, {"models", models}};
    std::filesystem::path where = state.data_directory;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        const auto folders = model_folders(state.router);
        if (!folders.empty()) where = native_path(folders.front());
    }
    std::error_code error;
    if (!std::filesystem::exists(where, error)) where = state.data_directory;
    const auto space = std::filesystem::space(where, error);
    if (!error) result["drive"] = {{"path", utf8_path(where.root_path())}, {"capacity_gb", gigabytes(static_cast<double>(space.capacity))}, {"free_gb", gigabytes(static_cast<double>(space.available))}};
    return result;
}

std::filesystem::path home_directory() {
#if defined(_WIN32)
    wchar_t path[32768];
    const DWORD size = GetEnvironmentVariableW(L"USERPROFILE", path, 32768);
    return size && size < 32768 ? std::filesystem::path(std::wstring(path, size)) : std::filesystem::path();
#else
    const char * path = std::getenv("HOME");
    return path ? path : "";
#endif
}

bool is_generation(const httplib::Request & request) {
    return request.method == "POST" &&
        (request.path.find("complet") != std::string::npos || request.path == "/v1/responses" || request.path == "/responses" || request.path == "/v1/messages");
}

// The credential that a connector gives to its program, so the request list knows who sends.
std::string connector_credential(app_state & state, const std::string & connector) {
    try { return state.access->connector_token(connector); }
    catch (const std::exception & error) {
        // It needs the Windows user's key store. Without access keys every value works.
        append_log(state, std::string("No separate credential for a connector: ") + error.what());
        return "sparkmoe-local";
    }
}

// Sends one short question to a model, the way a connector does it: through the API of the manager, with the credential and the protocol of the connector.
// The question asks for a call of a small tool, because agents work with tools. stopped() ends it early.
json test_connection(const std::string & protocol, const std::string & token, const std::string & model, const std::function<bool()> & stopped) {
    const std::string question = "Call the tool connection_check with the value \"ok\". If you cannot call tools, answer with the word ok.";
    const std::string about = "Checks that tool calls work.";
    const json parameters = {{"type", "object"}, {"properties", {{"value", {{"type", "string"}}}}}, {"required", {"value"}}};
    constexpr int max_tokens = 400;
    std::string path;
    json body = {{"model", model}, {"stream", true}, {"temperature", 0}};
    if (protocol == "messages") {
        path = "/v1/messages";
        body["max_tokens"] = max_tokens;
        body["thinking"] = {{"type", "disabled"}};
        body["messages"] = json::array({{{"role", "user"}, {"content", question}}});
        body["tools"] = json::array({{{"name", "connection_check"}, {"description", about}, {"input_schema", parameters}}});
    } else if (protocol == "responses") {
        path = "/v1/responses";
        body["max_output_tokens"] = max_tokens;
        body["chat_template_kwargs"] = {{"enable_thinking", false}};
        body["input"] = json::array({{{"role", "user"}, {"content", json::array({{{"type", "input_text"}, {"text", question}}})}}});
        body["tools"] = json::array({{{"type", "function"}, {"name", "connection_check"}, {"description", about}, {"parameters", parameters}}});
    } else {
        path = "/v1/chat/completions";
        body["max_tokens"] = max_tokens;
        body["chat_template_kwargs"] = {{"enable_thinking", false}};
        body["messages"] = json::array({{{"role", "user"}, {"content", question}}});
        body["tools"] = json::array({{{"type", "function"}, {"function", {{"name", "connection_check"}, {"description", about}, {"parameters", parameters}}}}});
    }
    httplib::Client client("127.0.0.1", manager_port());
    client.set_connection_timeout(2);
    client.set_read_timeout(generation_timeout_seconds);
    httplib::Request request;
    request.method = "POST";
    request.path = path;
    request.headers = {{"Authorization", "Bearer " + token}, {"Content-Type", "application/json"}, {"User-Agent", "Spark Edge connection test"}};
    request.body = body.dump();
    int status = 0;
    std::string answer;
    request.response_handler = [&](const httplib::Response & response) { status = response.status; return true; };
    request.content_receiver = [&](const char * data, size_t size, uint64_t, uint64_t) { answer.append(data, size); return answer.size() < 4 * 1024 * 1024; };
    const auto started = std::chrono::steady_clock::now();
    std::atomic<bool> done{false}, sent{false};
    std::thread transfer([&]() { sent = static_cast<bool>(client.send(request)); done = true; });
    bool cancelled = false;
    while (!done) {
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
        if (!cancelled && stopped()) { cancelled = true; }
        // also again, as a stop before the connection is open does nothing
        if (cancelled) client.stop();
    }
    transfer.join();
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count();
    if (cancelled) return {{"ok", false}, {"cancelled", true}, {"ms", ms}};
    json failure;
    const auto error_of = [&](const std::string & text) {
        const auto value = json::parse(text, nullptr, false);
        if (!value.is_object() || !value.contains("error")) return;
        const auto & error = value["error"];
        failure = {{"code", error.is_object() ? error.value("spark_edge_code", std::string()) : std::string()}, {"message", error.is_object() ? error.value("message", std::string()) : error.dump()}};
    };
    if (!sent || status != 200) {
        error_of(answer);
        if (failure.is_null()) failure = {{"code", "SE-ENGINE-UNAVAILABLE"}, {"message", "The model server did not answer."}};
        return {{"ok", false}, {"ms", ms}, {"error", failure}};
    }
    bool tool = false, text = false;
    std::istringstream lines(answer);
    for (std::string line; std::getline(lines, line);) {
        if (line.rfind("data:", 0) != 0 || line.find('{') == std::string::npos) continue;
        error_of(line.substr(5));
        tool = tool || line.find("connection_check") != std::string::npos;
        text = text || line.find("\"content\":\"") != std::string::npos || line.find("\"text\":\"") != std::string::npos || line.find("\"delta\":\"") != std::string::npos ||
            line.find("\"reasoning_content\":\"") != std::string::npos;
    }
    if (!failure.is_null()) return {{"ok", false}, {"ms", ms}, {"error", failure}};
    if (!tool && !text) return {{"ok", false}, {"ms", ms}, {"error", {{"code", "SE-REQ-INVALID"}, {"message", "The model gave an empty answer."}}}};
    return {{"ok", true}, {"ms", ms}, {"tool_called", tool}};
}

// The bytes that a model read from the drive since it loaded. Empty for a model that is whole in memory.
std::optional<uint64_t> drive_bytes_read(int port, const std::string & model) {
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(0, 300000);
    client.set_read_timeout(0, 500000);
    const auto result = client.Get("/sparkmoe/v1/paging?autoload=0&model=" + httplib::encode_uri_component(model));
    if (!result || result->status != 200) return std::nullopt;
    const auto body = json::parse(result->body, nullptr, false);
    if (!body.is_object() || !body.value("enabled", false)) return std::nullopt;
    return body.value("bytes_read", uint64_t(0));
}

// Keeps the row of a request in the request list up to date, and writes one line about it to the session log.
class request_follower : public sparkmoe::proxy_observer {
public:
    request_follower(app_state & state, std::unique_ptr<sparkmoe::request_log::tracker> row, std::string model) : state_(state), row_(std::move(row)), model_(std::move(model)) {}

    // The request leaves the queue of the manager and goes to the engine.
    void admitted(int port) {
        const auto status = model_status(router_models(port), model_);
        const bool loaded = status == "loaded" || status == "sleeping";
        row_->admitted(loaded);
        port_ = port;
        // the counter of a model that loads now starts at 0
        if (!loaded) row_->drive_start(0);
        else if (const auto bytes = drive_bytes_read(port, model_)) row_->drive_start(*bytes);
        state_.requests_changed();
    }

    void head(int status, bool events) override { row_->head(status, events); }
    void data(const char * bytes, size_t size) override { row_->data(bytes, size); }
    void refused(const sparkmoe::spark_error & error) override { row_->refused(error.code); }
    void finish(bool completed, bool cancelled) override {
        if (port_) if (const auto bytes = drive_bytes_read(port_, model_)) row_->drive_end(*bytes);
        row_->finish(completed, cancelled);
        append_log(state_, row_->summary());
        state_.requests_changed();
    }

private:
    app_state & state_;
    const std::unique_ptr<sparkmoe::request_log::tracker> row_;
    const std::string model_;
    int port_ = 0; // set on the transfer thread, as every other call
};

// A second start of the application, and other programs of the user, find the running one here.
void save_endpoint(const app_state & state) {
    try { sparkmoe::atomic_write(state.data_directory / "endpoint.json", json{{"port", manager_port()}}.dump() + '\n', false); }
    catch (const std::exception &) {} // then they look at the default port
}

int running_manager_port() {
    try {
        std::ifstream input(local_data_directory() / "endpoint.json", std::ios::binary);
        const int port = json::parse(input).value("port", 0);
        if (port >= 1024 && port <= 65535) return port;
    } catch (const std::exception &) {}
    return manager_port();
}

// The end of a file as text.
std::string file_tail(const std::filesystem::path & path, uint64_t limit) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) return {};
    const uint64_t size = static_cast<uint64_t>(input.tellg()), start = size > limit ? size - limit : 0;
    std::string content(static_cast<size_t>(size - start), '\0');
    input.seekg(static_cast<std::streamoff>(start));
    input.read(content.data(), static_cast<std::streamsize>(content.size()));
    content.resize(static_cast<size_t>(input.gcount()));
    return content;
}

// Everything that helps to find a problem, without a word of a conversation: settings, models, live numbers, requests and the last session logs.
std::string diagnostics_bundle(app_state & state, const json & metrics) {
    const auto status = status_json(state);
    const auto access = state.access->list();
    json report, models = json::array();
    std::vector<std::filesystem::path> logs;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        for (const auto & model : state.library) {
            json row = json::object();
            for (const char * key : {"id", "display_name", "quant", "size_bytes", "available", "metadata", "error"}) if (model.contains(key)) row[key] = model[key];
            if (row.contains("metadata") && row["metadata"].is_object()) row["metadata"].erase("chat_template");
            models.push_back(std::move(row));
        }
        report = {
            {"spark_edge_version", SPARKMOE_VERSION},
            {"upstream_commit", SPARK_EDGE_UPSTREAM},
            {"created", timestamp_string(false)},
#if defined(_WIN32)
            {"platform", "windows"},
#else
            {"platform", "posix"},
#endif
            {"privacy", "No conversations, prompts, answers, keys or tokens. The user folder is written as %USERPROFILE%."},
            {"status", status},
            {"settings", router_config_json(state.router)},
            {"default_profile", profile_json(state.default_profile)},
            {"model_settings", state.overrides},
            {"access", {{"keys", access["keys"].size()}, {"network", access["network"]}}},
            {"hardware", recommendation_json()},
            {"memory", system_memory_json()},
            {"metrics", metrics},
            {"models", models},
        };
        std::error_code error;
        for (std::filesystem::directory_iterator it(state.logs_directory, error), end; !error && it != end; it.increment(error)) {
            const auto name = utf8_path(it->path().filename());
            if (name.rfind("session-", 0) == 0 && lowercase(utf8_path(it->path().extension())) == ".log") logs.push_back(it->path());
        }
    }
    std::sort(logs.rbegin(), logs.rend());
    if (logs.size() > 3) logs.resize(3);
    auto requests = state.requests->list(300);
    for (auto & row : requests["requests"]) row.erase("conversation");
    const auto home = utf8_path(home_directory());
    const auto clean = [&](const std::string & text) { return sparkmoe::hide_folder(text, home, "%USERPROFILE%"); };
    const auto text = [](const json & value) { return value.dump(2, ' ', false, json::error_handler_t::replace) + '\n'; };
    std::vector<std::pair<std::string, std::string>> files = {{"diagnostics.json", clean(text(report))}, {"requests.json", clean(text(requests))}};
    for (const auto & path : logs) files.emplace_back("logs/" + utf8_path(path.filename()), clean(file_tail(path, 2 * 1024 * 1024)));
    return sparkmoe::zip_store(files);
}

int run_manager() {
    app_state state;
    if (const char * port = std::getenv("SPARKMOE_SERVER_PORT")) {
        state.router.port = std::stoi(port);
    }
    state.data_directory = local_data_directory();
#if defined(_WIN32)
    _wputenv_s(L"SPARKMOE_DATA_DIR", L"");
#else
    unsetenv("SPARKMOE_DATA_DIR");
#endif
    state.config_path = state.data_directory / "config.json";
    state.preset_path = state.data_directory / "model-profiles.ini";
    state.logs_directory = state.data_directory / "logs";
    std::filesystem::create_directories(state.logs_directory);
    state.measurements = std::make_unique<sparkmoe::memory_measurements>(state.data_directory / "memory-measurements.json");
    state.requests = std::make_unique<sparkmoe::request_log>(state.data_directory / "requests.jsonl");
    state.access = std::make_unique<sparkmoe::access_keys>(state.data_directory / "access-keys.json");
    configure_initial_recommendation(state);
    try {
        load_config(state);
    } catch (const std::exception & error) {
        state.configuration_warning = std::string("Saved settings could not be loaded. A recovery copy was kept: ") + error.what();
        state.configuration_read_only = std::string(error.what()).find("newer Spark Edge") != std::string::npos;
        if (std::filesystem::exists(state.config_path)) {
            std::filesystem::copy_file(state.config_path, state.data_directory / ("config-recovery-" + timestamp_string(true) + ".json"), std::filesystem::copy_options::skip_existing);
        }
        const auto config_path = state.config_path;
        const auto backup = std::filesystem::path(config_path.native() + std::filesystem::path(".bak").native());
        if (!state.configuration_read_only && std::filesystem::exists(backup)) {
            try {
                state.config_path = backup;
                load_config(state);
                state.configuration_warning = "Settings were restored from the last backup. A recovery copy of the unreadable file was kept.";
            } catch (...) {}
            state.config_path = config_path;
        }
        append_log(state, state.configuration_warning);
    }
    if (!environment_manager_port()) listening_port() = state.router.manager_port;
    auto initial_directory = model_folders(state.router);
    auto initial_files = model_folders_snapshot(initial_directory);
    try {
        merge_library_locked(state, scan_model_folders(initial_directory));
    } catch (const std::exception & error) {
        append_log(state, std::string("Model folder scan failed: ") + error.what());
    }
    try {
        std::lock_guard<std::mutex> lock(state.mutex);
#if defined(_WIN32)
        state.engine_id = state.application.value("engine_id", std::string{});
        if (!state.engine_id.empty()) {
            try { start_router_locked(state); }
            catch (const std::exception & error) {
                append_log(state, error.what());
                state.engine_id.clear();
            }
        }
#endif
        if (!process_running_locked(state)) start_router_locked(state);
    } catch (const std::exception & error) {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.last_error = error.what();
        append_log(state, std::string("Router start failed: ") + error.what());
    }

    sparkmoe::event_hub events;
    // A tool or an MCP server may take minutes, so closing the manager ends their requests too.
    std::atomic<bool> stopping_tools{false};
    state.stop_events = [&]() {
        stopping_tools = true;
        events.stop();
    };
    // Only the window that watches needs it, and a request must not wait for the next second to show up.
    state.requests_changed = [&]() { if (events.subscribers() > 0) events.publish("requests", state.requests->live()); };
    std::mutex publisher_mutex;
    std::condition_variable publisher_wakeup;
    bool publish_now = false;
    bool stop_publisher = false;
    httplib::Server server;
    server.set_socket_options(use_own_port);
    sparkmoe::desktop_window desktop;
    std::atomic<bool> desktop_ready{false};
    // Event streams and streamed answers each hold a thread for long, so the pool grows up to 64 threads.
    server.new_task_queue = []() { return new httplib::ThreadPool(16, 64); };
    server.set_payload_max_length(64 * 1024 * 1024);
    auto authorize = [&](const httplib::Request & request, httplib::Response & response) {
        if (!origin_allowed(request, state)) {
            json_response(response, {{"error", "request origin is not allowed"}}, 403);
            return false;
        }
        set_cors_headers(request, response);
        return true;
    };

    server.Options(R"(/.*)", [&](const httplib::Request & request, httplib::Response & response) {
        if (authorize(request, response)) response.status = 204;
    });
    server.Post("/api/browse-model-file", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = request.body.empty() ? json::object() : json::parse(request.body);
            const bool template_file = input.value("kind", std::string()) == "template";
            json_response(response, browse_models_directory("", true, state.native_window ? state.native_window() : nullptr, template_file));
        }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
#if defined(_WIN32)
    const sparkmoe::engine_packages engines(state.data_directory / "engines");
    server.Get("/api/engines", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            auto result = json{{"installed", engines.installed()}, {"application_version", SPARKMOE_VERSION}, {"bundled_commit", SPARK_EDGE_UPSTREAM}};
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                result["active"] = state.engine_id;
            }
            if (request.get_param_value("check") == "1") result["available"] = engines.catalog();
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 502); }
    });
    server.Post("/api/engines/download", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::unique_lock<std::mutex> transfer(state.engine_download_mutex, std::try_to_lock);
        if (!transfer.owns_lock()) { json_response(response, {{"error", "An engine download is in progress."}}, 409); return; }
        try {
            engines.download(json::parse(request.body).at("id").get<std::string>());
            json_response(response, {{"installed", engines.installed()}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/engines/apply", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> operation(state.operation_mutex);
        if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before switching engines."}}, 409); return; }
        try {
            const auto id = json::parse(request.body).at("id").get<std::string>();
            if (!id.empty()) engines.executable(id);
            std::string previous;
            std::string previous_successful;
            std::string last_model;
            auto boot = [&](const std::string & next) {
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    if (process_running_locked(state)) stop_router_locked(state);
                    state.engine_id = next;
                    start_router_locked(state);
                }
                bool ready = false;
                for (int attempt = 0; attempt < 40; ++attempt) {
                    {
                        std::lock_guard<std::mutex> lock(state.mutex);
                        if (!process_running_locked(state)) break;
                        if (router_ready_locked(state)) { ready = true; break; }
                    }
                    std::this_thread::sleep_for(std::chrono::milliseconds(250));
                }
                if (!ready) throw std::runtime_error("The engine did not pass its readiness check.");
                if (!last_model.empty()) {
                    prepare_model(state, last_model, prepare_mode::start);
                    int port;
                    {
                        std::lock_guard<std::mutex> lock(state.mutex);
                        port = state.applied_router.port;
                    }
                    for (int attempt = 0; attempt < 120; ++attempt) {
                        const auto status = model_status(router_models(port), last_model);
                        if (status == "loaded" || status == "sleeping") return;
                        if (status == "failed") break;
                        std::this_thread::sleep_for(std::chrono::seconds(1));
                    }
                    throw std::runtime_error("The engine could not restore the active model.");
                }
            };
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                previous = state.engine_id;
                previous_successful = state.application.value("previous_engine_id", std::string{});
                if (!state.loaded_models.empty()) {
                    last_model = state.application.value("last_loaded_model", std::string{});
                    if (!state.loaded_models.count(last_model)) last_model.clear();
                }
            }
            try {
                boot(id);
                std::lock_guard<std::mutex> lock(state.mutex);
                state.application["engine_id"] = id;
                if (id != previous) state.application["previous_engine_id"] = previous;
                save_config_locked(state);
            } catch (const std::exception & original) {
                std::optional<std::string> recovery;
                std::unordered_set<std::string> attempted{id};
                for (const auto & candidate : {previous, previous_successful, std::string{}}) {
                    if (!attempted.insert(candidate).second) continue;
                    try {
                        boot(candidate);
                        recovery = candidate;
                        break;
                    } catch (const std::exception & error) {
                        append_log(state, std::string("Engine recovery failed: ") + error.what());
                    }
                }
                if (!recovery) {
                    throw std::runtime_error(std::string("Engine activation and recovery failed: ") + original.what());
                }
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    state.application["engine_id"] = *recovery;
                    state.application["previous_engine_id"] = previous_successful;
                    save_config_locked(state);
                }
                json_response(response, {{"error", original.what()}, {"active", *recovery}, {"rolled_back", true}}, 409);
                return;
            }
            json_response(response, {{"active", id}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
#endif

    sparkmoe::downloads downloads(state.data_directory, [&](const std::filesystem::path & path) {
        const auto models = sparkmoe::discover_models(path);
        std::lock_guard<std::mutex> operation(state.operation_mutex);
        router_config router;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            merge_library_locked(state, models, true);
            write_preset_locked(state);
            router = state.applied_router;
        }
        if (state.active_requests == 0) reload_router_models(router);
    });
    auto download_action = [&](const std::string & action, const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            auto input = request.body.empty() ? json::object() : json::parse(request.body);
            for (const auto & param : request.params) input[param.first] = param.second;
            json_response(response, downloads.dispatch(action, input));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/downloads", [&](const auto & request, auto & response) { download_action("list", request, response); });
    server.Post("/api/downloads", [&](const auto & request, auto & response) { download_action("add", request, response); });
    for (const std::string action : {"search", "catalog"}) server.Get("/api/downloads/" + action, [&, action](const auto & request, auto & response) { download_action(action, request, response); });
    for (const std::string action : {"pause", "resume", "remove"}) server.Post("/api/downloads/" + action, [&, action](const auto & request, auto & response) { download_action(action, request, response); });
    server.Get("/api/downloads/settings", [&](const auto & request, auto & response) { download_action("settings", request, response); });
    server.Post("/api/downloads/settings", [&](const auto & request, auto & response) { download_action("set-settings", request, response); });
    // The account token goes in, but never comes back out.
    server.Post("/api/downloads/account", [&](const auto & request, auto & response) { download_action("connect", request, response); });
    server.Delete("/api/downloads/account", [&](const auto & request, auto & response) { download_action("disconnect", request, response); });
    // Conversations of the new UI (decision H3): kept by the manager so every window sees the same ones.
    sparkmoe::conversation_store conversations(state.data_directory);
    auto conversation_action = [&](httplib::Response & response, const std::function<json()> & action, bool changes) {
        try {
            const auto result = action();
            if (changes) events.publish("conversations", {{"revision", conversations.revision()}});
            json_response(response, result);
        } catch (const sparkmoe::conversation_error & error) {
            json_response(response, {{"error", error.what()}}, error.status);
        } catch (const json::exception &) {
            json_response(response, {{"error", "Send the conversation as JSON."}}, 400);
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 500);
        }
    };
    const auto revision_of = [](const json & input) {
        if (!input.contains("revision") || !input["revision"].is_number_integer()) throw sparkmoe::conversation_error(400, "Send the revision you read.");
        return input["revision"].get<int64_t>();
    };
    server.Get("/api/conversations", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() { return conversations.list(request.get_param_value("q"), request.get_param_value("trash") == "1"); }, false);
    });
    server.Post("/api/conversations", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() { return conversations.create(json::parse(request.body)); }, true);
    });
    server.Get(R"(/api/conversations/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() { return conversations.get(request.matches[1]); }, false);
    });
    server.Put(R"(/api/conversations/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto input = json::parse(request.body);
            return conversations.save(request.matches[1], input, revision_of(input));
        }, true);
    });
    server.Patch(R"(/api/conversations/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto input = json::parse(request.body);
            return conversations.update(request.matches[1], input, revision_of(input));
        }, true);
    });
    server.Delete(R"(/api/conversations/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            conversations.remove(request.matches[1], request.get_param_value("permanent") == "1");
            return json{{"ok", true}};
        }, true);
    });
    server.Post(R"(/api/conversations/([A-Za-z0-9_-]+)/restore)", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() { return conversations.restore(request.matches[1]); }, true);
    });
    // A file attached to a message: the raw bytes, with the name in X-File-Name (percent-encoded UTF-8).
    server.Post("/api/attachments", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            return conversations.add_attachment(httplib::decode_uri_component(request.get_header_value("X-File-Name")), request.get_header_value("Content-Type"), request.body);
        }, false);
    });
    server.Get(R"(/api/attachments/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            auto file = conversations.read_attachment(request.matches[1]);
            response.set_header("Cache-Control", "private, max-age=31536000, immutable");
            response.set_header("X-Content-Type-Options", "nosniff");
            response.set_content(std::move(file.bytes), file.mime);
        } catch (const sparkmoe::conversation_error & error) {
            json_response(response, {{"error", error.what()}}, error.status);
        }
    });

    // Tools for the model and the MCP servers behind them. They start programs on this computer, so only a page of the manager itself may
    // use them, and not one that the engine port serves.
    const auto authorize_tools = [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return false;
        const std::string origin = request_origin(request), port = std::to_string(manager_port());
        if (origin.empty() || origin == "http://127.0.0.1:" + port || origin == "http://localhost:" + port) return true;
        json_response(response, {{"error", "request origin is not allowed"}}, 403);
        return false;
    };
    const auto tool_preferences = [&]() {
        std::lock_guard<std::mutex> lock(state.mutex);
        return state.ui.contains("tools") ? state.ui["tools"] : json::object();
    };
    const auto tool_log = [&](const std::string & text) { append_log(state, text); };
    std::unique_ptr<sparkmoe::mcp_hub> mcp_servers;
    sparkmoe::mcp_hub::options mcp_options;
    mcp_options.data = state.data_directory;
    mcp_options.home = home_directory();
    mcp_options.changed = [&]() { if (mcp_servers) events.publish("mcp", mcp_servers->list()); };
    mcp_options.log = tool_log;
    mcp_options.timeout = [&]() { return std::chrono::seconds(sparkmoe::tool_settings::from(tool_preferences()).timeout_seconds); };
    mcp_servers = std::make_unique<sparkmoe::mcp_hub>(std::move(mcp_options));
    std::mutex metrics_mutex;
    json latest_metrics = json::object();
    sparkmoe::tool_center::options tool_options;
    tool_options.settings = tool_preferences;
    tool_options.computer = [&]() {
        json metrics;
        {
            std::lock_guard<std::mutex> lock(metrics_mutex);
            metrics = latest_metrics;
        }
        return computer_status_for_model(state, metrics);
    };
#if defined(_WIN32)
    tool_options.engine = executable_directory() / L"llama-server.exe";
#else
    tool_options.engine = executable_directory() / "llama-server";
#endif
    tool_options.log = tool_log;
    sparkmoe::tool_center tools(std::move(tool_options), *mcp_servers, conversations);
    const auto tool_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json(const json &, const sparkmoe::mcp_client::cancel_check &)> & action) {
        if (!authorize_tools(request, response)) return;
        const sparkmoe::mcp_client::cancel_check cancelled = [&]() { return stopping_tools || request.is_connection_closed(); };
        try {
            json_response(response, action(request.method == "GET" || request.body.empty() ? json::object() : json::parse(request.body), cancelled));
        } catch (const sparkmoe::tool_error & error) {
            json_response(response, {{"error", error.what()}, {"reason", error.reason}}, error.status);
        } catch (const sparkmoe::conversation_error & error) {
            json_response(response, {{"error", error.what()}, {"reason", "attachment"}}, error.status);
        } catch (const json::exception &) {
            json_response(response, {{"error", "The request is not valid JSON."}, {"reason", "request"}}, 400);
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}, {"reason", "internal"}}, 500);
        }
    };
    server.Get("/api/mcp", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json &, const auto &) {
            mcp_servers->start();
            return mcp_servers->list();
        });
    });
    server.Post("/api/mcp/servers", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto &) { return mcp_servers->add(input); });
    });
    server.Post("/api/mcp/import", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto &) { return mcp_servers->import(input); });
    });
    server.Post("/api/mcp/test", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto & cancelled) { return mcp_servers->test(input, cancelled); });
    });
    server.Patch(R"(/api/mcp/servers/([0-9a-f]+))", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto &) { return mcp_servers->update(request.matches[1], input); });
    });
    server.Delete(R"(/api/mcp/servers/([0-9a-f]+))", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json &, const auto &) {
            mcp_servers->remove(request.matches[1]);
            return json{{"ok", true}};
        });
    });
    server.Get(R"(/api/mcp/servers/([0-9a-f]+)/log)", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json &, const auto &) { return mcp_servers->connection_log(request.matches[1]); });
    });
    server.Post(R"(/api/mcp/servers/([0-9a-f]+)/(restore|refresh|resource|prompt|complete))", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto & cancelled) {
            const std::string id = request.matches[1], what = request.matches[2];
            if (what == "restore") return mcp_servers->restore(id);
            if (what == "refresh") return mcp_servers->refresh(id);
            if (what == "resource") return mcp_servers->read_resource(id, input.value("uri", std::string()), cancelled);
            if (what == "prompt") return mcp_servers->get_prompt(id, input.value("name", std::string()), input.value("arguments", json::object()), cancelled);
            return mcp_servers->complete(id, input);
        });
    });
    server.Get("/api/tools", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json &, const auto &) { return tools.list(); });
    });
    server.Post("/api/tools/call", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json & input, const auto & cancelled) { return tools.call(input, cancelled); });
    });
    // The working folder, for "@" in the composer.
    server.Get("/api/workspace/files", [&](const httplib::Request & request, httplib::Response & response) {
        tool_action(request, response, [&](const json &, const auto &) { return tools.files(request.get_param_value("q")); });
    });
    server.Get("/api/workspace/file", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize_tools(request, response)) return;
        try {
            auto file = tools.read_file(request.get_param_value("path"));
            response.set_header("Cache-Control", "no-store");
            response.set_header("X-Content-Type-Options", "nosniff");
            response.set_header("Content-Security-Policy", "default-src 'none'; sandbox");
            response.set_content(std::move(file.bytes), file.mime);
        } catch (const sparkmoe::tool_error & error) {
            json_response(response, {{"error", error.what()}, {"reason", error.reason}}, error.status);
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}, {"reason", "internal"}}, 500);
        }
    });

    server.Get("/api/model-folders", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::vector<std::string> folders;
        json library;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            folders = model_folders(state.router);
            library = state.library;
        }
        json rows = json::array();
        for (size_t i = 0; i < folders.size(); ++i) {
            int count = 0;
            uint64_t bytes = 0;
            for (const auto & model : library) {
                if (!path_inside(model.value("path", std::string()), folders[i])) continue;
                ++count;
                bytes += model.value("size_bytes", uint64_t(0));
            }
            std::error_code error;
            const bool exists = std::filesystem::is_directory(native_path(folders[i]), error);
            rows.push_back({{"path", folders[i]}, {"primary", i == 0}, {"exists", exists && !error}, {"models", count}, {"size_bytes", bytes}});
        }
        json_response(response, {{"folders", rows}});
    });
    server.Post("/api/model-folders", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            const auto input = json::parse(request.body);
            const auto requested = input.value("path", std::string());
            std::error_code error;
            if (requested.empty() || !std::filesystem::is_directory(native_path(requested), error) || error) throw std::runtime_error("Choose a folder that exists.");
            const auto folder = utf8_path(std::filesystem::weakly_canonical(native_path(requested)));
            const auto discovered = scan_model_directory(folder);
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const router_config previous = state.router;
                router_config next = previous;
                for (const auto & existing : model_folders(next)) {
                    if (path_key(existing) == path_key(folder)) throw std::runtime_error("This folder is already in the list.");
                }
                if (next.model_directory.empty()) next.model_directory = folder;
                else next.extra_model_directories.push_back(folder);
                validate_router_config(next);
                state.router = next;
                ++state.revision;
                try { save_config_locked(state); }
                catch (...) { state.router = previous; --state.revision; throw; }
                merge_library_locked(state, discovered);
                write_preset_locked(state);
                state.applied_router.model_directory = state.router.model_directory;
                state.applied_router.extra_model_directories = state.router.extra_model_directories;
                ++state.catalog_revision;
                state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            json_response(response, {{"ok", true}, {"path", folder}, {"models", discovered.size()}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // Stops scanning a folder and takes its models out of the library; the files stay on the drive.
    server.Delete("/api/model-folders", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before removing a model folder."}}, 409); return; }
            const auto folder = request.get_param_value("path");
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const router_config previous_router = state.router;
                const auto previous_library = state.library;
                const auto previous_application = state.application;
                router_config next = previous_router;
                if (!folder.empty() && next.model_directory == folder) {
                    next.model_directory = next.extra_model_directories.empty() ? std::string() : next.extra_model_directories.front();
                    if (!next.extra_model_directories.empty()) next.extra_model_directories.erase(next.extra_model_directories.begin());
                } else {
                    const auto found = std::find(next.extra_model_directories.begin(), next.extra_model_directories.end(), folder);
                    if (folder.empty() || found == next.extra_model_directories.end()) throw std::runtime_error("This folder is not in the list.");
                    next.extra_model_directories.erase(found);
                }
                const auto remaining = model_folders(next);
                std::vector<std::string> dropped;
                state.library.erase(std::remove_if(state.library.begin(), state.library.end(), [&](const json & model) {
                    const auto path = model.value("path", std::string());
                    if (!path_inside(path, folder)) return false;
                    if (std::any_of(remaining.begin(), remaining.end(), [&](const std::string & other) { return path_inside(path, other); })) return false;
                    dropped.push_back(model["id"].get<std::string>());
                    return true;
                }), state.library.end());
                auto is_dropped = [&](const std::string & id) { return !id.empty() && std::find(dropped.begin(), dropped.end(), id) != dropped.end(); };
                for (const char * field : {"default_model", "last_loaded_model"}) {
                    if (is_dropped(state.application.value(field, std::string()))) state.application[field] = "";
                }
                if (is_dropped(next.background_model)) next.background_model.clear();
                state.router = next;
                ++state.revision;
                try {
                    write_preset_locked(state);
                    save_config_locked(state);
                    ++state.catalog_revision;
                } catch (...) {
                    state.router = previous_router;
                    state.library = previous_library;
                    state.application = previous_application;
                    --state.revision;
                    write_preset_locked(state);
                    throw;
                }
                state.applied_router.model_directory = state.router.model_directory;
                state.applied_router.extra_model_directories = state.router.extra_model_directories;
                state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            json_response(response, {{"ok", true}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // How the drive is used: models, saved prompts and free space.
    server.Get("/api/storage", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            json library;
            std::string anchor;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                library = state.library;
                const auto folders = model_folders(state.router);
                anchor = folders.empty() ? std::string() : folders.front();
            }
            uint64_t models = 0;
            int count = 0;
            for (const auto & model : library) {
                if (!model_files_present(model)) continue;
                models += model.value("size_bytes", uint64_t(0));
                ++count;
            }
            const auto cache = prompt_disk_usage(state.data_directory / "prompt-cache", false);
            std::error_code error;
            auto where = anchor.empty() ? state.data_directory : native_path(anchor);
            if (!std::filesystem::exists(where, error)) where = state.data_directory;
            error.clear();
            const auto space = std::filesystem::space(where, error);
            const json drive = error ? json(nullptr) : json{{"path", utf8_path(where.root_path())}, {"capacity_bytes", space.capacity}, {"free_bytes", space.available}};
            json_response(response, {{"models_bytes", models}, {"models", count}, {"prompt_cache_bytes", cache["used_mib"].get<uint64_t>() << 20},
                {"prompt_cache_entries", cache["entries"]}, {"conversations_bytes", conversations.bytes()}, {"drive", drive}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 500); }
    });
    server.Get("/api/model-template", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto id = request.get_param_value("model");
            std::string path, custom;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
                if (model == state.library.end()) throw std::runtime_error("Model not found.");
                path = (*model)["path"].get<std::string>();
                custom = profile_from_json(recipe_locked(state, id), state.default_profile).chat_template_file;
            }
            if (!custom.empty()) {
                std::ifstream input(native_path(custom), std::ios::binary);
                if (!input) throw std::runtime_error("Cannot read the chat template file.");
                std::string text;
                text.resize(1 << 20);
                input.read(text.data(), static_cast<std::streamsize>(text.size()));
                text.resize(static_cast<size_t>(input.gcount()));
                json_response(response, {{"source", "file"}, {"path", custom}, {"template", text}});
                return;
            }
            json_response(response, {{"source", "model"}, {"path", ""}, {"template", sparkmoe::model_chat_template(native_path(path))}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // Shows a model file or a model folder in File Explorer. Only paths that Spark Edge already knows are allowed.
    server.Post("/api/reveal", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto target = json::parse(request.body).value("path", std::string());
            const auto key = path_key(target);
            bool known = false, folder = false;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                for (const auto & model : state.library) {
                    if (path_key(model.value("path", std::string())) == key) known = true;
                    for (const auto & file : model.value("files", json::array())) if (file.is_string() && path_key(file.get<std::string>()) == key) known = true;
                }
                for (const auto & existing : model_folders(state.router)) if (path_key(existing) == key) known = folder = true;
            }
            if (!known && path_key(downloads.dispatch("settings", json::object())["directory"].get<std::string>()) == key) known = folder = true;
            for (const auto & own : {state.data_directory / "prompt-cache", state.logs_directory}) if (!known && path_key(utf8_path(own)) == key) known = folder = true;
            if (target.empty() || !known) throw std::runtime_error("Spark Edge can show only model files and model folders.");
            std::error_code error;
            if (!std::filesystem::exists(native_path(target), error)) throw std::runtime_error("The file or folder is no longer on the drive.");
            bool opened = false;
#if defined(_WIN32)
            if (!std::getenv("SPARKMOE_NO_BROWSER")) {
                const std::wstring path = utf8_to_wide(utf8_path(native_path(target)));
                const std::wstring parameters = folder ? L"\"" + path + L"\"" : L"/select,\"" + path + L"\"";
                opened = reinterpret_cast<intptr_t>(ShellExecuteW(nullptr, L"open", L"explorer.exe", parameters.c_str(), nullptr, SW_SHOWNORMAL)) > 32;
            }
#endif
            json_response(response, {{"ok", true}, {"opened", opened}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    auto connection_action = [&](const std::string & action, const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            sparkmoe::connection_context context;
            context.data_directory = state.data_directory;
            context.api_base_url = "http://127.0.0.1:" + std::to_string(manager_port()) + "/v1";
            context.credential = [&](const std::string & connector) { return connector_credential(state, connector); };
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (!state.applied_router.background_model.empty()) context.background_model = background_model_alias;
                library_response_locked(state);
                for (auto model : state.library) {
                    if (!model.value("available", false)) continue;
                    const auto id = model["id"].get<std::string>();
                    const auto applied = state.applied_profiles.find(id);
                    // the context the model loads with, as agents must not send more
                    model["context_length"] = applied != state.applied_profiles.end() ? applied->second.ctx_size : resolved_profile(state, id).ctx_size;
                    model["supports_tools"] = model.value("metadata", json::object()).value("supports_tools", json(nullptr));
                    model["supports_vision"] = !model.value("mmproj", std::string()).empty() && resolved_profile(state, id).vision;
                    context.models.push_back(model);
                }
            }
            // The agent opens while the model loads; its first request waits and gets the load progress.
            context.start_model = [&](const std::string & id) {
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                prepare_model(state, id, prepare_mode::start);
            };
            json_response(response, sparkmoe::connections_dispatch(action, request.body.empty() ? json::object() : json::parse(request.body), context));
        } catch (const sparkmoe::connection_error & error) { json_response(response, {{"error", error.what()}, {"code", error.code}}, 400); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/connections", [&](const auto & request, auto & response) { connection_action("list", request, response); });
    for (const std::string action : {"preview", "configure", "launch", "remove"}) server.Post("/api/connections/" + action, [&, action](const auto & request, auto & response) { connection_action(action, request, response); });
    // One real question to the model, with the credential and the protocol of the connector. Closing the connection stops it.
    server.Post("/api/connections/test", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            const auto connector = input.value("connector", std::string());
            const auto protocol = sparkmoe::connector_protocol(connector);
            const auto model = input.value("model_id", std::string());
            if (model.empty()) throw std::runtime_error("Choose a model for the test.");
            json_response(response, test_connection(protocol, connector_credential(state, connector), model, [&]() { return request.is_connection_closed(); }));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/status", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, status_json(state));
    });
    server.Get("/api/config", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> lock(state.mutex);
        json_response(response, router_config_json(state.router));
    });
    // The data directory does not change after start, so these routes do not take the state lock.
    server.Get("/api/prompt-disk-cache", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, prompt_disk_usage(state.data_directory / "prompt-cache", false));
    });
    server.Post("/api/prompt-disk-cache/clear", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, prompt_disk_usage(state.data_directory / "prompt-cache", true));
    });
    server.Post("/api/config", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const json input = json::parse(request.body);
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (input.contains("revision") && input["revision"] != state.revision) {
                    json_response(response, {{"error", "Settings changed in another window. Reload them before saving."}}, 409);
                    return;
                }
                const router_config previous = state.router;
                const router_config next = router_config_from_json(input, previous);
                validate_router_config(next);
                if (!next.background_model.empty() && std::none_of(state.library.begin(), state.library.end(), [&](const json & model) {
                        return model["id"] == next.background_model && !sparkmoe::is_draft_model(model); })) {
                    throw std::runtime_error("The background model is not in the library.");
                }
                state.router = next;
                ++state.revision;
                try { save_config_locked(state); }
                catch (...) { state.router = previous; --state.revision; throw; }
            }
            json_response(response, {{"ok", true}, {"port", manager_port()}, {"status", status_json(state)}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/recommendation", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, recommendation_json());
    });
    server.Post("/api/browse-model-directory", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::string initial_directory;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                initial_directory = state.router.model_directory;
            }
            json_response(response, browse_models_directory(initial_directory, false, state.native_window ? state.native_window() : nullptr));
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 500);
        }
    });
    server.Get("/api/library", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            if (request.get_param_value("rescan") == "1") {
                std::vector<std::string> directory;
                { std::lock_guard<std::mutex> lock(state.mutex); directory = model_folders(state.router); }
                const auto discovered = scan_model_folders(directory);
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                refresh_model_directory(state, directory, discovered);
                publish_model_directory(state);
            }
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, library_response_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/library", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            const auto input = json::parse(request.body);
            const auto discovered = sparkmoe::discover_models(native_path(input.value("path", std::string())));
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                merge_library_locked(state, discovered, true);
                write_preset_locked(state);
                state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, library_response_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Patch("/api/library", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            const auto input = json::parse(request.body);
            if (input.contains("path") && state.active_requests > 0) throw std::runtime_error("Wait for active requests to finish before moving a model.");
            json relocated;
            if (input.contains("path")) relocated = sparkmoe::discover_models(native_path(input["path"].get<std::string>()));
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto previous = state.library;
                const auto id = input.value("id", std::string());
                auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
                if (model == state.library.end()) throw std::runtime_error("Model not found.");
                if (!relocated.is_null()) {
                    if (relocated.size() != 1) throw std::runtime_error("Choose one model file to update its location.");
                    auto replacement = relocated[0];
                    replacement["id"] = (*model)["id"];
                    replacement["display_name"] = (*model)["display_name"];
                    replacement["favorite"] = (*model)["favorite"];
                    replacement["legacy_ids"] = (*model)["legacy_ids"];
                    *model = replacement;
                }
                if (input.contains("display_name")) {
                    const auto name = input["display_name"].get<std::string>();
                    if (name.empty() || name.size() > 160 || name.find_first_of("\r\n") != std::string::npos) throw std::runtime_error("Enter a model name of up to 160 characters.");
                    (*model)["display_name"] = name;
                }
                if (input.contains("favorite")) (*model)["favorite"] = input["favorite"].get<bool>();
                ++state.revision;
                try {
                    if (!relocated.is_null()) write_preset_locked(state);
                    save_config_locked(state);
                } catch (...) {
                    state.library = previous;
                    --state.revision;
                    if (!relocated.is_null()) write_preset_locked(state);
                    throw;
                }
                ++state.catalog_revision;
                if (!relocated.is_null()) state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, library_response_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Delete("/api/library", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before removing a model."}}, 409); return; }
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto id = request.get_param_value("id");
                auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
                if (model == state.library.end()) throw std::runtime_error("Model not found.");
                const auto previous_library = state.library;
                const auto previous_application = state.application;
                const auto path = (*model)["path"].get<std::string>();
                const bool added = state.removed_paths.insert(path).second;
                state.library.erase(model);
                for (const char * field : {"default_model", "last_loaded_model"}) {
                    if (state.application.value(field, "") == id) state.application[field] = "";
                }
                ++state.revision;
                try {
                    write_preset_locked(state);
                    save_config_locked(state);
                    ++state.catalog_revision;
                } catch (...) {
                    state.library = previous_library;
                    state.application = previous_application;
                    if (added) state.removed_paths.erase(path);
                    --state.revision;
                    write_preset_locked(state);
                    throw;
                }
                state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, library_response_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/application", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> lock(state.mutex);
        auto result = state.application;
        result["revision"] = state.revision;
        json_response(response, result);
    });
    server.Post("/api/application", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            std::lock_guard<std::mutex> lock(state.mutex);
            auto next = state.application;
            for (const auto & field : input.items()) {
                if (field.key() == "revision") {
                    if (field.value() != state.revision) { json_response(response, {{"error", "Settings changed in another window."}}, 409); return; }
                } else if (field.key() == "background_mode" || field.key() == "launch_at_login" || field.key() == "power_saving_on_battery") next[field.key()] = field.value().get<bool>();
                else if (field.key() == "locale") {
                    const auto locale = field.value().get<std::string>();
                    if (locale != "he" && locale != "en") throw std::runtime_error("Choose Hebrew or English.");
                    next[field.key()] = locale;
                }
                else if (field.key() == "default_model") next[field.key()] = field.value().get<std::string>();
                else if (field.key() == "keepalive_seconds") {
                    if (!field.value().is_number_integer() || field.value().get<int>() < 0 || field.value().get<int>() > 600) throw std::runtime_error("Keep-alive must be 0 to 600 seconds.");
                    next[field.key()] = field.value();
                }
                else throw std::runtime_error("Unknown application setting.");
            }
            const auto default_model = next.value("default_model", "");
            if (!default_model.empty() && std::none_of(state.library.begin(), state.library.end(), [&](const auto & model) { return model["id"] == default_model; })) throw std::runtime_error("Default model is not in the library.");
            const auto previous = state.application;
            auto startup = [&](bool enabled) {
#if defined(_WIN32)
                HKEY key = nullptr;
                if (RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, nullptr, 0, KEY_SET_VALUE, nullptr, &key, nullptr) != ERROR_SUCCESS) throw std::runtime_error("Cannot update Windows startup settings.");
                LSTATUS result = ERROR_SUCCESS;
                if (enabled) {
                    const auto command = quote_windows_arg((executable_directory() / L"SparkMoE.exe").wstring());
                    result = RegSetValueExW(key, L"SparkMoE", 0, REG_SZ, reinterpret_cast<const BYTE *>(command.c_str()), static_cast<DWORD>((command.size() + 1) * sizeof(wchar_t)));
                } else { result = RegDeleteValueW(key, L"SparkMoE"); if (result == ERROR_FILE_NOT_FOUND) result = ERROR_SUCCESS; }
                RegCloseKey(key);
                if (result != ERROR_SUCCESS) throw std::runtime_error("Cannot update Windows startup settings.");
#else
                if (enabled) throw std::runtime_error("Launch at sign-in is available on Windows.");
#endif
            };
            const bool startup_changed = previous["launch_at_login"] != next["launch_at_login"];
            if (startup_changed) startup(next.value("launch_at_login", false));
            state.application = next;
            ++state.revision;
            try { save_config_locked(state); }
            catch (...) {
                state.application = previous;
                --state.revision;
                if (startup_changed) startup(previous.value("launch_at_login", false));
                throw;
            }
            state.background_mode = next.value("background_mode", false);
            state.hebrew = next.value("locale", "he") == std::string("he");
            state.keepalive_seconds = next.value("keepalive_seconds", 30);
            state.power_saving_on_battery = next.value("power_saving_on_battery", false);
            next["revision"] = state.revision;
            json_response(response, next);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/events", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        if (!events.subscribe(response)) {
            sparkmoe::send_api_error(response, sparkmoe::api_kind::openai, sparkmoe::spark_error(events.stopped() ? "SE-ENGINE-UNAVAILABLE" : "SE-BUSY-EVENTS"));
            return;
        }
        // The new subscriber gets fresh values at once, not after the next tick.
        {
            std::lock_guard<std::mutex> lock(publisher_mutex);
            publish_now = true;
        }
        publisher_wakeup.notify_one();
    });
    server.Get("/api/ui-preferences", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> lock(state.mutex);
        json_response(response, ui_preferences_json_locked(state));
    });
    // Merges the given values: a key with null is removed, other keys are replaced. A revision, when given, must match.
    server.Post("/api/ui-preferences", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            if (!input.is_object() || !input.contains("values") || !input["values"].is_object()) throw std::runtime_error("Send the preferences as an object named values.");
            std::lock_guard<std::mutex> lock(state.mutex);
            if (input.contains("revision") && input["revision"] != state.revision) { json_response(response, {{"error", "Settings changed in another window."}}, 409); return; }
            auto next = state.ui;
            for (const auto & field : input["values"].items()) {
                const auto & key = field.key();
                if (key.empty() || key.size() > 64 || !std::all_of(key.begin(), key.end(), [](unsigned char c) { return std::isalnum(c) || c == '.' || c == '_' || c == '-'; })) throw std::runtime_error("A preference name may use letters, digits, dots, dashes and underscores, at most 64 characters.");
                const auto & value = field.value();
                if (key == "theme" && !(value.is_null() || value == "light" || value == "dark" || value == "system")) throw std::runtime_error("Choose a light, dark or system theme.");
                if (key == "level" && !(value.is_null() || value == "basic" || value == "advanced" || value == "developer")) throw std::runtime_error("Choose the basic, advanced or developer level.");
                if (value.is_null()) next.erase(key);
                else next[key] = value;
            }
            if (next.dump().size() > 256 * 1024) throw std::runtime_error("UI preferences are limited to 256 KB.");
            const auto previous = state.ui;
            state.ui = std::move(next);
            ++state.revision;
            try { save_config_locked(state); }
            catch (...) {
                state.ui = previous;
                --state.revision;
                throw;
            }
            json_response(response, ui_preferences_json_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/model-profile", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto model = request.get_param_value("model");
            validate_model_id(model);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, model_profile_response(state, model));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    auto save_profile = [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const bool reset = request.method == "DELETE";
            const json input = reset ? json::object() : json::parse(request.body);
            const auto requested = reset ? request.get_param_value("model") : input.value("model", std::string());
            validate_model_id(requested);
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto model = canonical_model(state, requested);
            const json revision = reset && request.has_param("revision") ? json(std::stoull(request.get_param_value("revision"))) : input.value("revision", json(nullptr));
            if (!revision.is_null() && revision != state.profile_revisions[model]) {
                json_response(response, {{"error", "Model settings changed in another window. Reload them before saving."}}, 409);
                return;
            }
            const auto previous = state.overrides;
            if (reset) state.overrides.erase(model);
            else {
                const json changes = input.value("profile", json::object());
                if (!changes.is_object()) throw std::runtime_error("Model settings must be an object.");
                auto recipe = recipe_locked(state, model);
                for (const auto & field : changes.items()) {
                    if (!recipe.contains(field.key())) throw std::runtime_error("Unknown model setting: " + field.key());
                    recipe[field.key()] = field.value();
                }
                validate_profile(profile_from_json(recipe, state.default_profile));
                json overrides = state.overrides.count(model) ? state.overrides[model] : json::object();
                overrides.update(changes);
                state.overrides[model] = overrides;
            }
            ++state.profile_revisions[model];
            ++state.revision;
            try { save_config_locked(state); }
            catch (...) { state.overrides = previous; --state.profile_revisions[model]; --state.revision; throw; }
            auto result = model_profile_response(state, model);
            result["ok"] = true;
            result["router_reloaded"] = false;
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Post("/api/model-profile", save_profile);
    server.Delete("/api/model-profile", save_profile);
    server.Post("/api/model-apply", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            const auto model = input.value("model", std::string());
            prepare_model(state, model, prepare_mode::apply);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, model_profile_response(state, model));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/start", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> lock(state.mutex);
            start_router_locked(state);
            json_response(response, {{"ok", true}});
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
        }
    });
    server.Post("/api/restart", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before restarting the server."}}, 409); return; }
            int next_port;
            { std::lock_guard<std::mutex> lock(state.mutex); next_port = state.router.manager_port; }
            const bool moves = next_port != manager_port();
            if (moves && !port_free(next_port)) {
                json_response(response, {{"error", "Another program uses the new port, or Windows keeps it for itself. Choose another one."}, {"code", "port-in-use"}}, 409);
                return;
            }
            save_conversations_before_stop(state);
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                stop_router_locked(state);
                start_router_locked(state);
            }
            json_response(response, {{"ok", true}, {"manager_port", next_port}});
            if (moves) {
                // This answer still goes out. Then the HTTP server ends and starts again on the new port.
                desktop.allow_port(next_port);
                int idle = 0;
                if (state.next_manager_port.compare_exchange_strong(idle, next_port)) {
                    state.stop_events();
                    server.stop();
                }
            }
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
        }
    });
    server.Post("/api/stop", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> operation(state.operation_mutex);
        if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before stopping the server."}}, 409); return; }
        save_conversations_before_stop(state);
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_router_locked(state);
        json_response(response, {{"ok", true}});
    });
    server.Post("/api/shutdown", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        append_log(state, "Spark Edge shutdown requested");
        json_response(response, {{"ok", true}});
        stop_http_server(state, server);
    });
    server.Post("/api/open", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        if (state.open_ui) state.open_ui();
        json_response(response, {{"ok", true}});
    });
    server.Get("/api/log-sessions", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, log_sessions_json(state));
    });
    server.Get("/api/logs", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const std::string session = request.has_param("session") ? request.get_param_value("session") : "";
            const bool has_offset = request.has_param("offset");
            const uint64_t offset = has_offset ? std::stoull(request.get_param_value("offset")) : 0;
            const size_t requested_limit = request.has_param("limit") ?
                static_cast<size_t>(std::stoull(request.get_param_value("limit"))) : 131072;
            const size_t limit = std::max<size_t>(1, std::min(requested_limit, max_log_read_bytes));
            json_response(response, read_log_json(state, session, offset, has_offset, limit));
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
        }
    });
    server.Get("/api/logs/download", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::filesystem::path path;
            std::string session;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                session = request.has_param("session") ? request.get_param_value("session") : state.log_session;
                path = resolve_log_session(state, session);
            }
            std::ifstream input(path, std::ios::binary);
            std::ostringstream content;
            content << input.rdbuf();
            response.set_header("Content-Disposition", "attachment; filename=\"" + session + "\"");
            response.set_content(content.str(), "text/plain; charset=utf-8");
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
        }
    });
    server.Get("/api/diagnostics", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json diagnostic;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            diagnostic = {
                {"sparkmoe_version", SPARKMOE_VERSION},
                {"router", router_config_json(state.router)},
                {"profile_count", state.overrides.size()},
                {"log_session", state.log_session},
#if defined(_WIN32)
                {"platform", "windows"},
#else
                {"platform", "posix"},
#endif
                {"privacy", "No prompts, generated text, API keys, tokens, usernames, or model contents are collected."},
            };
            diagnostic["router"].erase("model_directory");
            diagnostic["router"].erase("extra_model_directories");
        }
        response.set_header("Content-Disposition", "attachment; filename=spark-edge-diagnostics.json");
        json_response(response, diagnostic);
    });
    server.Get("/api/diagnostics/bundle", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            json metrics;
            { std::lock_guard<std::mutex> lock(metrics_mutex); metrics = latest_metrics; }
            response.set_content(diagnostics_bundle(state, metrics), "application/zip");
            response.set_header("Content-Disposition", "attachment; filename=\"spark-edge-diagnostics-" + timestamp_string(true) + ".zip\"");
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 500); }
    });
    // The newest generation requests first: who, when, how long and how many tokens. Never their text.
    server.Get("/api/requests", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const size_t limit = request.has_param("limit") ? static_cast<size_t>(std::stoul(request.get_param_value("limit"))) : 200;
            json_response(response, state.requests->list(std::min<size_t>(limit, 1000)));
        } catch (const std::exception &) { json_response(response, {{"error", "The limit must be a number."}}, 400); }
    });
    // Starts every counter of the engine and the charts from zero.
    server.Post("/api/activity/reset", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        int port;
        { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
        httplib::Client client("127.0.0.1", port);
        client.set_connection_timeout(1);
        client.set_read_timeout(5);
        json reset = json::array();
        const auto runtime = router_models(port);
        for (const auto & model : runtime) {
            const auto id = model.value("id", std::string());
            const auto status = model_status(runtime, id);
            if (status != "loaded" && status != "sleeping") continue;
            const auto result = client.Post("/sparkmoe/v1/paging/reset-stats?autoload=0&model=" + httplib::encode_uri_component(id), json({{"model", id}}).dump(), "application/json");
            if (result && result->status == 200) reset.push_back(id);
        }
        state.activity.clear();
        json_response(response, {{"ok", true}, {"models", reset}});
    });
    // Sends a request on to the engine. The caller already checked who sent it.
    auto forward = [&](const httplib::Request & incoming, httplib::Response & response, const std::optional<sparkmoe::access_grant> & grant, bool network) {
        httplib::Request request = incoming;
        // the engine has no keys of its own, so the key of the program stays here
        request.headers.erase("Authorization");
        request.headers.erase("x-api-key");
        const bool generation = is_generation(request);
        const bool control = request.path == "/models/load" || request.path == "/models/unload";
        const auto api = sparkmoe::api_kind_for(request.path);
        try {
            if (request.method == "GET" && (request.path == "/v1/models" || request.path == "/models")) {
                json_response(response, public_models(state, request.path == "/models"));
                return;
            }
            int port;
            { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
            if (!generation && !control) {
                sparkmoe::proxy_options options;
                if (request.method == "GET" && request.path == "/v1/stream") {
                    // the app connects again to an answer that it left
                    if (auto row = state.requests->reattach(request.get_param_value("conv_id"))) options.observer = std::make_shared<request_follower>(state, std::move(row), std::string());
                }
                sparkmoe::proxy_request(request, response, port, options);
                return;
            }
            json body;
            try { body = json::parse(request.body); }
            catch (const json::parse_error &) { throw sparkmoe::spark_error("SE-REQ-INVALID-JSON"); }
            if (!body.is_object()) throw sparkmoe::spark_error("SE-REQ-INVALID", "The request body must be a JSON object.");
            std::string model = body.value("model", "");
            if (request.path == "/models/unload") {
                std::string id;
                {
                    std::lock_guard<std::mutex> operation(state.operation_mutex);
                    {
                        std::lock_guard<std::mutex> lock(state.mutex);
                        id = canonical_model(state, model);
                        if (state.model_requests.count(id)) throw sparkmoe::spark_error("SE-BUSY-ACTIVE-REQUESTS");
                    }
                    httplib::Client client("127.0.0.1", port);
                    client.set_connection_timeout(1);
                    client.set_read_timeout(30);
                    const auto result = client.Post("/models/unload", json({{"model", id}}).dump(), "application/json");
                    if (!result) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
                    if (result->status != 200) throw sparkmoe::upstream_error(result->status, result->body);
                }
                for (int attempt = 0; attempt < 300; ++attempt) {
                    if (model_status(router_models(port), id) == "unloaded") { json_response(response, {{"success", true}}); return; }
                    std::this_thread::sleep_for(std::chrono::milliseconds(100));
                }
                throw sparkmoe::spark_error("SE-BUSY-UNLOADING");
            }
            bool background = false;
            if (generation) {
                const bool alias = model == background_model_alias;
                if (alias) model.clear();
                background = alias || lowercase(request.get_header_value("X-Spark-Priority")) == "background";
                if (background) model = background_target(state, model, request.body.size());
            }
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (model.empty()) model = state.application.value("default_model", "");
                if (model.empty() && state.library.size() == 1) model = state.library[0]["id"].get<std::string>();
                model = canonical_model(state, model);
            }
            if (request.path == "/models/load") {
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                prepare_model(state, model, prepare_mode::apply);
                json_response(response, {{"success", true}});
                return;
            }
            sparkmoe::proxy_options options;
            options.stream = body.value("stream", false);
            const auto admitted = std::make_shared<std::atomic<bool>>(false);
            std::shared_ptr<request_follower> follower;
            if (request.path.find("/input_tokens") == std::string::npos) {
                sparkmoe::request_info info;
                info.source = sparkmoe::source_from_headers(request.get_header_value("User-Agent"), request.get_header_value("originator"), background);
                if (grant && grant->connector) info.source = {"agent", grant->id, sparkmoe::connector_name(grant->id), false};
                else if (grant && info.source.kind != "agent") info.source = {"api", "", grant->name, false};
                else if (network && info.source.kind != "agent") info.source.kind = "api";
                info.source.network = network;
                info.protocol = request.path.find("/chat/") != std::string::npos ? "chat" : request.path.find("/messages") != std::string::npos ? "messages" :
                    request.path.find("/responses") != std::string::npos ? "responses" : "completion";
                info.model = model;
                info.conversation = request.get_header_value(background ? "X-Spark-Conversation" : "X-Conversation-Id").substr(0, 128);
                info.stream = options.stream;
                follower = std::make_shared<request_follower>(state, state.requests->start(std::move(info)), model);
                options.observer = follower;
                state.requests_changed();
            }
            options.admit = [&state, model, admitted, follower](const std::function<bool()> & stopped) {
                auto lease = admit_request(state, model, stopped);
                admitted->store(true);
                int port;
                { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
                if (follower) follower->admitted(port);
                return sparkmoe::admission{std::move(lease), port};
            };
            options.status = [&state, model, admitted]() { return wait_status(state, model, admitted->load()); };
            options.api = api;
            options.keepalive_seconds = state.keepalive_seconds;
            options.read_timeout_seconds = generation_timeout_seconds;
            httplib::Request forwarded = request;
            body["model"] = model;
            forwarded.body = body.dump();
            sparkmoe::proxy_request(forwarded, response, port, options);
        } catch (const sparkmoe::spark_error & error) {
            sparkmoe::send_api_error(response, api, error);
        } catch (const std::exception & error) {
            sparkmoe::send_api_error(response, api, sparkmoe::spark_error("SE-REQ-INVALID", std::string(error.what())));
        }
    };
    auto refuse_key = [&](const httplib::Request & request, httplib::Response & response) {
        sparkmoe::send_api_error(response, sparkmoe::api_kind_for(request.path), sparkmoe::spark_error("SE-AUTH-INVALID-KEY"));
        response.set_header("WWW-Authenticate", "Bearer");
    };
    network_listener network([&](httplib::Server & other) {
        other.new_task_queue = []() { return new httplib::ThreadPool(4, 32); };
        other.set_payload_max_length(64 * 1024 * 1024);
        const auto handler = [&](const httplib::Request & request, httplib::Response & response) {
            // Always a key that the user made. The credentials of the connectors stay on this computer.
            const auto grant = state.access->check(request_token(request));
            if (!grant || grant->connector) { refuse_key(request, response); return; }
            if (!network_route(request.method, request.path)) {
                json_response(response, {{"error", {{"message", "This address is not open to other computers."}, {"type", "not_found_error"}}}}, 404);
                return;
            }
            forward(request, response, grant, true);
        };
        other.Get(R"(/.*)", handler);
        other.Post(R"(/.*)", handler);
        other.set_exception_handler([](const auto &, auto & response, std::exception_ptr) { json_response(response, {{"error", "Internal error."}}, 500); });
    });
    auto start_network = [&]() {
        const bool open = network.start(manager_port());
        append_log(state, open ? "Other computers on the network can use the API now, with an access key" : "Cannot open port " + std::to_string(manager_port()) + " to the network");
        return open;
    };
    auto access_json = [&]() {
        json value = state.access->list();
        json urls = json::array();
        if (value["network"].get<bool>()) for (const auto & address : network_addresses()) urls.push_back("http://" + address + ":" + std::to_string(manager_port()) + "/v1");
        value["network"] = {{"enabled", value["network"]}, {"listening", network.listening()}, {"urls", urls}};
        return value;
    };
    auto access_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json(const json &)> & action) {
        if (!authorize(request, response)) return;
        try {
            json result = action(request.body.empty() ? json::object() : json::parse(request.body));
            result["access"] = access_json();
            events.publish("access", result["access"]);
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/access", [&](const httplib::Request & request, httplib::Response & response) {
        if (authorize(request, response)) json_response(response, access_json());
    });
    // The answer has the key itself. It is not kept, so no other answer can show it again.
    server.Post("/api/access/keys", [&](const httplib::Request & request, httplib::Response & response) {
        access_action(request, response, [&](const json & input) { return state.access->create(input.value("name", std::string())); });
        response.set_header("Cache-Control", "no-store");
    });
    server.Post("/api/access/keys/remove", [&](const httplib::Request & request, httplib::Response & response) {
        access_action(request, response, [&](const json & input) {
            if (!state.access->remove(input.value("id", std::string()))) throw std::runtime_error("There is no such key.");
            if (!state.access->network()) network.stop();
            return json{{"ok", true}};
        });
    });
    server.Post("/api/access/network", [&](const httplib::Request & request, httplib::Response & response) {
        access_action(request, response, [&](const json & input) {
            const bool enabled = input.at("enabled").get<bool>();
            state.access->set_network(enabled);
            if (!enabled) network.stop();
            else if (!network.listening() && !start_network()) {
                state.access->set_network(false);
                throw std::runtime_error("Windows did not let Spark Edge open this port to the network.");
            }
            return json{{"ok", true}};
        });
    });
    auto proxy = [&](const httplib::Request & request, httplib::Response & response) {
        if (!origin_allowed(request, state)) {
            if (is_generation(request) || request.path.rfind("/models/", 0) == 0) sparkmoe::send_api_error(response, sparkmoe::api_kind_for(request.path), sparkmoe::spark_error("SE-AUTH-ORIGIN"));
            else json_response(response, {{"error", "Request origin is not allowed."}}, 403);
            return;
        }
        set_cors_headers(request, response);
        if (request.method == "GET" && sparkmoe::serve_next_ui(request, response)) return;
        if (request.method == "GET" && sparkmoe::serve_ui_asset(request, response)) return;
        if (request.path.rfind("/api/", 0) == 0) { json_response(response, {{"error", "Unknown management endpoint."}}, 404); return; }
        auto token = request_token(request);
        // A program that cannot send a key has it in its address: /connect/<key>/v1/...
        const std::string prefix = "/connect/";
        std::optional<httplib::Request> direct;
        if (request.path.rfind(prefix, 0) == 0) {
            const auto end = request.path.find('/', prefix.size());
            token = request.path.substr(prefix.size(), end == std::string::npos ? end : end - prefix.size());
            direct = request;
            direct->path = end == std::string::npos ? "/" : request.path.substr(end);
            const auto target_end = request.target.find('/', prefix.size());
            direct->target = target_end == std::string::npos ? "/" : request.target.substr(target_end);
        }
        const auto grant = state.access->check(token);
        if (direct && !grant) { refuse_key(request, response); return; }
        // With a key, programs on this computer must show it too. A health check says nothing about the models.
        const bool health = request.method == "GET" && (request.path == "/health" || request.path == "/v1/health");
        if (!grant && state.access->required() && !health && !from_own_page(request)) { refuse_key(request, response); return; }
        forward(direct ? *direct : request, response, grant, false);
    };
    server.Get(R"(/.*)", proxy);
    server.Post(R"(/.*)", proxy);
    server.Delete(R"(/.*)", proxy);
    server.Patch(R"(/.*)", proxy);
    server.Put(R"(/.*)", proxy);
    server.set_exception_handler([](const auto &, auto & response, std::exception_ptr error) {
        try {
            if (error) std::rethrow_exception(error);
        } catch (const std::exception & exception) {
            json_response(response, {{"error", exception.what()}}, 500);
        }
    });

    const std::string initial_route = state.library.empty() ? "/#/sparkmoe" : "/";
    state.native_window = [&]() { return desktop.native_handle(); };
    state.open_ui = [&]() { if (!desktop_ready || !desktop.show()) open_browser(manager_port(), initial_route); };
    // The Open item of the tray menu shows the main UI, also when the window is on the new UI.
    state.open_main_ui = [&]() { if (!desktop_ready || !desktop.show_page(initial_route)) open_browser(manager_port(), initial_route); };
    state.open_next_ui = [&]() { if (!desktop_ready || !desktop.show_page("/next/")) open_browser(manager_port(), "/next/"); };
    if (!server.bind_to_port("127.0.0.1", manager_port())) {
        append_log(state, "The Spark Edge application port is already in use.");
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_router_locked(state);
        return 1;
    }
    save_endpoint(state);
    if (state.access->network()) start_network();
#if defined(_WIN32)
    notification_area tray(state, server);
    const bool tray_enabled = std::getenv("SPARKMOE_NO_TRAY") == nullptr;
    if (tray_enabled) append_log(state, tray.start() ? "Notification area icon ready" : "Notification area icon unavailable");
#endif
    std::thread window_thread([&]() {
        if (std::getenv("SPARKMOE_NO_BROWSER")) return;
        for (int attempt = 0; attempt < 100 && !server.is_running(); ++attempt) std::this_thread::sleep_for(std::chrono::milliseconds(25));
        if (!server.is_running()) return;
        sparkmoe::desktop_window::options options;
        options.url = "http://127.0.0.1:" + std::to_string(manager_port()) + initial_route;
        options.user_data_directory = state.data_directory / "WebView2";
        options.keep_in_background = [&]() { return state.background_mode.load(); };
        options.use_hebrew = [&]() { return state.hebrew.load(); };
        options.has_active_requests = [&]() { return state.active_requests.load() > 0; };
        options.request_shutdown = [&]() { stop_http_server(state, server); };
        options.log = [&](const std::string & message) { append_log(state, message); };
        options.browser_fallback = [&]() { open_browser(manager_port(), initial_route); };
        desktop_ready = std::getenv("SPARKMOE_BROWSER_ONLY") == nullptr && desktop.start(std::move(options));
        if (!desktop_ready) open_browser(manager_port(), initial_route);
    });
    std::mutex watcher_mutex;
    std::condition_variable watcher_wakeup;
    bool stop_watcher = false;
    std::thread model_watcher([&]() {
        auto directory = std::move(initial_directory);
        auto indexed = std::move(initial_files);
        auto previous = indexed;
        std::string last_error;
        // every model is measured for the settings of this revision
        uint64_t measured_revision = 0;
        std::unique_lock<std::mutex> wait(watcher_mutex);
        while (!watcher_wakeup.wait_for(wait, std::chrono::seconds(1), [&]() { return stop_watcher; })) {
            wait.unlock();
            try {
                std::vector<std::string> next_directory;
                { std::lock_guard<std::mutex> lock(state.mutex); next_directory = model_folders(state.router); }
                auto files = model_folders_snapshot(next_directory);
                // Wait for two identical snapshots before inspecting a file being copied.
                const bool changed = files == previous && (directory != next_directory || indexed != files);
                const auto discovered = changed ? scan_model_folders(next_directory) : json::array();
                std::unique_lock<std::mutex> operation(state.operation_mutex, std::try_to_lock);
                if (operation.owns_lock()) {
                    if (changed) {
                        refresh_model_directory(state, next_directory, discovered);
                        directory = next_directory;
                        indexed = files;
                    }
                    publish_model_directory(state);
                    last_error.clear();
                }
                previous = std::move(files);
#if defined(_WIN32)
                apply_power_policy(state);
#endif
                // Measure one model per tick while no request runs, so model settings show measured plans before the first load.
                uint64_t revision;
                { std::lock_guard<std::mutex> lock(state.mutex); revision = state.revision; }
                if (state.active_requests == 0 && revision != measured_revision && !measure_next_model(state)) measured_revision = revision;
            } catch (const std::exception & error) {
                if (last_error != error.what()) append_log(state, std::string("Model folder refresh failed: ") + error.what());
                last_error = error.what();
            }
            wait.lock();
        }
    });
    // Reads the live state once a second while a window listens on /api/events.
    std::thread event_publisher([&]() {
        std::map<std::string, engine_sample> samples;
        std::string last_error;
        int unwatched = 0;
        std::unique_lock<std::mutex> wait(publisher_mutex);
        while (true) {
            publisher_wakeup.wait_for(wait, std::chrono::seconds(1), [&]() { return stop_publisher || publish_now; });
            if (stop_publisher) break;
            publish_now = false;
            if (events.subscribers() == 0) {
                // Without a window the charts still get the numbers of running requests, at a slower pace.
                if (state.active_requests == 0) { samples.clear(); continue; }
                if (++unwatched % 3 != 0) continue;
                wait.unlock();
                try {
                    const json models = public_models(state, true);
                    int port;
                    { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
                    observe_requests(state, models["data"], live_metrics(port, models["data"], samples, state.activity));
                } catch (const std::exception &) {}
                wait.lock();
                continue;
            }
            unwatched = 0;
            wait.unlock();
            try {
                auto metrics = publish_live_state(state, events, downloads, samples);
                {
                    std::lock_guard<std::mutex> lock(metrics_mutex);
                    latest_metrics = std::move(metrics);
                }
                events.publish("conversations", {{"revision", conversations.revision()}});
                events.publish("mcp", mcp_servers->list());
                events.publish("access", access_json());
                last_error.clear();
            } catch (const std::exception & error) {
                if (last_error != error.what()) append_log(state, std::string("Live events failed: ") + error.what());
                last_error = error.what();
            }
            wait.lock();
        }
    });
    bool ok;
    while (true) {
        ok = server.listen_after_bind();
        int next_port = state.next_manager_port;
        if (next_port <= 0) break;
        // A changed port: the same server goes on at the new address.
        const int previous_port = manager_port();
        if (!server.bind_to_port("127.0.0.1", next_port)) {
            append_log(state, "Cannot move to port " + std::to_string(next_port) + ", so Spark Edge stays on port " + std::to_string(previous_port));
            next_port = previous_port;
            if (!server.bind_to_port("127.0.0.1", next_port)) break;
            std::lock_guard<std::mutex> lock(state.mutex);
            state.router.manager_port = previous_port;
            ++state.revision;
            try { save_config_locked(state); } catch (const std::exception &) {}
        }
        listening_port() = next_port;
        stopping_tools = false;
        events.resume();
        // An exit that came in the meantime wins.
        int moving = state.next_manager_port;
        if (moving <= 0 || !state.next_manager_port.compare_exchange_strong(moving, 0)) { server.stop(); break; }
        append_log(state, "Spark Edge is now on port " + std::to_string(next_port));
        save_endpoint(state);
        if (state.access->network()) start_network();
        desktop.move_to_port(next_port);
    }
    network.stop();
    events.stop();
    {
        std::lock_guard<std::mutex> lock(publisher_mutex);
        stop_publisher = true;
    }
    publisher_wakeup.notify_one();
    event_publisher.join();
    {
        std::lock_guard<std::mutex> lock(watcher_mutex);
        stop_watcher = true;
    }
    watcher_wakeup.notify_one();
    model_watcher.join();
    if (window_thread.joinable()) window_thread.join();
    desktop.stop();
#if defined(_WIN32)
    if (tray_enabled) tray.stop();
#endif
    save_conversations_before_stop(state);
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_router_locked(state);
    }
    return ok ? 0 : 1;
}

} // namespace

#if defined(_WIN32)
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    SetCurrentProcessExplicitAppUserModelID(L"SparkMoE.Desktop");
    std::wstring mutex_name = L"Local\\SparkMoEManager";
    if (manager_port() != default_manager_port) {
        mutex_name += L"-" + std::to_wstring(manager_port());
    }
    HANDLE instance = CreateMutexW(nullptr, TRUE, mutex_name.c_str());
    if (!instance) {
        return 1;
    }
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        CloseHandle(instance);
        httplib::Client client("127.0.0.1", running_manager_port());
        client.set_connection_timeout(0, 500000);
        client.Post("/api/open", "{}", "application/json");
        return 0;
    }
    const int result = run_manager();
    ReleaseMutex(instance);
    CloseHandle(instance);
    return result;
}
#else
int main() {
    return run_manager();
}
#endif
