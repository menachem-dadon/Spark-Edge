// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "httplib.h"
#include "access-keys.h"
#include "model-library.h"
#include "model-parts.h"
#include "model-artwork.h"
#include "http-facade.h"
#include "api-errors.h"
#include "desktop-notices.h"
#include "desktop-window.h"
#include "connections.h"
#include "conversations.h"
#include "child-process.h"
#include "pdf-printer.h"
#include "projects.h"
#include "reasoning-depth.h"
#include "voice.h"
#include "prompts.h"
#include "sampling-profiles.h"
#include "mcp-hub.h"
#include "tool-center.h"
#include "downloads.h"
#include "engine-packages.h"
#include "event-hub.h"
#include "event-log.h"
#include "hardware.h"
#include "launch-request.h"
#include "load-progress.h"
#include "memory-measure.h"
#include "request-log.h"
#include "supervisor.h"
#include "windows-shell.h"
#include "zip-store.h"
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cctype>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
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
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <tuple>
#include <unordered_set>
#include <utility>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <iphlpapi.h>
#include <shellapi.h>
#include <commctrl.h>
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

constexpr int default_manager_port = 7272;
// The port of the application before revision 5 of the defaults.
constexpr int old_manager_port = 18080;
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
void use_own_port([[maybe_unused]] socket_t sock) {
#if !defined(_WIN32)
    // Old connections hold the port for a minute after an exit. With this the next start gets it, unless a program listens on it.
    httplib::set_socket_opt(sock, SOL_SOCKET, SO_REUSEADDR, 1);
#endif
}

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
    // "auto" plans the expert cache, "fixed" loads it with exactly the size in cache. Empty, as in older profiles, follows memory_mode.
    std::string cache_mode;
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
    json chat_reasoning = json::object();
    std::string knowledge_cutoff;
    // Whether the chat adds the time and its short instructions: auto, on or off.
    std::string chat_context = "auto";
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
    int image_max_tokens = 256;
    // Not saved: whether the memory plan of a resolved profile came from a measurement of the model.
    bool memory_measured = false;
    // Not saved: the small plan of a model that runs next to another one: a short context and no prompt cache.
    bool compact = false;
    // Not saved: the careful load after crashes: no expert streaming, no draft methods, no graphics card and a short context.
    bool careful = false;
};

// Settings saved before this revision can hold old defaults (migrate_defaults lists them).
constexpr int defaults_revision = 5;

// The application settings of a new installation.
json default_application() {
    return {{"background_mode", true}, {"launch_at_login", false}, {"default_model", ""}, {"last_loaded_model", ""}, {"locale", "he"}, {"keepalive_seconds", 30},
        {"power_saving_on_battery", false}, {"process_priority", "high"}, {"memory_reserve_mib", 0}, {"backup_enabled", false}, {"backup_directory", ""},
        {"log_retention_days", 7}, {"log_total_mib", 200}, {"log_level", "info"}, {"log_content", false}, {"trash_days", 30}, {"update_check", true},
        {"notifications", true}, {"quick_ask_keys", "Ctrl+Shift+Space"}, {"recent_models", json::array()}};
}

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
    json application = default_application();
    // What the background jobs did: the last backup, the last check for a new version, and the one copy of the conversations from
    // before wave UI-11. Saved, but not settings, so they do not change the revision.
    json maintenance = {{"backup", {{"last_ms", 0}, {"file", ""}, {"error", ""}, {"running", false}}},
        {"update", {{"checked_ms", 0}, {"current", SPARKMOE_VERSION}, {"latest", ""}, {"available", false}, {"url", ""}, {"error", ""}}},
        {"first_copy", {{"done", false}, {"folder", ""}, {"error", ""}}}};
    // The measured read speed of each drive, by its root such as "C:\\".
    json drive_speeds = json::object();
    std::mutex measure_mutex;
    // A settings file that the user chose to import, until they apply it.
    json pending_import;
    std::string pending_import_token;
    int64_t pending_import_ms = 0;
    std::unique_ptr<sparkmoe::memory_measurements> measurements;
    std::unique_ptr<sparkmoe::load_progress> load_times;
    // The files on Hugging Face that add sight or hearing to the models of the library.
    std::unique_ptr<sparkmoe::model_parts> parts;
    std::unordered_set<std::string> loaded_models;
    // The memory in MiB that each running model holds. Its own plan counts it as free, because a reload gives it back.
    std::map<std::string, uint64_t> model_memory;
    // The expert cache sizes in MiB that were set while the model runs, until its next load.
    std::map<std::string, int> live_cache;
    // One change of a running cache at a time, so the last size that was saved is the one that stays.
    std::mutex cache_mutex;
    // Two models that the user compares side by side. Both stay loaded, also above the limit of models, while they are used.
    // loaded: the second one was loaded for this, so it leaves at the end.
    struct { std::string first, second; bool loaded = false; int64_t used_ms = 0; } pair;
    // The models that use only a part of the processor now, with the number of models that share it (share_processor).
    std::map<std::string, int> cpu_shares;
    std::mutex share_mutex;
    json last_model_status = json::array();
    // Why the last load of each model failed in this run of the engine (load_failure_reason), with "key" = model and engine port of that load.
    std::map<std::string, json> model_failures;
    // What to do after a crash of the model server or of a model process (watch_engine).
    sparkmoe::crash_guard crashes;
    int64_t last_crash_ms = 0;
    // A start sets it and a stop that was asked for clears it, so a model server that ends while it is set has crashed.
    bool engine_wanted = false;
    // The model server crashed and the supervisor did not count it yet, with the models that ran.
    bool engine_crashed = false;
    std::vector<std::string> crashed_with;
    // When the crashed model server starts again, or 0.
    int64_t engine_retry_ms = 0;
    // The models that load again after their process crashed: when, and the restore_generation of the crash.
    std::map<std::string, std::pair<int64_t, uint64_t>> model_retries;
    // The crash of each model that was counted last, as "key" in model_failures.
    std::map<std::string, std::string> counted_crashes;
    // The models that the user loads carefully after crashes (model_profile::careful), until a normal load.
    std::unordered_set<std::string> careful_models;
    std::unique_ptr<sparkmoe::known_good> known_good;
    // A stop, a restart or an exit that waits for the running requests. Empty action: none.
    struct { std::string action; int64_t deadline_ms = 0; bool now = false, cancelled = false; } drain;
    std::condition_variable drain_wakeup;
    // When the user asked to stop each model, or the model server (an empty name), so an answer that ends in the middle says why.
    std::map<std::string, int64_t> stops_asked;
    // The model whose load failed last, until the next action on models. The engine strip shows only this failure.
    std::string last_failure;
    // The models that ran when the model server stopped, the main one first. The restore worker loads them again after the next start.
    std::vector<std::string> restore_models;
    std::vector<std::string> restore_left;   // of the restore that runs now: the models that did not load yet
    bool restore_pending = false;
    // Changes with every new start and every action on models, so a restore that runs stops between two models.
    uint64_t restore_generation = 0;
    // When the list of models was read last from the router.
    int64_t models_read_ms = 0;
    // True while the restore worker calls prepare_model. Guarded by operation_mutex.
    bool restoring = false;
    // The model that the restore worker loads now, for the engine strip.
    std::string reloading;
    std::condition_variable restore_wakeup;
    std::string engine_id;
    std::mutex engine_download_mutex;
    std::unordered_set<std::string> removed_paths;
    // Models whose file was deleted: their settings by file name and size, until the file comes back (forget_model_locked).
    json forgotten_models = json::array();
    // The last removal of deleted models, for a short notice in the window. Not saved.
    json removed_notice = json::object();
    json model_images = json::object();
    uint64_t revision = 1;
    uint64_t catalog_revision = 1;
    bool catalog_reload_pending = false;
    std::mutex operation_mutex;
    std::atomic<int> active_requests{0};
    std::map<std::string, int> model_requests;
    // When each model got a request and was loaded last, in Unix milliseconds. model-times.json keeps them; times_changed: not saved yet.
    std::map<std::string, int64_t> model_last_used;
    std::map<std::string, int64_t> model_last_loaded;
    bool times_changed = false;
    // The models whose load was asked for. A model that comes back after a restart, or that loads for the work in the background, is not here.
    std::unordered_set<std::string> loads_asked;
    // The memory of each model that streams its experts now: {bytes, cache_bytes}, or null for a model that is whole in memory.
    std::map<std::string, json> streaming_memory;
    // What library_need found for each model, for the settings and measurements that needs_for names.
    std::map<std::string, json> needs;
    std::array<uint64_t, 3> needs_for{};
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
    // Wakes the background jobs (backup, update check, old logs) after their settings changed. Set by run_manager.
    std::function<void()> maintenance_wakeup;
    std::function<void()> open_ui;
    // Opens the window at a place of the UI, for example "/#/models".
    std::function<void(const std::string &)> open_route;
    // Shows the small window for a quick question. toggle: hides it when the user works in it.
    std::function<void(bool toggle)> quick_ask;
    // The shortcut of the small window changed in the settings.
    std::function<void()> hotkey_changed;
    // ready, off, taken (another program has the shortcut) or unavailable (no icon next to the clock, so nothing listens).
    std::atomic<const char *> quick_ask_state{"unavailable"};
    std::unique_ptr<sparkmoe::desktop_notices> notices;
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
    std::unique_ptr<sparkmoe::event_log> log;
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

using sparkmoe::log_level;

// A line in the session log, next to the lines of the engine.
void session_line(app_state & state, const std::string & message) {
    std::lock_guard<std::mutex> lock(state.log_mutex);
    if (state.log && !state.log_path.empty()) state.log->line(state.log_path, '[' + timestamp_string(false) + "] Spark Edge: " + message);
}

// One event of the manager: a line in its own log (event-log.h), and also in the session log unless it is only a detail.
// Never waits for the drive. Never the text of a request or an answer: that goes only to session_line.
void log_event(app_state & state, log_level level, const std::string & component, const std::string & event, const std::string & message, json fields = json::object()) {
    if (level <= log_level::info) session_line(state, message);
    if (state.log) state.log->write(level, component, event, message, std::move(fields));
}

void append_log(app_state & state, const std::string & message) {
    log_event(state, log_level::info, "manager", "message", message);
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
        {"cache_mode", profile.cache_mode},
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
        {"chat_reasoning", profile.chat_reasoning},
        {"knowledge_cutoff", profile.knowledge_cutoff},
        {"chat_context", profile.chat_context},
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
    profile.cache_mode = input.value("cache_mode", profile.cache_mode);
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
    profile.chat_reasoning = input.value("chat_reasoning", profile.chat_reasoning);
    profile.knowledge_cutoff = input.value("knowledge_cutoff", profile.knowledge_cutoff);
    profile.chat_context = input.value("chat_context", profile.chat_context);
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

// The user chose the size of the expert cache, so the plan does not change it and saved prompts do not borrow from it.
bool fixed_cache(const model_profile & profile) {
    return profile.cache > 0 && (profile.cache_mode == "fixed" || (profile.cache_mode.empty() && profile.memory_mode == "manual"));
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
    // what the engine uses without the setting (common_params_speculative)
    int usual;
};

constexpr ngram_option ngram_options[] = {
    {"ngram-simple", "size-n", 1, 1024, 12}, {"ngram-simple", "size-m", 1, 1024, 48}, {"ngram-simple", "min-hits", 1, 65535, 1},
    {"ngram-map-k", "size-n", 1, 1024, 12}, {"ngram-map-k", "size-m", 1, 1024, 48}, {"ngram-map-k", "min-hits", 1, 65535, 1},
    {"ngram-map-k4v", "size-n", 1, 1024, 12}, {"ngram-map-k4v", "size-m", 1, 1024, 48}, {"ngram-map-k4v", "min-hits", 1, 65535, 1},
    {"ngram-mod", "n-match", 1, 1024, 24}, {"ngram-mod", "n-min", 0, 1024, 48}, {"ngram-mod", "n-max", 0, 1024, 64},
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
    if ((!profile.cache_mode.empty() && profile.cache_mode != "auto" && profile.cache_mode != "fixed") ||
            (profile.cache_mode == "fixed" && profile.cache == 0)) {
        throw std::runtime_error("invalid expert cache size");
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
    if (!profile.chat_reasoning.is_object() || profile.knowledge_cutoff.size() > 128) {
        throw std::runtime_error("Invalid chat reasoning or knowledge cutoff.");
    }
    if (profile.chat_context != "auto" && profile.chat_context != "on" && profile.chat_context != "off") {
        throw std::runtime_error("Invalid chat context choice.");
    }
    const auto & chat = profile.chat_reasoning;
    for (const auto & key : {"off", "message"}) {
        if (chat.contains(key) && (!chat[key].is_string() || chat[key].get_ref<const std::string &>().size() > 4096)) {
            throw std::runtime_error("Invalid chat reasoning text.");
        }
    }
    if (chat.contains("levels")) {
        const auto & levels = chat["levels"];
        if (!levels.is_array() || levels.size() > 32 || std::any_of(levels.begin(), levels.end(), [](const auto & level) {
            return !level.is_string() || level.template get_ref<const std::string &>().empty() ||
                level.template get_ref<const std::string &>().size() > 64;
        })) {
            throw std::runtime_error("Invalid chat reasoning levels.");
        }
    }
    for (const auto & unit : {"tokens", "seconds"}) {
        if (!chat.contains(unit)) { continue; }
        const auto & budget = chat[unit];
        if (!budget.is_object() || budget.size() > 4) { throw std::runtime_error("Invalid chat reasoning budget."); }
        for (const auto & item : budget.items()) {
            const std::string key = item.key();
            const auto & value = item.value();
            if ((key != "low" && key != "medium" && key != "high" && key != "max") ||
                !value.is_number_integer() || value < -1 || value > 2147483) {
                throw std::runtime_error("Invalid chat reasoning budget.");
            }
        }
    }
    // A level of the chat template has a name of its own.
    if (!sparkmoe::valid_level(profile.reasoning)) {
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
    // The depth goes with each request (add_saved_depth), so a change of it needs no load.
    output << "reasoning = auto\n";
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
    if (speculation.find("draft-") != std::string::npos) {
        if (!profile.mtp_model.empty()) {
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

// compact: the small plan that a model gets next to another one.
model_profile resolved_profile(const app_state & state, const std::string & model, bool compact = false);
std::filesystem::path model_engine_path(const app_state & state, const model_profile & profile);

void use_mtp_method(json & recipe, const json & model);
void use_main_method(json & recipe, const json & model);

// Without saved: the settings of the model when nobody changed them.
json recipe_locked(const app_state & state, const std::string & model, bool saved = true) {
    json recipe = profile_json(state.default_profile);
    const auto found = state.overrides.find(model);
    if (saved && found != state.overrides.end()) recipe.update(found->second);
    const auto entry = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == model; });
    static const json unknown = json::object();
    const json & known = entry != state.library.end() ? *entry : unknown;
    use_mtp_method(recipe, known);
    use_main_method(recipe, known);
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

// The folder of the model file is there. A folder or a drive that is not there (a USB drive, a network share) is not a deleted model.
bool model_folder_present(const json & model) {
    std::error_code error;
    const auto folder = native_path(model["path"].get<std::string>()).parent_path();
    return std::filesystem::is_directory(folder, error) && !error;
}

json draft_file_metadata(const std::string & path);
std::string draft_kind(const json & draft, const json & target);

// MTP needs next-token layers in the model or an MTP file. Without them the engine cannot start the method, so it is turned off.
// Returns true when the profile changed. A model with unknown metadata keeps its setting.
bool drop_unsupported_mtp(std::string & speculative, bool & mtp_enabled, const std::string & mtp_model, const json & model) {
    const std::string current = speculative.empty() ? (mtp_enabled ? "draft-mtp" : "none") : speculative;
    if (("," + current + ",").find(",draft-mtp,") == std::string::npos || !mtp_model.empty()) return false;
    const json metadata = model.value("metadata", json::object());
    // An MTP file next to the model runs MTP too: write_preset_locked passes it to the engine.
    const auto paired = model.value("mtp_model", std::string());
    if (!paired.empty() && metadata.is_object() && draft_kind(draft_file_metadata(paired), metadata) == "draft-mtp") return false;
    if (!metadata.is_object() || !metadata.contains("supports_mtp") || metadata["supports_mtp"] != false) return false;
    std::istringstream methods(current);
    std::string method, kept;
    while (std::getline(methods, method, ',')) {
        if (method == "draft-mtp" || method.empty()) continue;
        kept += (kept.empty() ? "" : ",") + method;
    }
    speculative = kept.empty() || kept == "none" ? "" : kept;
    mtp_enabled = false;
    return true;
}

// An MTP file cannot run as a draft model (draft-simple): the engine crashes. Saved settings that ask for it get the MTP method.
// The MTP file of another model is removed from them.
void use_mtp_method(json & recipe, const json & model) {
    const std::string file = recipe.value("mtp_model", std::string());
    std::string methods = "," + recipe.value("speculative_types", std::string()) + ",";
    const std::string wrong = ",draft-simple,";
    const auto at = methods.find(wrong);
    if (file.empty() || at == std::string::npos) return;
    const auto draft = draft_file_metadata(file);
    if (draft.value("mtp_only", json(false)) != true) return;
    methods.replace(at, wrong.size(), methods.find(",draft-mtp,") == std::string::npos ? ",draft-mtp," : ",");
    // MTP alone keeps the simple form, as the settings page saves it.
    recipe["speculative_types"] = methods == ",draft-mtp," ? "" : methods.substr(1, methods.size() - 2);
    recipe["mtp_enabled"] = true;
    const json metadata = model.value("metadata", json::object());
    if (!metadata.is_object() || draft_kind(draft, metadata) != "draft-mtp") recipe["mtp_model"] = "";
}

// Older versions could run several methods together. One is left: the one that works from a draft, or the first of the others.
void use_main_method(json & recipe, const json & model) {
    std::string methods = recipe.value("speculative_types", std::string());
    if (methods.find(',') == std::string::npos) return;
    bool mtp = recipe.value("mtp_enabled", false);
    drop_unsupported_mtp(methods, mtp, recipe.value("mtp_model", std::string()), model);
    std::string main;
    std::istringstream list(methods);
    for (std::string method; std::getline(list, method, ',');) {
        if (main.empty() || (method.rfind("draft-", 0) == 0 && main.rfind("draft-", 0) != 0)) main = method;
    }
    // MTP alone keeps the simple form, as the settings page saves it.
    recipe["speculative_types"] = main == "draft-mtp" ? "" : main;
    recipe["mtp_enabled"] = main == "draft-mtp";
}

// MTP comes from the layers in the model file, or from a separate MTP file. The folder scan pairs such a file with the
// model (mtp-*.gguf next to it); when the settings name no file and the model has no MTP layers, that file is used.
void use_paired_mtp_file(model_profile & profile, const json & model) {
    if (!profile.mtp_model.empty() || ("," + speculative_types(profile) + ",").find(",draft-mtp,") == std::string::npos) return;
    const auto paired = model.value("mtp_model", std::string());
    const json metadata = model.value("metadata", json::object());
    if (paired.empty() || !metadata.is_object() || metadata.value("supports_mtp", json(false)) == true) return;
    if (draft_kind(draft_file_metadata(paired), metadata) != "draft-mtp") return;
    try { validate_ini_value(paired); } catch (const std::exception &) { return; }
    profile.mtp_model = paired;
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
                log_event(state, log_level::warn, "engine", "engine.unusable", std::string("Cannot use engine ") + id + ": " + error.what(), {{"engine", id}});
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
        auto profile = applied == state.applied_profiles.end() ? resolved_profile(state, id) : applied->second;
        use_paired_mtp_file(profile, model);
        if (drop_unsupported_mtp(profile.speculative_types, profile.mtp_enabled, profile.mtp_model, model)) {
            log_event(state, log_level::warn, "model", "model.no_mtp", "The model " + id + " has no MTP layers and no MTP file, so it loads without MTP speculative decoding.", {{"model", id}});
        }
        const auto projector = model.value("mmproj", std::string());
        if (!projector.empty() && profile.vision) {
            validate_ini_value(projector);
            output << "mmproj = " << projector << '\n';
            if (profile.image_max_tokens > 0) output << "image-max-tokens = " << profile.image_max_tokens << '\n';
        }
        // A model that compares texts answers only in this mode, and every text must fit in one batch.
        const auto purpose = sparkmoe::model_purpose(model);
        if (!purpose.empty()) profile.batch_size = profile.ubatch_size = std::max({profile.batch_size, profile.ubatch_size, 2048});
        write_profile(output, profile);
        if (!purpose.empty()) output << (purpose == "rerank" ? "reranking" : "embeddings") << " = true\n";
        // Both the router and the engine of the model read this option, and an older engine package does not know it.
        if (fixed_cache(profile) && profile.cache_policy == "hybrid" && sparkmoe::engine_has_fixed_cache(model_engine_path(state, {})) &&
                sparkmoe::engine_has_fixed_cache(model_engine_path(state, profile))) {
            output << "moe-cache-fixed = on\n";
        }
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
        {"forgotten_models", state.forgotten_models},
        {"application", state.application},
        {"ui", state.ui},
        {"maintenance", state.maintenance},
        {"drive_speeds", state.drive_speeds},
    };
    sparkmoe::atomic_write(state.config_path, root.dump(2) + '\n');
}

// Saved settings can hold every field, so values left at an old default are dropped and the new default applies.
void migrate_defaults(json & profile, int saved_revision) {
    if (!profile.is_object()) return;
    // each old default, with the defaults revision that replaced it
    const std::tuple<int, const char *, json> old_defaults[] = {
        {2, "ctx_checkpoints", 4}, {2, "cache_ram_mib", 0}, {2, "context_shift", true}, {3, "cache_policy", "lru"},
        {4, "ubatch_size", 128}, {5, "image_max_tokens", 0}};
    for (const auto & [revision, key, value] : old_defaults) {
        if (saved_revision < revision && profile.contains(key) && profile[key] == value) profile.erase(key);
    }
}

void load_config(app_state & state) {
    if (!std::filesystem::exists(state.config_path)) {
        std::lock_guard<std::mutex> lock(state.mutex);
        const bool existing_profile = std::filesystem::exists(state.data_directory / "mcp.json")
            || std::filesystem::exists(state.data_directory / "conversations")
            || std::filesystem::exists(state.data_directory / "WebView2")
            || std::filesystem::is_regular_file(state.data_directory / "endpoint.json");
        state.ui["tools"] = sparkmoe::tool_settings::initialize(nullptr, existing_profile);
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
    const json library = root.value("library", json::array());
    if (saved_revision < 5) {
        // MTP was saved for models that cannot run it, and the engine then failed to load them.
        for (auto & [id, saved] : profiles) {
            const auto model = std::find_if(library.begin(), library.end(), [&](const json & entry) { return entry.value("id", "") == id; });
            if (model == library.end()) continue;
            std::string speculative = saved.value("speculative_types", default_profile.speculative_types);
            bool mtp = saved.value("mtp_enabled", default_profile.mtp_enabled);
            if (drop_unsupported_mtp(speculative, mtp, saved.value("mtp_model", default_profile.mtp_model), *model)) {
                saved["speculative_types"] = speculative;
                saved["mtp_enabled"] = mtp;
            }
        }
    }
    json application = root.value("application", json::object());
    // The engine priority became "high" (above normal) in revision 5. A saved "normal" was the old default.
    if (saved_revision < 5 && application.is_object() && application.value("process_priority", "") == "normal") application["process_priority"] = "high";
    // X keeps Spark Edge running in the notification area (revision 5); the old default was to exit
    if (saved_revision < 5 && application.is_object() && application.value("background_mode", true) == false) application["background_mode"] = true;
    // In revision 5 the application moved from port 18080 to 7272, and the model server takes a free port at every start, also after
    // a saved 8080 (the port of llama.cpp). A port that the user chose stays. A notice in the window says what changed.
    if (saved_revision < 5) {
        if (router.port == 8080) router.port = 0;
        if (!environment_manager_port() && router.manager_port == old_manager_port) {
            router.manager_port = default_manager_port;
            if (application.is_object()) application["port_notice"] = old_manager_port;
        }
    }
    std::lock_guard<std::mutex> lock(state.mutex);
    state.router = router;
    state.default_profile = default_profile;
    state.overrides = std::move(profiles);
    state.library = library;
    state.application.update(application);
    // An installation from before the list starts it with its last model.
    auto & recent = state.application["recent_models"];
    if (!recent.is_array() || !std::all_of(recent.begin(), recent.end(), [](const json & id) { return id.is_string(); })) recent = json::array();
    if (const auto last = state.application.value("last_loaded_model", std::string()); recent.empty() && !last.empty()) recent.push_back(last);
    const json saved_ui = root.value("ui", json::object());
    state.ui = saved_ui.is_object() ? saved_ui : json::object();
    const auto saved_tools = state.ui.value("tools", json(nullptr));
    const auto initialized_tools = sparkmoe::tool_settings::initialize(saved_tools, true);
    state.ui["tools"] = initialized_tools;
    const json saved_maintenance = root.value("maintenance", json::object());
    for (const char * key : {"backup", "update", "first_copy"}) {
        if (saved_maintenance.contains(key) && saved_maintenance[key].is_object()) state.maintenance[key].update(saved_maintenance[key]);
    }
    state.maintenance["backup"]["running"] = false;
    state.maintenance["update"]["current"] = SPARKMOE_VERSION;
    const json saved_speeds = root.value("drive_speeds", json::object());
    if (saved_speeds.is_object()) state.drive_speeds = saved_speeds;
    state.background_mode = state.application.value("background_mode", true);
    state.hebrew = state.application.value("locale", "he") == std::string("he");
    state.keepalive_seconds = state.application.value("keepalive_seconds", 30);
    state.power_saving_on_battery = state.application.value("power_saving_on_battery", false);
    state.revision = root.value("revision", uint64_t(1));
    state.profile_revisions = root.value("profile_revisions", std::map<std::string, uint64_t>());
    state.removed_paths = root.value("removed_paths", std::unordered_set<std::string>());
    const json forgotten = root.value("forgotten_models", json::array());
    if (forgotten.is_array()) state.forgotten_models = forgotten;
    if (version == 1) std::filesystem::copy_file(state.config_path, state.data_directory / "config-v1-backup.json", std::filesystem::copy_options::skip_existing);
    // the moved defaults are saved once, so they move once
    if (saved_revision < defaults_revision || saved_tools != initialized_tools) {
        try { save_config_locked(state); } catch (const std::exception &) {}
    }
}

// When each model was used and loaded last. A file of its own, as it changes with every answer.
void load_model_times(app_state & state) {
    std::ifstream input(state.data_directory / "model-times.json", std::ios::binary);
    if (!input) return;
    const auto saved = json::parse(input, nullptr, false);
    if (!saved.is_object()) return;
    for (const auto & [key, times] : {std::pair{"used", &state.model_last_used}, std::pair{"loaded", &state.model_last_loaded}}) {
        const auto rows = saved.value(key, json::object());
        if (!rows.is_object()) continue;
        for (const auto & [id, time] : rows.items()) if (time.is_number_integer()) (*times)[id] = time.get<int64_t>();
    }
}

// Call without state.mutex.
void save_model_times(app_state & state) {
    std::string content;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!state.times_changed) return;
        state.times_changed = false;
        content = json({{"used", state.model_last_used}, {"loaded", state.model_last_loaded}}).dump();
    }
    try { sparkmoe::atomic_write(state.data_directory / "model-times.json", content, false); }
    catch (const std::exception & error) { append_log(state, std::string("Cannot save when the models were used: ") + error.what()); }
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

// The model defaults of a new installation on this computer.
model_profile recommended_default_profile() {
    const json recommendation = recommendation_json();
    model_profile profile;
    profile.cache = recommendation["cache_mib"].get<int>();
    profile.io_threads = recommendation["io_threads"].get<int>();
    profile.ctx_size = recommendation["ctx_size"].get<int>();
    profile.batch_size = recommendation["batch_size"].get<int>();
    profile.ubatch_size = recommendation["ubatch_size"].get<int>();
    return profile;
}

void configure_initial_recommendation(app_state & state) {
    state.default_profile = recommended_default_profile();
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

// The memory that a model plan leaves to Windows and other programs. 0 in the settings: an eighth of the memory, at least 1 GB.
uint64_t automatic_reserve_mib(uint64_t total_mib) {
    return std::max<uint64_t>(1024, total_mib / 8);
}

uint64_t windows_reserve_mib(const json & application, uint64_t total_mib) {
    const int64_t chosen = application.value("memory_reserve_mib", int64_t(0));
    return chosen > 0 ? static_cast<uint64_t>(chosen) : automatic_reserve_mib(total_mib);
}

// The memory that a model takes when it loads with this plan and this part of its experts, before it saves any prompt.
uint64_t plan_memory_mib(const json & plan, const model_profile & profile, uint64_t experts_mib) {
    return plan["resident_mib"].get<uint64_t>() + experts_mib + plan["compute_mib"].get<uint64_t>() + plan["estimated_kv_mib"].get<uint64_t>() +
        static_cast<uint64_t>(profile.ctx_checkpoints) * plan["checkpoint_mib"].get<uint64_t>();
}

// The memory that the background model takes when it loads with its plan. Other plans keep it free while the background model is not loaded.
uint64_t background_reserve_mib(const app_state & state, const std::string & id) {
    const auto & helper = state.router.background_model;
    if (helper.empty() || helper == id || state.loaded_models.count(helper)) return 0;
    const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == helper; });
    if (model == state.library.end() || model->contains("error") || !model_files_present(*model)) return 0;
    const auto profile = resolved_profile(state, helper);
    const json plan = model_recommendation(state, helper, profile);
    return plan_memory_mib(plan, profile, plan["expert_mib"].get<uint64_t>()) + static_cast<uint64_t>(std::max(0, profile.cache_ram_mib));
}

uint64_t metadata_number(const json & metadata, const char * key, uint64_t fallback = 0) {
    return metadata.contains(key) && metadata[key].is_number_integer() && metadata[key].get<int64_t>() > 0 ? metadata[key].get<uint64_t>() : fallback;
}

// The context memory of one token, from the shape of the model. For a model that is not measured yet.
uint64_t estimated_kv_bytes(const json & metadata) {
    const uint64_t layers = metadata_number(metadata, "block_count", 32);
    const uint64_t heads = metadata_number(metadata, "attention.head_count", 32);
    const uint64_t kv_heads = metadata_number(metadata, "attention.head_count_kv", heads);
    const uint64_t dimension = metadata_number(metadata, "embedding_length", 4096) / std::max<uint64_t>(1, heads);
    return 2 * layers * kv_heads * (metadata_number(metadata, "attention.key_length", dimension) + metadata_number(metadata, "attention.value_length", dimension));
}

// The expert cache keeps at least twice the experts that one token reads, so lending memory never makes it thrash.
// With little memory it still gets this floor: the engine does not load with less, and a slow model is better than one that fails.
uint64_t expert_floor_mib(const json & metadata, uint64_t experts_mib) {
    const uint64_t count = metadata_number(metadata, "expert_count");
    const uint64_t used = metadata_number(metadata, "expert_used_count");
    return std::min(experts_mib, std::max<uint64_t>(512, count && used ? 2 * experts_mib * used / count : experts_mib / 16));
}

// What a model needs in memory, for the estimate that every screen shows: its weights, a conversation of 8,000 tokens, the work memory
// of the engine, and the smallest expert cache when it streams its experts. It does not depend on the memory that is free now, so
// the answer is the same everywhere. Null for a file that does not load by itself. Call with state.mutex held.
json library_need(const app_state & state, const json & model) {
    constexpr uint64_t mib = 1048576;
    constexpr uint64_t conversation = 8000;
    const auto metadata = model.value("metadata", json::object());
    if (model.contains("error") || !metadata.is_object() || !metadata.contains("resident_bytes") || sparkmoe::is_draft_model(model)) return nullptr;
    const auto profile = profile_from_json(recipe_locked(state, model["id"].get<std::string>()), state.default_profile);
    const auto path = model["path"].get<std::string>();
    uint64_t resident = metadata_number(metadata, "resident_bytes");
    const auto projector = model.value("mmproj", std::string());
    if (!profile.vision && !projector.empty()) {
        std::error_code error;
        const auto size = std::filesystem::file_size(native_path(projector), error);
        if (!error) resident -= std::min<uint64_t>(resident, size);
    }
    if (metadata_number(metadata, "streamed_bytes")) resident += static_cast<uint64_t>(profile.ple_cache_mib) * mib;
    const uint64_t experts = metadata_number(metadata, "expert_bytes");
    const auto measured = state.measurements ? state.measurements->find(measurement_request(path, profile)) : std::nullopt;
    // The shape of a model that mixes other kinds of layers says too much, so the estimate has a limit.
    const uint64_t context = measured ? conversation * measured->kv_bytes_per_token + measured->state_bytes :
        std::min(conversation * estimated_kv_bytes(metadata), std::max<uint64_t>(256 * mib, model.value("size_bytes", uint64_t(0)) / 4));
    json need = {{"resident_bytes", resident}, {"expert_bytes", experts}, {"context_bytes", context},
        {"work_bytes", (measured ? measured->compute_bytes : 256 * mib) + 256 * mib}, {"cache_bytes", expert_floor_mib(metadata, (experts + mib - 1) / mib) * mib},
        {"table_bytes", metadata_number(metadata, "table_bytes")}, {"measured", measured.has_value()}};
    const auto root = native_path(path).root_path().u8string();
    if (state.drive_speeds.contains(root)) need["drive_bytes_per_second"] = state.drive_speeds[root].value("bytes_per_second", json(nullptr));
    return need;
}

// The memory plan of a model: context, expert cache, prompt cache and checkpoints. It uses a measurement of the model when one is cached, and an estimate from metadata otherwise.
json model_recommendation(const app_state & state, const std::string & id, const model_profile & profile) {
    constexpr uint64_t mib = 1048576;
    json result = recommendation_json();
    json metadata = json::object();
    std::string path;
    std::string projector;
    json abilities = json::object();
    for (const auto & model : state.library) {
        if (model["id"] != id) continue;
        metadata = model.value("metadata", json::object());
        path = model.value("path", std::string());
        projector = model.value("mmproj", std::string());
        abilities = model.value("projector", json::object());
    }
    // The mmproj loads whole into RAM next to the model, and only while vision is on.
    uint64_t projector_bytes = 0;
    if (!projector.empty()) {
        std::error_code error;
        projector_bytes = std::filesystem::file_size(std::filesystem::u8path(projector), error);
        if (error) projector_bytes = 0;
    }
    const uint64_t projector_mib = profile.vision ? (projector_bytes + mib - 1) / mib : 0;
    const json overrides = state.overrides.count(id) ? state.overrides.at(id) : json::object();
    const auto number = [&](const char * key, uint64_t fallback = 0) { return metadata_number(metadata, key, fallback); };
    const uint64_t total = result["total_ram_mib"].get<uint64_t>();
    const uint64_t available = result["available_ram_mib"].get<uint64_t>();
    const uint64_t reserve = windows_reserve_mib(state.application, total);
    const uint64_t background_reserve = background_reserve_mib(state, id);
    const auto own = state.model_memory.find(id);
    const uint64_t reusable = std::min(total, available + (own == state.model_memory.end() ? 0 : own->second));
    const uint64_t budget = reusable > reserve + background_reserve ? reusable - reserve - background_reserve : 0;
    // Background requests are short: the background model gets a small context and no prompt cache.
    const bool background = !state.router.background_model.empty() && state.router.background_model == id;
    // So does the second model of a comparison, which loads next to the first one.
    const bool compact = background || profile.compact || (!id.empty() && state.pair.second == id);
    // a table that the engine streams from disk (the qwen4exp per-layer embeddings) takes only its row cache
    // resident_bytes of the library counts the mmproj too
    const uint64_t weights = number("resident_bytes") > projector_bytes ? (number("resident_bytes") - projector_bytes) / mib : 0;
    const uint64_t text_resident = weights + (number("streamed_bytes") ? static_cast<uint64_t>(profile.ple_cache_mib) : 0);
    const uint64_t resident = text_resident + projector_mib;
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
        kv_per_token = estimated_kv_bytes(metadata);
    }
    const uint64_t compute = buffers + 256;
    const uint64_t expert_count = number("expert_count");
    const uint64_t expert_used = number("expert_used_count");
    const uint64_t expert_floor = expert_floor_mib(metadata, experts);
    // The sizes that the user can choose: from the experts of one token, up to all of them or what this computer holds next to the
    // weights of the model. They do not depend on the free memory, so the scale stays the same.
    const uint64_t cache_min = std::max<uint64_t>(64, expert_count && expert_used ? (experts * expert_used + expert_count - 1) / expert_count : experts / 16);
    const uint64_t cache_max = std::max(cache_min, std::min(experts, total > reserve + text_resident ? total - reserve - text_resident : 0));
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
    // only the hybrid expert cache can shrink while the model runs, and a fixed size does not
    const bool hybrid = profile.cache_policy == "hybrid";
    const bool fixed = fixed_cache(profile);
    const bool shared = hybrid && !fixed;
    const uint64_t chosen_cache = fixed ? static_cast<uint64_t>(profile.cache) : 0;
    bool fits_in_ram = profile.mode == "os" || profile.mode == "off";
    if (profile.mode == "auto" && profile.slots == 0 && has_weights) {
        // a chosen size below all the experts asks for paging, also when the memory has room for them
        fits_in_ram = experts == 0 || (context_mib(std::min<uint64_t>(32768, trained), true) <= full_free &&
            !(profile.cache_mode == "fixed" && fixed && chosen_cache < experts));
    }
    // A paged model reads each expert that a microbatch uses once, so a larger microbatch reads less from the disk per token.
    // The hybrid cache lets the active layer use all of its experts, so the engine keeps this microbatch. The lru cache cuts it to its slots.
    // A model in RAM also processes a prompt faster in large microbatches, while their compute buffers fit.
    const uint64_t ubatch = !fits_in_ram ? (hybrid ? 512 : std::min<uint64_t>(128, std::max<uint64_t>(2, free / 64))) :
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
        // Next to a fixed cache 64K must fit in the rest. A large fixed size does not shorten the context below that: the user hears that memory is limited.
        context = largest(65536, [&](uint64_t value) {
            return value <= 32768 || (fixed ? context_mib(value, true) + chosen_cache <= free : context_mib(value, !shared) <= free / 2);
        });
        context = largest(context, [&](uint64_t value) { return context_mib(value, !hybrid) + expert_floor <= free; });
    }
    if (compact) context = std::min<uint64_t>(context, 16384);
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
    } else if (hybrid) {
        // The expert cache lends the prompt cache its memory while saved prompts need it (sparkmoe_share_prompt_cache), and holds it otherwise.
        prompt_cache = std::min<uint64_t>(std::max<uint64_t>(8192, copy), left > expert_floor ? left - expert_floor : 0);
        cache = std::max<uint64_t>({64, expert_floor, std::min<uint64_t>(left, 8192 + prompt_cache)});
    } else {
        // the lru expert cache cannot shrink, so the prompt cache gets a fixed slice of at least one saved context
        cache = std::max<uint64_t>({64, expert_floor, std::min<uint64_t>(8192, left > copy ? left - copy : 0)});
        prompt_cache = std::min<uint64_t>(std::max<uint64_t>(8192, copy), left > cache ? left - cache : 0);
    }
    const uint64_t expert_room = free > kv + checkpoint_mib ? free - kv - checkpoint_mib : 0;
    const uint64_t recommended = std::clamp(fits_in_ram || expert_room >= experts ? std::min(experts, expert_room) : cache, cache_min, cache_max);
    if (fixed) {
        cache = chosen_cache;
        // Saved prompts get what is left next to the fixed size. The small minimum keeps their copies on disk in use.
        if (!fits_in_ram) prompt_cache = std::max<uint64_t>(256, std::min<uint64_t>(std::max<uint64_t>(8192, copy), left > cache ? left - cache : 0));
    }
    if (compact) prompt_cache = 0;
    const bool enough = fits_in_ram ? kv + checkpoint_mib <= full_free : kv + checkpoint_mib + (fixed ? cache : expert_floor) <= free;
    result["ctx_size"] = context;
    result["cache_mib"] = cache;
    result["cache_recommended_mib"] = recommended;
    result["cache_min_mib"] = cache_min;
    result["cache_max_mib"] = cache_max;
    result["cache_room_mib"] = expert_room;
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
    result["model_memory_mib"] = own == state.model_memory.end() ? 0 : own->second;
    result["has_weight_estimate"] = has_weights;
    result["fits_in_ram"] = fits_in_ram;
    result["agent_ready"] = loaded_context >= 32768;
    result["headroom_mib"] = reserve;
    result["background_model"] = background;
    result["compact"] = compact;
    result["background_reserve_mib"] = background_reserve;
    result["memory_source"] = measured ? "measured" : "estimated";
    result["estimate"] = !measured;
    result["memory_fit"] = !enough ? "limited" : measured ? "measured" : "estimated";
    result["reason"] = !enough ? "Available memory is limited. A smaller model or context may be needed." :
        measured ? "Based on a memory measurement of this model and the available memory." : "Based on model metadata and available memory.";
    result["supports_reasoning"] = metadata.value("supports_reasoning", json(nullptr));
    result["supports_mtp"] = metadata.value("supports_mtp", json(false));
    result["supports_vision"] = !projector.empty() && abilities.value("vision", true);
    result["supports_audio"] = !projector.empty() && abilities.value("audio", false);
    result["projector_mib"] = projector_mib;
    result["ubatch_size"] = ubatch;
    return result;
}

// The parts that crash most are off, and the model needs less memory. The weights stay in the file, so a large model still loads.
void make_careful(model_profile & profile) {
    profile.careful = true;
    profile.mode = "os";
    profile.cache = profile.slots = 0;
    profile.overlap = profile.prefetch = "off";
    profile.dense_residency = "auto";
    profile.cpu_repack = "off";
    profile.gpu_layers = 0;
    profile.gpu_expert_cache_mib = 0;
    profile.speculative_types.clear();
    profile.mtp_enabled = false;
    profile.mtp_model.clear();
    profile.ctx_size = profile.ctx_size > 0 ? std::min(profile.ctx_size, 4096) : 4096;
    profile.cache_ram_mib = 0;
    profile.parallel = 1;
}

model_profile resolved_profile(const app_state & state, const std::string & id, bool compact) {
    model_profile profile = profile_from_json(recipe_locked(state, id), state.default_profile);
    profile.compact = compact;
    const json recommendation = model_recommendation(state, id, profile);
    const json overrides = state.overrides.count(id) ? state.overrides.at(id) : json::object();
    if (profile.context_mode == "auto") profile.ctx_size = recommendation["ctx_size"].get<int>();
    const bool fixed = fixed_cache(profile);
    if (!fixed && (profile.memory_mode == "auto" || profile.cache_mode == "auto")) profile.cache = recommendation["cache_mib"].get<int>();
    if (profile.memory_mode == "auto") {
        // a value the user set for this model wins
        if (!overrides.contains("cache_ram_mib")) profile.cache_ram_mib = recommendation["prompt_cache_mib"].get<int>();
        if (!overrides.contains("ctx_checkpoints")) profile.ctx_checkpoints = recommendation["ctx_checkpoints"].get<int>();
    }
    // Saved prompts do not borrow from a fixed cache, so they stay within the memory that is free next to it.
    if (fixed && profile.cache_policy == "hybrid" && !recommendation["fits_in_ram"].get<bool>() && profile.cache_ram_mib != 0) {
        const int room = recommendation["prompt_cache_mib"].get<int>();
        profile.cache_ram_mib = profile.cache_ram_mib < 0 ? room : std::min(profile.cache_ram_mib, room);
    }
    if (profile.mode == "auto" && recommendation["fits_in_ram"].get<bool>()) profile.mode = "os";
    if (profile.context_mode == "auto" && profile.memory_mode == "auto" && !overrides.contains("ubatch_size")) {
        profile.ubatch_size = std::min(profile.batch_size, recommendation["ubatch_size"].get<int>());
    }
    profile.memory_measured = recommendation["memory_source"] == "measured";
    profile.compact = recommendation["compact"].get<bool>();
    if (state.careful_models.count(id)) make_careful(profile);
    return profile;
}

// The metadata of a draft file, read once until the file changes. An unreadable file gives an empty object.
json draft_file_metadata(const std::string & path) {
    static std::mutex mutex;
    static std::map<std::string, std::pair<std::string, json>> cache;
    std::error_code error;
    const auto file = native_path(path);
    const auto size = std::filesystem::file_size(file, error);
    if (error) return json::object();
    const auto time = std::filesystem::last_write_time(file, error);
    if (error) return json::object();
    const auto stamp = std::to_string(size) + "|" + std::to_string(time.time_since_epoch().count());
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = cache.find(path);
    if (found != cache.end() && found->second.first == stamp) return found->second.second;
    json metadata = json::object();
    try { metadata = sparkmoe::inspect_model(file); } catch (const std::exception &) {}
    cache[path] = {stamp, metadata};
    return metadata;
}

// The vocabulary check of the engine for a target and a draft model, kept until one of the files changes.
std::string draft_vocab_check(const std::string & target, const std::string & draft) {
    static std::mutex mutex;
    static std::map<std::string, std::pair<std::string, std::string>> cache;
    std::string stamp;
    for (const auto & path : {target, draft}) {
        std::error_code error;
        const auto size = std::filesystem::file_size(native_path(path), error);
        const auto time = error ? std::filesystem::file_time_type{} : std::filesystem::last_write_time(native_path(path), error);
        if (error) return "Cannot read the model file.";
        stamp += std::to_string(size) + "|" + std::to_string(time.time_since_epoch().count()) + ";";
    }
    const auto key = target + "\n" + draft;
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = cache.find(key);
    if (found != cache.end() && found->second.first == stamp) return found->second.second;
    std::string reason;
    try { reason = sparkmoe::draft_vocab_mismatch(native_path(target), native_path(draft)); }
    catch (const std::exception & error) { reason = error.what(); }
    cache[key] = {stamp, reason};
    return reason;
}

// The engine program that loads a model with these settings.
std::filesystem::path model_engine_path(const app_state & state, const model_profile & profile) {
#if defined(_WIN32)
    const auto & chosen = !profile.worker_engine.empty() ? profile.worker_engine : state.engine_id;
    if (!chosen.empty()) {
        try { return sparkmoe::engine_packages(state.data_directory / "engines").executable(chosen); }
        catch (const std::exception &) {}
    }
    return executable_directory() / L"llama-server.exe";
#else
    (void) state;
    (void) profile;
    return executable_directory() / "llama-server";
#endif
}

// The draft file kind for a target model: an MTP file of the same architecture and width, an EAGLE-3 or DFlash
// family file, or an empty string. The MTP file of Gemma 4 has an architecture of its own (gemma4-assistant) and a smaller width,
// and its output has the width of the model.
std::string draft_kind(const json & draft, const json & target) {
    const auto variant = draft.value("draft_variant", json(nullptr));
    if (variant.is_string()) return variant.get<std::string>();
    const auto mtp = draft.value("supports_mtp", json(nullptr));
    if (mtp != true) return {};
    const auto architecture = draft.value("architecture", json(nullptr)), target_architecture = target.value("architecture", json(nullptr));
    const auto target_width = target.value("embedding_length", json(nullptr));
    if (architecture.is_string() && target_architecture.is_string() && architecture.get<std::string>() == target_architecture.get<std::string>() + "-assistant") {
        const auto output = draft.value("embedding_length_out", json(nullptr));
        return output.is_number() && output == target_width ? "draft-mtp" : "";
    }
    if (architecture != target_architecture) return {};
    const auto width = draft.value("embedding_length", json(nullptr));
    if (width.is_number() && target_width.is_number() && width != target_width) return {};
    return "draft-mtp";
}

bool vocab_close(const json & target, const json & draft) {
    const auto type = target.value("vocab_type", json(nullptr)), size = target.value("vocab_size", json(nullptr));
    const auto other_type = draft.value("vocab_type", json(nullptr)), other_size = draft.value("vocab_size", json(nullptr));
    if (!type.is_string() || type != other_type || !size.is_number_integer() || !other_size.is_number_integer()) return false;
    return std::llabs(size.get<int64_t>() - other_size.get<int64_t>()) <= 128;
}

// What the speculative decoding menu of a model can offer: the types its engine knows, MTP layers in the model, and the
// draft files that fit it. A draft model must be at most half the size of the model and have the same vocabulary.
json speculation_options_locked(const app_state & state, const std::string & id, const model_profile & profile) {
    json result = {{"engine_types", sparkmoe::speculative_types_of(model_engine_path(state, profile))}, {"mtp_builtin", false}, {"drafts", json::array()}};
    const auto target = std::find_if(state.library.begin(), state.library.end(), [&](const json & model) { return model["id"] == id; });
    if (target == state.library.end()) return result;
    const json metadata = target->value("metadata", json::object());
    result["mtp_builtin"] = metadata.is_object() && metadata.value("supports_mtp", json(false)) == true;
    const auto target_path = target->value("path", std::string());
    const auto target_size = target->value("size_bytes", json(0));
    std::set<std::string> seen = {target_path};
    auto name_of = [&](const std::string & path) {
        for (const auto & model : state.library) if (model.value("path", std::string()) == path) return model.value("display_name", path);
        return native_path(path).filename().u8string();
    };
    auto add = [&](const std::string & path, const std::string & kind) {
        if (kind.empty() || !seen.insert(path).second) return;
        std::error_code error;
        const auto size = std::filesystem::file_size(native_path(path), error);
        result["drafts"].push_back({{"path", path}, {"name", name_of(path)}, {"file", native_path(path).filename().u8string()}, {"kind", kind}, {"size_bytes", error ? 0 : size}});
    };
    auto add_draft_model = [&](const std::string & path, const json & draft) {
        if (seen.count(path) || !vocab_close(metadata, draft) || draft_file_metadata(path).value("mtp_only", json(false)) == true || !draft_vocab_check(target_path, path).empty()) return;
        add(path, "draft-simple");
    };
    // The file next to the model, the file of the settings, then the draft files of the library.
    std::vector<std::string> files;
    if (!target->value("mtp_model", std::string()).empty()) files.push_back(target->value("mtp_model", std::string()));
    if (!profile.mtp_model.empty()) files.push_back(profile.mtp_model);
    for (const auto & model : state.library) {
        if (model.value("available", true) && !model.contains("error") && sparkmoe::is_draft_model(model)) files.push_back(model.value("path", std::string()));
    }
    for (const auto & path : files) {
        if (path.empty() || seen.count(path)) continue;
        const auto draft = draft_file_metadata(path);
        const auto kind = draft_kind(draft, metadata);
        if (!kind.empty()) add(path, kind);
        else add_draft_model(path, draft);
    }
    for (const auto & model : state.library) {
        if (model["id"] == id || model.contains("error") || sparkmoe::is_draft_model(model) || !sparkmoe::model_purpose(model).empty() || !model_files_present(model)) continue;
        const auto size = model.value("size_bytes", json(0));
        if (!size.is_number() || !target_size.is_number() || size.get<double>() * 2 > target_size.get<double>()) continue;
        add_draft_model(model.value("path", std::string()), model.value("metadata", json::object()));
    }
    return result;
}

// A draft file must suit the method and the model, so the load does not fail later.
void validate_draft_choice_locked(const app_state & state, const std::string & id, const model_profile & profile) {
    if (profile.mtp_model.empty()) return;
    std::string method;
    std::istringstream methods(speculative_types(profile));
    for (std::string item; std::getline(methods, item, ',');) if (item.rfind("draft-", 0) == 0) method = item;
    if (method.empty()) return;
    const auto target = std::find_if(state.library.begin(), state.library.end(), [&](const json & model) { return model["id"] == id; });
    if (target == state.library.end()) return;
    const json metadata = target->value("metadata", json::object());
    const auto draft = draft_file_metadata(profile.mtp_model);
    const auto kind = draft_kind(draft, metadata);
    if (method == "draft-mtp") {
        if (kind != "draft-mtp") throw std::runtime_error("This file has no MTP layers for this model. Choose the MTP file of this model.");
    } else if (method == "draft-eagle3") {
        if (kind != "draft-eagle3") throw std::runtime_error("Choose an EAGLE-3 draft file.");
    } else if (method == "draft-simple") {
        if (draft.value("mtp_only", json(false)) == true) throw std::runtime_error("This is an MTP file, not a draft model. Choose MTP.");
        const auto reason = draft_vocab_check(target->value("path", std::string()), profile.mtp_model);
        if (!reason.empty()) throw std::runtime_error("The draft model does not use the same vocabulary as this model. " + reason);
    } else {
        if (kind.rfind("draft-dflash", 0) != 0 && kind != "draft-dspark" && kind != "draft-lilicorr") throw std::runtime_error("Choose a DFlash draft file.");
        if (method != "draft-dflash" && kind != method) throw std::runtime_error("This draft file runs with " + kind + ", not with " + method + ".");
    }
}

// The saved settings that a running model has in effect: the ones it loaded with, and a cache size that was set since.
json applied_recipe_locked(const app_state & state, const std::string & id) {
    json recipe = state.applied_recipes.at(id);
    if (const auto live = state.live_cache.find(id); live != state.live_cache.end()) {
        recipe["cache_mode"] = "fixed";
        recipe["cache"] = live->second;
    }
    return recipe;
}

// The settings that go with each request. A running model follows them at once.
constexpr const char * request_settings[] = {"reasoning", "chat_reasoning", "knowledge_cutoff", "chat_context", "cache_reuse"};

// What the engine gets from the settings when it loads the model. The settings that go with the requests are not here, and neither are
// the ones that nothing uses now, such as the settings of a method that is off. Settings that give the same here run the same.
json load_settings_locked(const app_state & state, const std::string & id, json recipe) {
    model_profile profile = profile_from_json(recipe, state.default_profile);
    const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
    const json entry = model == state.library.end() ? json::object() : *model;
    for (const char * key : request_settings) recipe.erase(key);
    // the plan gives these at the load
    if (profile.context_mode == "auto") recipe.erase("ctx_size");
    if (!fixed_cache(profile) && (profile.memory_mode == "auto" || profile.cache_mode == "auto")) recipe.erase("cache");
    if (profile.cache_mode.empty() && profile.memory_mode == "auto") recipe["cache_mode"] = "auto";
    const bool image_part = !entry.value("mmproj", std::string()).empty();
    if (!image_part) recipe.erase("vision");
    if (!image_part || !profile.vision) recipe.erase("image_max_tokens");
    const json metadata = entry.value("metadata", json::object());
    if (metadata.is_object() && metadata.value("streamed_bytes", json(nullptr)) == 0) recipe.erase("ple_cache_mib");
    // the faster writing, as write_preset_locked gives it to the engine
    use_paired_mtp_file(profile, entry);
    drop_unsupported_mtp(profile.speculative_types, profile.mtp_enabled, profile.mtp_model, entry);
    const auto methods = speculative_types(profile);
    const bool draft = methods.find("draft-") != std::string::npos, mtp = methods.find("draft-mtp") != std::string::npos;
    recipe["speculative_types"] = methods;
    recipe.erase("mtp_enabled");
    recipe["mtp_model"] = profile.mtp_model;
    if (!draft) for (const char * key : {"mtp_model", "mtp_draft_tokens", "mtp_min_tokens", "mtp_p_min", "mtp_threads", "mtp_backend_sampling"}) recipe.erase(key);
    if (!mtp) recipe.erase("mtp_cache_mib");
    json words = json::object();
    for (const auto & option : ngram_options) {
        if (("," + methods + ",").find(std::string(",") + option.method + ",") != std::string::npos) words[ngram_key(option)] = profile.ngram_options.value(ngram_key(option), option.usual);
    }
    if (words.empty()) recipe.erase("ngram_options");
    else recipe["ngram_options"] = words;
    return recipe;
}

// The engine of the model got other settings than the saved ones, so the saved ones wait for the next load.
bool load_pending_locked(const app_state & state, const std::string & id) {
    return load_settings_locked(state, id, applied_recipe_locked(state, id)) != load_settings_locked(state, id, recipe_locked(state, id));
}

// The fewest settings to put back, so that the running model has its own settings again.
json pending_changes_locked(const app_state & state, const std::string & id) {
    const json applied = applied_recipe_locked(state, id), recipe = recipe_locked(state, id);
    const json wanted = load_settings_locked(state, id, applied);
    json changes = json::object();
    for (const auto & [key, value] : applied.items()) {
        if (recipe.value(key, json(nullptr)) != value && std::find(std::begin(request_settings), std::end(request_settings), key) == std::end(request_settings)) changes[key] = value;
    }
    const json all = changes;
    for (const auto & [key, value] : all.items()) {
        json fewer = changes, back = recipe;
        fewer.erase(key);
        back.update(fewer);
        if (load_settings_locked(state, id, back) == wanted) changes = fewer;
    }
    return changes;
}

// A running model with a cache of a fixed size takes a new size before its next token. A planned cache lends its memory to saved
// prompts, so only a load can fix its size.
bool cache_follows_locked(const app_state & state, const std::string & id) {
    const auto applied = state.applied_profiles.find(id);
    return applied != state.applied_profiles.end() && fixed_cache(applied->second) && applied->second.cache_policy == "hybrid";
}

// What the chat template of a model can do with thinking, read once until its file changes. Null when it cannot be read.
json model_thinking_locked(const app_state & state, const std::string & id, const model_profile & profile) {
    static std::map<std::string, std::pair<std::string, json>> cache;
    const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
    if (model == state.library.end()) return nullptr;
    const bool own = !profile.chat_template_file.empty();
    const auto path = own ? profile.chat_template_file : model->value("path", std::string());
    std::error_code error;
    const auto size = std::filesystem::file_size(native_path(path), error);
    const auto time = error ? std::filesystem::file_time_type{} : std::filesystem::last_write_time(native_path(path), error);
    if (error) return nullptr;
    const auto stamp = std::to_string(size) + "|" + std::to_string(time.time_since_epoch().count());
    const auto found = cache.find(path);
    if (found != cache.end() && found->second.first == stamp) return found->second.second;
    json thinking = nullptr;
    try {
        std::string source;
        if (own) {
            std::ifstream input(native_path(path), std::ios::binary);
            source.assign(std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>());
        } else {
            source = sparkmoe::model_chat_template(native_path(path));
        }
        thinking = sparkmoe::template_thinking(source);
    } catch (const std::exception &) {}
    cache[path] = {stamp, thinking};
    return thinking;
}

// What the saved settings add to a request of a program that says nothing about it: how deep to think, and from which length a part
// that was already read is used again. The window sends the depth itself.
void add_saved_settings(app_state & state, json & body, const std::string & path, const std::string & id) {
    std::lock_guard<std::mutex> lock(state.mutex);
    const auto profile = profile_from_json(recipe_locked(state, id), state.default_profile);
    const bool messages = path.find("/messages") != std::string::npos;
    const bool chat = messages || path.find("/chat/completions") != std::string::npos || path.find("/responses") != std::string::npos;
    if (chat && path.find("/control") == std::string::npos && profile.reasoning != "default") {
        sparkmoe::add_saved_depth(body, messages, model_thinking_locked(state, id, profile), profile.chat_reasoning, state.ui.value("chat", json::object()), profile.reasoning);
    }
    // The engine has the length that it loaded with.
    const auto applied = state.applied_recipes.find(id);
    if (applied == state.applied_recipes.end() || applied->second.value("cache_reuse", profile.cache_reuse) == profile.cache_reuse || path.find("/control") != std::string::npos) return;
    if (messages && (!body.contains("extra_params") || !body["extra_params"].is_object())) body["extra_params"] = json::object();
    json & target = messages ? body["extra_params"] : body;
    if (!target.contains("n_cache_reuse")) target["n_cache_reuse"] = profile.cache_reuse;
}

json model_profile_response(app_state & state, const std::string & requested) {
    const std::string id = canonical_model(state, requested);
    const auto recipe = recipe_locked(state, id);
    const auto profile = profile_from_json(recipe, state.default_profile);
    json applied_profile = state.applied_profiles.count(id) ? profile_json(state.applied_profiles.at(id)) : json(nullptr);
    if (const auto live = state.live_cache.find(id); live != state.live_cache.end() && applied_profile.is_object()) applied_profile["cache"] = live->second;
    const bool pending = state.applied_recipes.count(id) != 0 && load_pending_locked(state, id);
    // What a running model takes only when it loads again, for the sign beside the setting.
    json reload_keys = json::array();
    const json load = load_settings_locked(state, id, recipe);
    for (const auto & [key, value] : load.items()) if (key != "cache" || !cache_follows_locked(state, id)) reload_keys.push_back(key);
    return {{"model", id}, {"is_override", state.overrides.count(id) != 0}, {"profile", recipe},
        {"defaults", recipe_locked(state, id, false)}, {"revision", state.profile_revisions[id]}, {"recommendation", model_recommendation(state, id, profile)},
        {"speculation", speculation_options_locked(state, id, profile)},
        {"thinking", model_thinking_locked(state, id, profile)},
        {"applied_profile", applied_profile},
        {"pending", pending}, {"pending_changes", pending ? pending_changes_locked(state, id) : json::object()}, {"reload_keys", reload_keys}};
}

// A name the user gave stays; the automatic name follows the metadata. A library saved before wave UI-8.4 has no
// "auto_name": there, a name other than the file name was given by the user.
bool custom_model_name(const json & old_entry, const json & entry) {
    auto text = [](const json & row, const char * key) {
        const auto found = row.find(key);
        return found != row.end() && found->is_string() ? found->get<std::string>() : std::string();
    };
    const auto name = text(old_entry, "display_name");
    if (name.empty()) return false;
    const auto flag = old_entry.find("name_custom");
    if (flag != old_entry.end() && flag->is_boolean()) return flag->get<bool>();
    const auto path = native_path(text(entry, "path"));
    if (name == sparkmoe::model_file_stem(path) || name == path.stem().u8string()) return false;
    return name != text(old_entry, "auto_name") && name != text(entry, "auto_name");
}

void keep_model_name(json & entry, const json & old_entry) {
    if (custom_model_name(old_entry, entry)) {
        entry["display_name"] = old_entry["display_name"];
        entry["name_custom"] = true;
    } else {
        entry["display_name"] = entry.value("auto_name", entry.value("display_name", entry.value("id", std::string())));
        entry["name_custom"] = false;
    }
}

// The numbers that were measured on this computer stay with a model whose file is read again.
void keep_measured(json & entry, const json & old_entry) {
    for (const char * key : {"speed", "memory"}) if (old_entry.contains(key) && old_entry[key].is_object()) entry[key] = old_entry[key];
}

void merge_library_locked(app_state & state, const json & discovered, bool explicit_import = false) {
    const auto previous_library = state.library;
    const auto previous_overrides = state.overrides;
    const auto previous_removed = state.removed_paths;
    const auto previous_forgotten = state.forgotten_models;
    for (auto entry : discovered) {
        const auto path = entry["path"].get<std::string>();
        entry["missing"] = false;
        if (explicit_import) state.removed_paths.erase(path);
        if (state.removed_paths.count(path)) continue;
        auto existing = std::find_if(state.library.begin(), state.library.end(), [&](const json & model) { return model["path"] == path; });
        if (existing != state.library.end()) {
            entry["id"] = (*existing)["id"];
            keep_model_name(entry, *existing);
            entry["favorite"] = (*existing)["favorite"];
            keep_measured(entry, *existing);
            for (const auto & alias : (*existing)["legacy_ids"]) {
                if (std::find(entry["legacy_ids"].begin(), entry["legacy_ids"].end(), alias) == entry["legacy_ids"].end()) entry["legacy_ids"].push_back(alias);
            }
            *existing = entry;
        } else {
            // the folder was read before the file was deleted
            if (!model_files_present(entry)) continue;
            const auto stem = entry["id"].get<std::string>();
            std::string id = stem;
            for (int suffix = 2; std::any_of(state.library.begin(), state.library.end(), [&](const json & model) { return model["id"] == id; }); ++suffix) id = stem + "-" + std::to_string(suffix);
            entry["id"] = id;
            // a file that comes back gets its name, star and settings again
            const auto file = native_path(path).filename().u8string();
            for (auto row = state.forgotten_models.begin(); row != state.forgotten_models.end(); ++row) {
                if (!row->is_object() || row->value("file", "") != file || row->value("size_bytes", json(nullptr)) != entry.value("size_bytes", json(nullptr))) continue;
                keep_model_name(entry, *row);
                entry["favorite"] = row->value("favorite", false);
                keep_measured(entry, *row);
                if (row->contains("profile") && (*row)["profile"].is_object()) {
                    auto profile = (*row)["profile"];
                    // The file of the faster writing went with the model. The new one is found next to it.
                    std::error_code error;
                    const auto draft = profile.value("mtp_model", std::string());
                    if (!draft.empty() && !std::filesystem::is_regular_file(native_path(draft), error)) profile.erase("mtp_model");
                    state.overrides[id] = std::move(profile);
                }
                state.forgotten_models.erase(row);
                break;
            }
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
    if (state.library == previous_library && state.overrides == previous_overrides && state.removed_paths == previous_removed && state.forgotten_models == previous_forgotten) return;
    ++state.revision;
    try {
        save_config_locked(state);
        ++state.catalog_revision;
    }
    catch (...) {
        state.library = previous_library;
        state.overrides = previous_overrides;
        state.removed_paths = previous_removed;
        state.forgotten_models = previous_forgotten;
        --state.revision;
        throw;
    }
}

std::string model_image_token(const app_state & state, const std::string & id) {
    const auto entry = state.model_images.find(id);
    return entry != state.model_images.end() && entry->is_string() ? entry->get<std::string>() : std::string{};
}

std::filesystem::path user_model_image(const app_state & state, const std::string & key) {
    if (key.size() != 32 || key.find_first_not_of("0123456789abcdef") != std::string::npos) return {};
    return state.data_directory / "model-images" / (key + ".png");
}

// An mmproj joins every model of its folder, so it is offered only for a model that is alone there.
bool alone_in_folder(const json & library, const json & model) {
    const auto folder = native_path(model.value("path", "")).parent_path();
    return std::count_if(library.begin(), library.end(), [&](const json & other) {
        return !sparkmoe::is_draft_model(other) && native_path(other.value("path", "")).parent_path() == folder;
    }) == 1;
}

// details: also what the screens need to tell how a model fits this computer.
json library_response_locked(app_state & state, bool details = true) {
    const std::array<uint64_t, 3> now_for = {state.revision, state.catalog_revision, state.measurements ? state.measurements->revision() : 0};
    if (details && now_for != state.needs_for) {
        state.needs.clear();
        state.needs_for = now_for;
    }
    auto models = state.library;
    for (auto & model : models) {
        const bool present = model_files_present(model);
        model["available"] = present && !model.contains("error");
        model["missing"] = !present;
        // the whole folder or drive is not there: the model waits for it
        model["folder_missing"] = !present && !model_folder_present(model);
        const auto token = model_image_token(state, model.value("id", ""));
        const auto image = user_model_image(state, token);
        std::error_code artwork_error;
        if (!image.empty() && std::filesystem::is_regular_file(image, artwork_error)) model["user_image"] = token;
        model["draft_only"] = sparkmoe::is_draft_model(model);
        model["purpose"] = sparkmoe::model_purpose(model);
        const auto part = state.parts ? state.parts->known(model) : json(nullptr);
        if (part.is_object() && model["available"] == true && alone_in_folder(state.library, model)) {
            model["part"] = {{"size_bytes", part["size_bytes"]}, {"vision", part["vision"]}, {"audio", part["audio"]}};
        }
        // The sampling values that the maker recommends: {source, repo, values}, or null.
        model["sampling"] = state.parts ? state.parts->values(model) : json(nullptr);
        // When a request last used the model and when it was loaded last, in Unix milliseconds; 0 = not yet. The speed of a model
        // that was used before these times were kept has a time too.
        const auto id = model["id"].get<std::string>();
        const auto used = state.model_last_used.find(id);
        const auto speed = model.value("speed", json::object());
        model["last_used"] = used != state.model_last_used.end() ? used->second : speed.is_object() ? speed.value("updated_ms", int64_t(0)) : int64_t(0);
        const auto loaded = state.model_last_loaded.find(id);
        model["last_loaded"] = loaded != state.model_last_loaded.end() ? json(loaded->second) : model["last_used"];
        if (!details) continue;
        auto need = state.needs.find(id);
        if (need == state.needs.end()) need = state.needs.emplace(id, library_need(state, model)).first;
        if (!need->second.is_null()) model["need"] = need->second;
    }
    return {{"models", models}, {"revision", state.revision}, {"catalog_revision", state.catalog_revision}, {"removed_notice", state.removed_notice}};
}

void apply_all_locked(app_state & state) {
    state.applied_router = state.router;
    state.live_cache.clear();
    for (const auto & model : state.library) {
        const auto id = model["id"].get<std::string>();
        state.applied_profiles[id] = resolved_profile(state, id);
        state.applied_recipes[id] = recipe_locked(state, id);
    }
    write_preset_locked(state);
}

std::vector<std::string> router_arguments(const app_state & state) {
    // 0 is no limit. The manager keeps the limit of the user (make_room), so the router has room for the second model of a
    // comparison and for the background model.
    const int models_max = state.router.models_max > 0 ? state.router.models_max + 1 + (state.router.background_model.empty() ? 0 : 1) : 0;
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

// The models that run in a reading of the router, the main one first and then the ones used last. They load again after a restart.
std::vector<std::string> running_models_locked(const app_state & state, const json & runtime);

// A restore that still runs did not load all of its models yet.
void add_restore_left_locked(const app_state & state, std::vector<std::string> & models) {
    for (const auto * list : {&state.restore_left, &state.restore_models}) {
        for (const auto & id : *list) if (std::find(models.begin(), models.end(), id) == models.end()) models.push_back(id);
    }
}

// The model server ended without a stop that was asked for. The supervisor counts it and starts it again (watch_engine).
void note_engine_exit_locked(app_state & state) {
    if (!state.engine_wanted) return;
    state.engine_wanted = false;
    state.engine_crashed = true;
    state.last_crash_ms = now_ms();
    state.crashed_with = running_models_locked(state, state.last_model_status);
    add_restore_left_locked(state, state.crashed_with);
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
    note_engine_exit_locked(state);
    return false;
}

void begin_log_session_locked(app_state & state) {
    const std::string stem = "session-" + timestamp_string(true);
    state.log_session = stem + ".log";
    for (int suffix = 1; std::filesystem::exists(state.logs_directory / state.log_session); ++suffix) {
        state.log_session = stem + "-" + std::to_string(suffix) + ".log";
    }
    const auto path = state.logs_directory / state.log_session;
    {
        std::lock_guard<std::mutex> lock(state.log_mutex);
        state.log_path = path;
    }
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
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
    state.pair = {};
    state.cpu_shares.clear();
    apply_all_locked(state);
    state.automatic_port = state.router.port == 0;
    if (state.automatic_port) {
        // The same port again while it is free, so open pages of the model server stay valid.
        state.applied_router.port = last_port && last_port != manager_port() && port_free(last_port) ? last_port : any_free_port();
    }
    begin_log_session_locked(state);
    state.last_error.clear();
    state.has_exit_code = false;
    state.model_failures.clear();
    state.last_failure.clear();
    state.last_model_status = json::array();
    state.model_retries.clear();
    state.counted_crashes.clear();
    state.engine_crashed = false;
    state.crashed_with.clear();
    state.engine_retry_ms = 0;
    // a start that does not come from a restart or a start button forgets the models of the last stop
    state.restore_models.clear();
    state.restore_pending = false;
    ++state.restore_generation;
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
    state.engine_wanted = true;
    log_event(state, log_level::info, "engine", "engine.started", "The model server starts on port " + std::to_string(state.applied_router.port), {{"port", state.applied_router.port}, {"engine", state.engine_id}, {"session", state.log_session}});
}

// The user started the model server, so the crashes before it do not count any more.
void forgive_crashes_locked(app_state & state) {
    state.crashes = {};
    state.engine_crashed = false;
    state.crashed_with.clear();
}

void save_conversations_before_stop(app_state & state);

void stop_router_locked(app_state & state) {
    // what ends from here on was asked for, also a restart that still waits
    state.engine_wanted = false;
    state.engine_crashed = false;
    state.engine_retry_ms = 0;
    state.model_retries.clear();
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
    // its exit code says nothing, as it was ended by force
    state.has_exit_code = false;
}

// Ends a model server that hangs. It counts as a crash, so the supervisor starts it again.
void kill_router_locked(app_state & state) {
    if (!process_running_locked(state)) return;
#if defined(_WIN32)
    if (state.job) TerminateJobObject(state.job, 1);
    else TerminateProcess(state.process, 1);
    WaitForSingleObject(state.process, 5000);
#else
    kill(state.pid, SIGKILL);
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
#endif
    process_running_locked(state);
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
    // "high" is above normal and not the high class of Windows: the model then gets more processor time than other programs, and the mouse and the windows still respond.
    DWORD priority = NORMAL_PRIORITY_CLASS;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.application.value("process_priority", std::string("normal")) == "high") priority = ABOVE_NORMAL_PRIORITY_CLASS;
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
        HANDLE process = OpenProcess(PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id);
        if (!process) continue;
        SetProcessInformation(process, ProcessPowerThrottling, &throttling, sizeof(throttling));
        // A model process that the router started since the last call begins at the normal priority.
        if (GetPriorityClass(process) != priority) SetPriorityClass(process, priority);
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
    const bool safe = state.crashes.safe_mode(sparkmoe::crash_guard::server);
    const std::string phase = !state.drain.action.empty() ? "draining" : ready ? "ready" : running ? "starting" : safe ? "safe_mode" :
        state.engine_crashed || state.engine_retry_ms ? "backoff" : state.has_exit_code ? "exited" : "stopped";
    json crashed = json::array();
    for (const auto & [model, record] : state.crashes.records()) {
        if (model.empty() || !state.crashes.count(model, now_ms())) continue;
        crashed.push_back({{"model", model}, {"count", state.crashes.count(model, now_ms())}, {"safe_mode", record.safe}, {"at_ms", record.times.back()}, {"exit_code", record.exit_code}});
    }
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
        {"last_failure", state.last_failure},
        {"reloading", state.reloading},
        {"last_error", state.last_error},
        {"configuration_warning", state.configuration_warning},
        {"last_exit_code", state.has_exit_code ? json(state.last_exit_code) : json(nullptr)},
        {"safe_mode", safe},
        {"crash_count", state.crashes.count(sparkmoe::crash_guard::server, now_ms())},
        {"last_crash_at", state.last_crash_ms ? json(state.last_crash_ms) : json(nullptr)},
        {"retry_at_ms", state.engine_retry_ms ? json(state.engine_retry_ms) : json(nullptr)},
        {"crashed_models", crashed},
        {"draining", state.drain.action.empty() ? json(nullptr) : json{{"action", state.drain.action}, {"deadline_ms", state.drain.deadline_ms}}},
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

json browse_models_directory(const std::string & initial_directory, bool file = false, void * owner_window = nullptr, bool template_file = false, bool settings_file = false,
        bool backup_folder = false, bool hebrew = false) {
#if defined(_WIN32)
    // The dialog opens on a thread of the HTTP server: it draws sharp at the scale of each screen, like the window.
    struct dpi_scope {
        DPI_AWARENESS_CONTEXT previous = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        ~dpi_scope() { if (previous) SetThreadDpiAwarenessContext(previous); }
    } dpi;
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
    // the title and the button in the language of the window
    const wchar_t * title = hebrew
        ? (settings_file ? L"\u05d1\u05d7\u05d9\u05e8\u05ea \u05e7\u05d5\u05d1\u05e5 \u05d4\u05d2\u05d3\u05e8\u05d5\u05ea" : template_file ? L"\u05d1\u05d7\u05d9\u05e8\u05ea \u05ea\u05d1\u05e0\u05d9\u05ea \u05e9\u05d9\u05d7\u05d4" : file ? L"\u05d4\u05d5\u05e1\u05e4\u05ea \u05de\u05d5\u05d3\u05dc" :
            backup_folder ? L"\u05d1\u05d7\u05d9\u05e8\u05ea \u05ea\u05d9\u05e7\u05d9\u05d9\u05d4 \u05dc\u05d2\u05d9\u05d1\u05d5\u05d9\u05d9\u05dd" : L"\u05d4\u05d5\u05e1\u05e4\u05ea \u05ea\u05d9\u05e7\u05d9\u05d9\u05ea \u05de\u05d5\u05d3\u05dc\u05d9\u05dd")
        : (settings_file ? L"Choose a settings file" : template_file ? L"Choose a chat template" : file ? L"Add model" :
            backup_folder ? L"Choose a folder for the backups" : L"Add model folder");
    if (SUCCEEDED(result)) result = dialog->SetTitle(title);
    if (SUCCEEDED(result)) result = dialog->SetOkButtonLabel(hebrew ? L"\u05d1\u05d7\u05d9\u05e8\u05d4" : L"Select");
    const COMDLG_FILTERSPEC filters[] = {{hebrew ? L"\u05de\u05d5\u05d3\u05dc\u05d9\u05dd \u05de\u05e1\u05d5\u05d2 GGUF" : L"GGUF models", L"*.gguf"}};
    const COMDLG_FILTERSPEC template_filters[] = {{hebrew ? L"\u05ea\u05d1\u05e0\u05d9\u05d5\u05ea \u05e9\u05d9\u05d7\u05d4" : L"Chat templates", L"*.jinja;*.jinja2;*.txt"}};
    const COMDLG_FILTERSPEC settings_filters[] = {{hebrew ? L"\u05d4\u05d2\u05d3\u05e8\u05d5\u05ea \u05e9\u05dc Spark Edge" : L"Spark Edge settings", L"*.json"}};
    if (SUCCEEDED(result) && file) result = dialog->SetFileTypes(1, settings_file ? settings_filters : template_file ? template_filters : filters);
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

// A stop, a restart or an exit lets the requests that run now end first. New requests are refused while an object of this exists.
class request_drain {
public:
    // now: do not wait. Throws when another stop waits already.
    request_drain(app_state & state, const std::string & action, int wait_seconds, bool now) : state_(state) {
        std::unique_lock<std::mutex> lock(state.mutex);
        if (!state.drain.action.empty()) throw std::runtime_error("The model server is already stopping.");
        state.drain.action = action;
        state.drain.deadline_ms = now_ms() + int64_t(1000) * wait_seconds;
        state.drain.now = now;
        state.drain.cancelled = false;
        const auto ended = [&]() { return state.active_requests <= 0 || state.drain.now || state.drain.cancelled; };
        if (!ended()) {
            const int count = state.active_requests;
            lock.unlock();
            log_event(state, log_level::info, "engine", "engine.draining", "Waiting for " + std::to_string(count) + " active request(s) before the " + action, {{"requests", count}, {"action", action}});
            lock.lock();
        }
        state.drain_wakeup.wait_for(lock, std::chrono::seconds(wait_seconds), ended);
        cancelled = state.drain.cancelled;
        // the requests that are left end in the middle, and their answers say that it was asked for
        if (!cancelled) state.stops_asked[""] = now_ms();
    }
    ~request_drain() {
        std::lock_guard<std::mutex> lock(state_.mutex);
        state_.drain = {};
    }
    request_drain(const request_drain &) = delete;
    request_drain & operator=(const request_drain &) = delete;
    bool cancelled = false;

private:
    app_state & state_;
};

// Ends or cancels the wait of a request_drain. Returns false when nothing waits.
bool end_drain(app_state & state, bool cancel) {
    std::lock_guard<std::mutex> lock(state.mutex);
    if (state.drain.action.empty()) return false;
    (cancel ? state.drain.cancelled : state.drain.now) = true;
    state.drain_wakeup.notify_all();
    return true;
}

// How long a stop waits for the running requests when the user does not choose.
constexpr int drain_seconds = 30;

std::vector<std::string> models_to_restore(app_state & state);

// Stops the model server. The models save their conversations first, and load again after the next start.
void stop_engine(app_state & state) {
    std::lock_guard<std::mutex> operation(state.operation_mutex);
    auto restore = models_to_restore(state);
    save_conversations_before_stop(state);
    std::lock_guard<std::mutex> lock(state.mutex);
    // the server crashed a moment ago, or is in safe mode
    if (restore.empty()) restore = std::move(state.crashed_with);
    add_restore_left_locked(state, restore);
    stop_router_locked(state);
    state.last_failure.clear();
    // kept for the next start
    state.restore_models = std::move(restore);
    state.restore_pending = false;
    ++state.restore_generation;
}

// The user starts the model server. The models that ran before the stop, or before the crash, load again.
void start_engine(app_state & state, bool restart = false) {
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!restart && !state.drain.action.empty()) throw std::runtime_error("The model server is stopping now.");
        if (process_running_locked(state)) throw std::runtime_error("The model server is already running.");
        auto restore = std::move(state.restore_models);
        if (restore.empty()) restore = std::move(state.crashed_with);
        // a model that crashed again and again waits for the user
        restore.erase(std::remove_if(restore.begin(), restore.end(), [&](const std::string & id) { return state.crashes.safe_mode(id); }), restore.end());
        state.crashes.forgive(sparkmoe::crash_guard::server);
        start_router_locked(state);
        state.restore_models = std::move(restore);
        state.restore_pending = !state.restore_models.empty();
    }
    state.restore_wakeup.notify_all();
}

// Ends the HTTP server, so the application exits. An open event stream keeps a server thread busy, so the streams end first.
void stop_http_server(app_state & state, httplib::Server & server) {
    state.next_manager_port = -1;
    if (state.stop_events) state.stop_events();
    server.stop();
}

#if defined(_WIN32)
constexpr int sparkmoe_icon_resource = 101;
constexpr int sparkmoe_tray_dark_icon_resource = 102;
constexpr int sparkmoe_tray_light_icon_resource = 103;
constexpr UINT tray_callback_message = WM_APP + 1;
constexpr UINT tray_timer_id = 1;
constexpr UINT tray_command_open = 1001;
constexpr UINT tray_command_start = 1002;
constexpr UINT tray_command_stop = 1003;
constexpr UINT tray_command_exit = 1004;
constexpr UINT tray_command_quick = 1006;
constexpr UINT tray_notice_message = WM_APP + 2;
constexpr UINT tray_hotkey_message = WM_APP + 3;
constexpr int tray_hotkey_id = 1;

class notification_area {
public:
    notification_area(app_state & state, httplib::Server & server, std::wstring app_id) : state_(state), server_(server), app_id_(std::move(app_id)) {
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
        if (stop_thread_.joinable()) {
            stop_thread_.join();
        }
    }

    // A short notice of Windows. A click on it opens the route, or the window as it is.
    void notify(const std::wstring & title, const std::wstring & text, const std::string & route = {}) {
        std::lock_guard<std::mutex> lock(lifecycle_mutex_);
        if (!window_) return;
        notices_.push_back({title, text, route});
        PostMessageW(window_, tray_notice_message, 0, 0);
    }

    // Reads the shortcut of the small window from the settings again, and waits for the result. Call without the state lock.
    void refresh_hotkey() {
        HWND window;
        {
            std::lock_guard<std::mutex> lock(lifecycle_mutex_);
            window = window_;
        }
        DWORD_PTR result = 0;
        if (window) SendMessageTimeoutW(window, tray_hotkey_message, 0, 0, SMTO_ABORTIFHUNG, 2000, &result);
    }

private:
    static constexpr const wchar_t * window_class_name = L"SparkMoE.NotificationArea";
    std::thread stop_thread_;
    std::atomic<bool> stopping_{false};

    struct notice {
        std::wstring title, text;
        std::string route;
    };

    void show_next_notice() {
        notice next;
        {
            std::lock_guard<std::mutex> lock(lifecycle_mutex_);
            if (notices_.empty()) return;
            next = std::move(notices_.front());
            notices_.pop_front();
        }
        if (sparkmoe::show_toast(app_id_, next.title, next.text, sparkmoe::route_link(next.route)) || !icon_added_) return;
        // A copy that was not installed uses the notice of its icon.
        notice_route_ = next.route;
        const auto & [title, text, route] = next;
        NOTIFYICONDATAW data = icon_data_;
        data.uFlags = NIF_INFO;
        data.dwInfoFlags = NIIF_INFO;
        lstrcpynW(data.szInfoTitle, title.c_str(), ARRAYSIZE(data.szInfoTitle));
        lstrcpynW(data.szInfo, text.c_str(), ARRAYSIZE(data.szInfo));
        Shell_NotifyIconW(NIM_MODIFY, &data);
    }

    // Takes the shortcut from Windows for all programs, or gives it back.
    void apply_hotkey(HWND window) {
        std::string text;
        {
            std::lock_guard<std::mutex> lock(state_.mutex);
            text = state_.application.value("quick_ask_keys", std::string());
        }
        const std::string state = state_.quick_ask_state.load();
        if (text == hotkey_text_ && (state == "ready" || state == "off")) return;
        UnregisterHotKey(window, tray_hotkey_id);
        hotkey_text_ = text;
        const auto keys = sparkmoe::parse_hotkey(text);
        if (!keys) state_.quick_ask_state = "off";
        else state_.quick_ask_state = RegisterHotKey(window, tray_hotkey_id, keys->modifiers | MOD_NOREPEAT, keys->key) ? "ready" : "taken";
        append_log(state_, "Quick question shortcut " + text + ": " + state_.quick_ask_state.load());
    }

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

    // The color of the taskbar, which Windows keeps apart from the color of the apps. Without the value the taskbar is dark.
    static bool taskbar_is_light() {
        DWORD light = 0;
        DWORD size = sizeof(light);
        RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"SystemUsesLightTheme", RRF_RT_REG_DWORD, nullptr, &light, &size);
        return light != 0;
    }

    // Puts the icon for the color of the taskbar in icon_data_. Scaling down from a larger frame keeps it sharp at 125% and 150%.
    // Returns the icon it replaces, which the caller destroys after the taskbar has the new one.
    HICON load_icon() {
        light_taskbar_ = taskbar_is_light();
        HICON icon = nullptr;
        for (const int resource : {light_taskbar_ ? sparkmoe_tray_light_icon_resource : sparkmoe_tray_dark_icon_resource, sparkmoe_icon_resource}) {
            if (SUCCEEDED(LoadIconWithScaleDown(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(resource), GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), &icon))) {
                break;
            }
            icon = nullptr;
        }
        icon_data_.hIcon = icon ? icon : LoadIconW(nullptr, MAKEINTRESOURCEW(32512));
        const HICON previous = owned_icon_;
        owned_icon_ = icon;
        return previous;
    }

    void refresh_icon() {
        if (!icon_added_ || taskbar_is_light() == light_taskbar_) {
            return;
        }
        const HICON previous = load_icon();
        icon_data_.uFlags = NIF_ICON | NIF_TIP | NIF_SHOWTIP;
        Shell_NotifyIconW(NIM_MODIFY, &icon_data_);
        if (previous) {
            DestroyIcon(previous);
        }
    }

    bool add_icon(HWND window) {
        icon_data_ = {};
        icon_data_.cbSize = sizeof(icon_data_);
        icon_data_.hWnd = window;
        icon_data_.uID = 1;
        icon_data_.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
        icon_data_.uCallbackMessage = tray_callback_message;
        const HICON previous = load_icon();
        const std::wstring tooltip = tooltip_text(current_snapshot());
        lstrcpynW(icon_data_.szTip, tooltip.c_str(), ARRAYSIZE(icon_data_.szTip));
        const bool added = Shell_NotifyIconW(NIM_ADD, &icon_data_) != FALSE;
        if (previous) {
            DestroyIcon(previous);
        }
        if (!added) {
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
        if (owned_icon_) {
            DestroyIcon(owned_icon_);
            owned_icon_ = nullptr;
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
        log_event(state_, log_level::error, "manager", "tray.error", message);
        MessageBoxW(window_, utf8_to_wide(message).c_str(), L"Spark Edge", MB_OK | MB_ICONERROR | MB_TASKMODAL);
    }

    void open_ui() {
        if (state_.open_ui) state_.open_ui();
    }

    void start_router() {
        try {
            start_engine(state_);
            append_log(state_, "Router started from the notification area");
        } catch (const std::exception & error) {
            show_error(std::string("Router start failed: ") + error.what());
        }
        update_tooltip();
    }

    // How a stop treats the requests that run now: seconds to wait, 0 to end them, or nothing when the user changed their mind.
    std::optional<int> ask_about_requests() {
        const int count = state_.active_requests;
        if (count <= 0) return 0;
        const std::wstring text = state_.hebrew ? (count == 1 ? L"בקשה אחת עדיין פעילה. לחכות שתסתיים, עד " : std::to_wstring(count) + L" בקשות עדיין פעילות. לחכות שיסתיימו, עד ") + std::to_wstring(drain_seconds) +
            L" שניות?\n\nכן: לחכות.  לא: לעצור עכשיו." : std::to_wstring(count) + (count == 1 ? L" request is" : L" requests are") + L" still running. Wait up to " + std::to_wstring(drain_seconds) +
            L" seconds for the end?\n\nYes: wait.  No: stop now.";
        const int choice = MessageBoxW(window_, text.c_str(), L"Spark Edge", MB_YESNOCANCEL | MB_ICONQUESTION | MB_TASKMODAL | (state_.hebrew ? MB_RTLREADING | MB_RIGHT : 0));
        if (choice == IDYES) return drain_seconds;
        return choice == IDNO ? std::optional<int>(0) : std::nullopt;
    }

    // The wait can take a while, so it has a thread of its own and the icon stays alive.
    void end_engine(bool exit) {
        const auto wait = ask_about_requests();
        if (!wait || stopping_.exchange(true)) return;
        if (stop_thread_.joinable()) stop_thread_.join();
        append_log(state_, exit ? "Spark Edge exit requested from the notification area" : "Router stop requested from the notification area");
        stop_thread_ = std::thread([this, exit, seconds = *wait]() {
            try {
                request_drain drain(state_, exit ? "exit" : "stop", seconds, seconds == 0);
                if (!drain.cancelled) {
                    stop_engine(state_);
                    if (exit) stop_http_server(state_, server_);
                }
            } catch (const std::exception & error) { log_event(state_, log_level::error, "engine", "engine.stop_failed", std::string("Router stop failed: ") + error.what()); }
            stopping_ = false;
        });
    }

    void show_menu() {
        const snapshot value = current_snapshot();
        HMENU menu = CreatePopupMenu();
        if (!menu) {
            return;
        }
        AppendMenuW(menu, MF_STRING | MF_DEFAULT, tray_command_open, state_.hebrew ? L"פתיחת Spark Edge" : L"Open Spark Edge");
        AppendMenuW(menu, MF_STRING, tray_command_quick, state_.hebrew ? L"שאלה מהירה" : L"Quick question");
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
                open_ui();
                break;
            case tray_command_quick:
                if (state_.quick_ask) state_.quick_ask(false);
                break;
            case tray_command_start:
                start_router();
                break;
            case tray_command_stop:
                end_engine(false);
                break;
            case tray_command_exit:
                end_engine(true);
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
                } else if (event == NIN_BALLOONUSERCLICK) {
                    if (notice_route_.empty()) open_ui();
                    else if (state_.open_route) state_.open_route(notice_route_);
                }
                return 0;
            }
            case tray_notice_message:
                show_next_notice();
                return 0;
            case tray_hotkey_message:
                apply_hotkey(window);
                return 0;
            case WM_HOTKEY:
                if (state_.quick_ask) state_.quick_ask(true);
                return 0;
            case WM_COMMAND:
                handle_command(LOWORD(wparam));
                return 0;
            case WM_TIMER:
                if (wparam == tray_timer_id) {
                    update_tooltip();
                }
                return 0;
            case WM_SETTINGCHANGE:
                if (lparam && lstrcmpW(reinterpret_cast<LPCWSTR>(lparam), L"ImmersiveColorSet") == 0) {
                    refresh_icon();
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
                UnregisterHotKey(window, tray_hotkey_id);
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
        const bool com = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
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
            apply_hotkey(window);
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
        if (com) CoUninitialize();
    }

    app_state & state_;
    httplib::Server & server_;
    std::wstring app_id_;
    std::thread thread_;
    std::mutex lifecycle_mutex_;
    std::condition_variable lifecycle_condition_;
    HWND window_ = nullptr;
    NOTIFYICONDATAW icon_data_{};
    HICON owned_icon_ = nullptr;
    bool light_taskbar_ = false;
    std::deque<notice> notices_;
    std::string notice_route_;
    std::string hotkey_text_;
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

// A random token in hexadecimal.
std::string random_hex(size_t bytes) {
    std::random_device device;
    std::ostringstream output;
    for (size_t i = 0; i < bytes; ++i) output << std::hex << std::setw(2) << std::setfill('0') << (device() & 0xff);
    return output.str();
}

// The id of a request: the one that the program sent, when it is only safe characters, or a new one. It is in the answer, in the
// request list and in the log, and it goes on to the engine.
std::string request_id(const httplib::Request & request) {
    const auto sent = request.get_header_value("X-Request-Id");
    if (!sent.empty() && sent.size() <= 128 && std::all_of(sent.begin(), sent.end(), [](unsigned char c) { return (c < 128 && std::isalnum(c)) || c == '-' || c == '_' || c == '.' || c == ':'; })) return sent;
    return "req_" + random_hex(8);
}

void set_cors_headers(const httplib::Request & request, httplib::Response & response) {
    const std::string origin = request_origin(request);
    if (!origin.empty()) {
        response.set_header("Access-Control-Allow-Origin", origin);
        response.set_header("Vary", "Origin");
    }
    response.set_header("Access-Control-Allow-Headers", "Content-Type, X-Request-Id");
    response.set_header("Access-Control-Expose-Headers", "X-Request-Id");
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

// Takes a deleted model out of the library. Its name, star, speed and settings stay under its file name and size, so the file gets
// them again whenever it comes back. The caller saves.
void forget_model_locked(app_state & state, const std::string & id, bool & reset_default, bool & reset_helper) {
    const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
    if (model == state.library.end()) return;
    json row = {{"file", native_path((*model)["path"].get<std::string>()).filename().u8string()},
        {"size_bytes", model->value("size_bytes", json(nullptr))}, {"display_name", model->value("display_name", id)}, {"name_custom", model->value("name_custom", false)},
        {"favorite", model->value("favorite", false)}, {"speed", model->value("speed", json(nullptr))}, {"memory", model->value("memory", json(nullptr))},
        {"profile", state.overrides.count(id) ? state.overrides.at(id) : json(nullptr)}, {"at_ms", now_ms()}};
    // the newest settings of a file replace the ones from an earlier time
    json kept = json::array();
    for (const auto & other : state.forgotten_models) {
        if (other.is_object() && (other.value("file", "") != row["file"] || other.value("size_bytes", json(nullptr)) != row["size_bytes"])) kept.push_back(other);
    }
    kept.push_back(std::move(row));
    state.forgotten_models = std::move(kept);
    state.overrides.erase(id);
    if (state.application.value("default_model", "") == id) { state.application["default_model"] = ""; reset_default = true; }
    if (state.application.value("last_loaded_model", "") == id) state.application["last_loaded_model"] = "";
    if (state.router.background_model == id) { state.router.background_model.clear(); reset_helper = true; }
    state.library.erase(model);
}

// A model whose file was deleted leaves the library. A folder or a drive that is not there removes nothing. Returns true when the
// library changed; the caller saves.
bool prune_missing_models_locked(app_state & state) {
    const int64_t now = now_ms();
    bool changed = false;
    json names = json::array();
    bool reset_default = false, reset_helper = false;
    const auto library = state.library;
    for (const auto & model : library) {
        if (model_files_present(model) || !model_folder_present(model)) continue;
        const auto id = model["id"].get<std::string>();
        forget_model_locked(state, id, reset_default, reset_helper);
        log_event(state, log_level::info, "model", "model.removed", "The file of the model " + id + " was deleted, so the model left the library. Its settings are kept.", {{"model", id}});
        names.push_back(model.value("display_name", id));
        changed = true;
    }
    if (!names.empty()) state.removed_notice = {{"at_ms", now}, {"models", names}, {"default", reset_default}, {"helper", reset_helper}};
    return changed;
}

// Removes deleted models and saves. Call with operation_mutex held.
void prune_missing_models(app_state & state) {
    std::lock_guard<std::mutex> lock(state.mutex);
    const auto library = state.library;
    const auto overrides = state.overrides;
    const auto forgotten = state.forgotten_models;
    const auto application = state.application;
    const auto router = state.router;
    if (!prune_missing_models_locked(state)) return;
    ++state.revision;
    try {
        write_preset_locked(state);
        save_config_locked(state);
    } catch (...) {
        state.library = library;
        state.overrides = overrides;
        state.forgotten_models = forgotten;
        state.application = application;
        state.router = router;
        --state.revision;
        write_preset_locked(state);
        throw;
    }
    ++state.catalog_revision;
    state.catalog_reload_pending = true;
}

// Called with operation_mutex held.
void refresh_model_directory(app_state & state, const std::vector<std::string> & folders, const json & discovered) {
    std::lock_guard<std::mutex> lock(state.mutex);
    if (model_folders(state.router) != folders) return;
    const auto revision = state.catalog_revision;
    merge_library_locked(state, discovered);
    if (prune_missing_models_locked(state)) {
        ++state.revision;
        save_config_locked(state);
    }
    write_preset_locked(state);
    if (state.catalog_revision == revision) ++state.catalog_revision;
    state.applied_router.model_directory = state.router.model_directory;
    state.applied_router.extra_model_directories = state.router.extra_model_directories;
    state.catalog_reload_pending = true;
}

// The files that go when a model is deleted from the drive: its parts, and its vision file and MTP file when no other model uses them.
// Call with state.mutex held.
json files_to_delete_locked(const app_state & state, const json & model) {
    const auto id = model["id"].get<std::string>();
    std::set<std::string> used;
    const auto uses = [&](const std::string & path) { if (!path.empty()) used.insert(path_key(path)); };
    for (const auto & other : state.library) {
        // the file of the faster writing is a row of its own too, which nobody chooses
        if (other["id"] == id || sparkmoe::is_draft_model(other)) continue;
        uses(other["path"].get<std::string>());
        for (const auto & file : other.value("files", json::array())) uses(file.get<std::string>());
        for (const char * part : {"mmproj", "mtp_model"}) uses(other.value(part, std::string()));
        const auto profile = state.overrides.find(other["id"].get<std::string>());
        if (profile != state.overrides.end()) uses(profile->second.value("mtp_model", std::string()));
    }
    json result = {{"files", json::array()}, {"size_bytes", 0}, {"kept", json::array()}};
    uint64_t total = 0;
    const auto add = [&](const std::string & path) {
        std::error_code error;
        const auto size = std::filesystem::file_size(native_path(path), error);
        if (error) return;
        total += size;
        result["files"].push_back({{"path", path}, {"size_bytes", size}});
    };
    for (const auto & file : model.value("files", json::array({model["path"]}))) add(file.get<std::string>());
    for (const char * part : {"mmproj", "mtp_model"}) {
        const auto path = model.value(part, std::string());
        if (path.empty()) continue;
        if (used.count(path_key(path))) result["kept"].push_back(path);
        else add(path);
    }
    result["size_bytes"] = total;
    return result;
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
    log_event(state, log_level::warn, "engine", "engine.save_timeout", "The models did not stop in time, the server stops without saving their conversations");
}

bool model_failed(const json & models, const std::string & id) {
    for (const auto & model : models) if (model.value("id", "") == id) return model.value("status", json::object()).value("failed", false);
    return false;
}

// The part of the weights that is read over all load stages, or -1 when the router reports none.
double weights_read(const json & progress) {
    if (!progress.is_object() || !progress.contains("value") || !progress["value"].is_number()) return -1;
    double value = std::clamp(progress["value"].get<double>(), 0.0, 1.0);
    const auto stages = progress.value("stages", json::array());
    if (stages.is_array() && !stages.empty()) {
        const auto current = std::find(stages.begin(), stages.end(), progress.value("current", json()));
        if (current != stages.end()) value = (static_cast<double>(current - stages.begin()) + value) / static_cast<double>(stages.size());
    }
    return value;
}

// Follows the load of each model in the list of the router.
void track_loads(app_state & state, const json & runtime) {
    if (!runtime.is_array()) return;
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string());
        const auto status = row.value("status", json::object());
        const auto value = status.value("value", std::string());
        if (id.empty()) continue;
        if (value == "loading") state.load_times->loading(id, weights_read(status.value("progress", json())), now_ms());
        else if (value == "loaded" || value == "sleeping") state.load_times->loaded(id, now_ms());
        else state.load_times->ended(id);
    }
}

// Counts one generation request from admission until its response is finished. Create it with operation_mutex held, so actions that check active requests see it.
struct request_lease {
    request_lease(app_state & state, std::string model) : state(state), model(std::move(model)) {
        ++state.active_requests;
        std::lock_guard<std::mutex> lock(state.mutex);
        ++state.model_requests[this->model];
        state.model_last_used[this->model] = now_ms();
        state.times_changed = true;
        if (this->model == state.pair.first || this->model == state.pair.second) state.pair.used_ms = now_ms();
    }
    ~request_lease() {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (--state.model_requests[model] <= 0) state.model_requests.erase(model);
        if (--state.active_requests <= 0) state.drain_wakeup.notify_all();
    }
    request_lease(const request_lease &) = delete;
    request_lease & operator=(const request_lease &) = delete;
    app_state & state;
    std::string model;
};

// The other model of the comparison that this model is a part of, or empty. Call with state.mutex held.
std::string pair_partner_locked(const app_state & state, const std::string & id) {
    if (id.empty() || state.pair.second.empty()) return {};
    return state.pair.first == id ? state.pair.second : state.pair.second == id ? state.pair.first : std::string();
}

// The router has room for more models than the limit of the user, so the manager keeps that limit: before a model loads, it
// unloads the idle ones used least recently. The background model does not count, and neither does the partner in a comparison.
// Call with operation_mutex held. Returns false while the others are busy.
bool make_room(app_state & state, const router_config & router, const std::string & id, json runtime) {
    if (router.models_max <= 0 || id == router.background_model) return true;
    while (true) {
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
            others.erase(pair_partner_locked(state, id));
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
        bool stopped = false;
        for (int attempt = 0; attempt < 300 && !stopped; ++attempt) {
            runtime = router_models(router.port);
            stopped = !model_running(model_status(runtime, idle));
            if (!stopped) std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
        if (!stopped) throw sparkmoe::spark_error("SE-BUSY-UNLOADING");
    }
}

// An explicit choice of the user always gets a model slot. A model that still loads stops loading, background work on the
// other model gets a few seconds and then ends, and a model that answers ends its answers only after the user agreed (replace).
// full: the router refused the load, so the slots count as taken whatever the count says (its memory limit).
// Call with operation_mutex held.
void free_slot_for_choice(app_state & state, const router_config & router, const std::string & id, json runtime, bool replace, bool full) {
    if (router.models_max <= 0 || (!router.background_model.empty() && id == router.background_model)) return;
    const auto patience = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    std::string partner;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        partner = pair_partner_locked(state, id);
    }
    while (true) {
        std::vector<std::string> others;
        for (const auto & row : runtime) {
            const auto other = row.value("id", std::string());
            if (other == id || other == router.background_model || other == partner || !model_running(model_status(runtime, other))) continue;
            others.push_back(other);
        }
        if (others.empty() || (!full && static_cast<int>(others.size()) < router.models_max)) return;
        // what keeps each of them: requests by kind, or a load
        std::map<std::string, std::vector<json>> work;
        const json active = state.requests ? state.requests->live().value("active", json::array()) : json::array();
        for (const auto & request : active) {
            const auto model = request.value("model", std::string());
            if (std::find(others.begin(), others.end(), model) != others.end()) work[model].push_back(request.value("source", json::object()));
        }
        std::string idle, loading, background, answering;
        int64_t oldest = std::numeric_limits<int64_t>::max();
        int idle_count = 0;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            for (const auto & other : others) {
                const bool busy = state.model_requests.count(other) || work.count(other);
                const auto status = model_status(runtime, other);
                if (!busy && status == "loading") { loading = other; continue; }
                if (!busy) {
                    ++idle_count;
                    const auto used = state.model_last_used.find(other);
                    const int64_t time = used == state.model_last_used.end() ? 0 : used->second;
                    if (time < oldest) { oldest = time; idle = other; }
                    continue;
                }
                // a request that is not in the list any more ends now, so it gets the same few seconds
                const auto & sources = work[other];
                const bool only_background = std::all_of(sources.begin(), sources.end(), [](const json & source) { return sparkmoe::in_background(source.value("kind", "")); });
                if (only_background) background = other;
                else if (answering.empty()) answering = other;
            }
        }
        // enough idle models: make_room unloads them, the least recently used first
        if (!full && static_cast<int>(others.size()) - idle_count < router.models_max) return;
        std::string victim = full && !idle.empty() ? idle : loading;
        if (victim.empty() && !background.empty() && answering.empty()) {
            if (std::chrono::steady_clock::now() < patience && !replace) {
                std::this_thread::sleep_for(std::chrono::milliseconds(250));
                runtime = router_models(router.port);
                continue;
            }
            victim = background;
        }
        if (victim.empty() && replace) victim = !answering.empty() ? answering : background;
        if (victim.empty()) {
            // the question for the user names what keeps the model
            const auto & sources = work[answering];
            const json source = sources.empty() ? json::object() : sources.front();
            throw sparkmoe::spark_error("SE-BUSY-SWAP", {{"model", id}, {"busy_model", answering}, {"kind", source.value("kind", "chat")},
                {"name", source.value("name", "")}, {"requests", sources.size()}});
        }
        log_event(state, log_level::info, "model", "model.swapped", "The model " + victim + " stops so that " + id + " can load", {{"model", victim}, {"next_model", id}});
        httplib::Client client("127.0.0.1", router.port);
        client.set_connection_timeout(1);
        client.set_read_timeout(30);
        if (!client.Post("/models/unload", json({{"model", victim}}).dump(), "application/json")) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
        bool stopped = false;
        for (int attempt = 0; attempt < 300 && !stopped; ++attempt) {
            runtime = router_models(router.port);
            stopped = !model_running(model_status(runtime, victim));
            if (!stopped) std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
        if (!stopped) throw sparkmoe::spark_error("SE-BUSY-UNLOADING");
        // its answers end a moment later, and new settings of the chosen model wait for every request
        for (int attempt = 0; attempt < 50; ++attempt) {
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (!state.model_requests.count(victim)) break;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
        full = false;
    }
}

// Unloads a model for the user and waits until it is gone.
// wait: requests that already end, such as an answer that its window just stopped, get a few seconds, and the error names what
// still keeps the model. stop: the user agreed to end its answers too. Call without operation_mutex.
void unload_model(app_state & state, const std::string & requested, bool wait, bool stop) {
    const auto patience = std::chrono::steady_clock::now() + std::chrono::seconds(5);
    std::string id;
    int port = 0;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        id = canonical_model(state, requested);
        state.last_failure.clear();
        ++state.restore_generation;
    }
    while (true) {
        {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            bool busy;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                port = state.applied_router.port;
                busy = state.model_requests.count(id) > 0;
            }
            bool ready = !busy || stop;
            if (!ready && !wait) throw sparkmoe::spark_error("SE-BUSY-ACTIVE-REQUESTS");
            if (!ready) {
                std::vector<json> sources;
                const json active = state.requests ? state.requests->live().value("active", json::array()) : json::array();
                for (const auto & request : active) if (request.value("model", std::string()) == id) sources.push_back(request.value("source", json::object()));
                const auto of_kind = [&](const std::vector<std::string> & kinds) {
                    return std::find_if(sources.begin(), sources.end(), [&](const json & source) { return std::find(kinds.begin(), kinds.end(), source.value("kind", std::string("chat"))) != kinds.end(); });
                };
                // an agent or another program does not stop by itself, so the question does not wait for it
                auto keeps = of_kind({"agent", "api"});
                const bool late = std::chrono::steady_clock::now() >= patience;
                if (keeps == sources.end() && late) keeps = of_kind({"chat"});
                if (keeps != sources.end()) {
                    throw sparkmoe::spark_error("SE-BUSY-UNLOAD", {{"busy_model", id}, {"kind", keeps->value("kind", "chat")}, {"name", keeps->value("name", "")}, {"requests", sources.size()}});
                }
                // only a title, a summary or a request that ends now is left
                ready = late;
            }
            if (ready) {
                // the window stops a load that failed or ended a moment earlier: nothing is left to unload
                if (wait && !model_running(model_status(router_models(port), id))) return;
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    state.stops_asked[id] = now_ms();
                }
                httplib::Client client("127.0.0.1", port);
                client.set_connection_timeout(1);
                client.set_read_timeout(30);
                const auto result = client.Post("/models/unload", json({{"model", id}}).dump(), "application/json");
                if (!result) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
                if (result->status != 200) throw sparkmoe::upstream_error(result->status, result->body);
                break;
            }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    for (int attempt = 0; attempt < 300; ++attempt) {
        if (model_status(router_models(port), id) == "unloaded") return;
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    throw sparkmoe::spark_error("SE-BUSY-UNLOADING");
}

// Notes the memory that a running model holds, for its plan. Call without state.mutex.
void note_model_memory(app_state & state, const std::string & requested) {
    std::string id;
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        id = canonical_model(state, requested);
        port = state.applied_router.port;
    }
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(0, 300000);
    client.set_read_timeout(1);
    const auto result = client.Get("/sparkmoe/v1/paging?autoload=0&model=" + httplib::encode_uri_component(id));
    const auto body = result && result->status == 200 ? json::parse(result->body, nullptr, false) : json();
    const uint64_t bytes = body.is_object() ? body.value("process_rss_bytes", uint64_t(0)) : 0;
    std::lock_guard<std::mutex> lock(state.mutex);
    if (bytes) state.model_memory[id] = bytes / 1048576;
    // a busy engine that did not answer in time still holds the memory
    else if (result || !state.loaded_models.count(id)) state.model_memory.erase(id);
}

// Changes the expert cache of a running model before its next token.
void resize_running_cache(int port, const std::string & id, int mib) {
    httplib::Client client("127.0.0.1", port);
    client.set_connection_timeout(1);
    client.set_read_timeout(10);
    const auto result = client.Post("/sparkmoe/v1/paging/cache?autoload=0&model=" + httplib::encode_uri_component(id),
        json({{"model", id}, {"cache_mib", mib}}).dump(), "application/json");
    if (!result) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
    if (result->status != 202) throw sparkmoe::upstream_error(result->status, result->body);
}

// Gives a running model the size of the expert cache that was saved for it, where it can take one. A model that cannot, or an engine
// that does not answer, keeps its size, and the saved one waits for the next load. Call without state.mutex.
void follow_saved_cache(app_state & state, const std::string & id) {
    std::lock_guard<std::mutex> changing(state.cache_mutex);
    int port, mib;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        const auto saved = profile_from_json(recipe_locked(state, id), state.default_profile);
        if (!cache_follows_locked(state, id) || !fixed_cache(saved) || saved.cache_policy != "hybrid") return;
        const auto live = state.live_cache.find(id);
        if ((live == state.live_cache.end() ? state.applied_profiles.at(id).cache : live->second) == saved.cache) return;
        port = state.applied_router.port;
        mib = saved.cache;
    }
    try {
        if (!model_running(model_status(router_models(port), id))) return;
        resize_running_cache(port, id, mib);
        std::lock_guard<std::mutex> lock(state.mutex);
        state.live_cache[id] = mib;
    } catch (const std::exception & error) {
        append_log(state, "The expert cache of " + id + " keeps its size until the next load: " + error.what());
    }
}

// Two models of a comparison that write at the same time get half of the processor each. A model that writes alone gets all of it.
// An engine without this address goes on as it was. Call without state.mutex.
void share_processor(app_state & state) {
    std::lock_guard<std::mutex> sharing(state.share_mutex);
    std::map<std::string, int> wanted;
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        port = state.applied_router.port;
        for (const auto & entry : state.cpu_shares) wanted[entry.first] = 1;
        const auto writes = [&](const std::string & id) { return state.model_requests.count(id) && state.loaded_models.count(id); };
        if (!state.pair.second.empty() && writes(state.pair.first) && writes(state.pair.second)) wanted[state.pair.first] = wanted[state.pair.second] = 2;
        for (auto entry = wanted.begin(); entry != wanted.end();) {
            const auto now = state.cpu_shares.find(entry->first);
            entry = (now == state.cpu_shares.end() ? 1 : now->second) == entry->second ? wanted.erase(entry) : std::next(entry);
        }
    }
    for (const auto & [id, models] : wanted) {
        httplib::Client client("127.0.0.1", port);
        client.set_connection_timeout(1);
        client.set_read_timeout(2);
        const auto result = client.Post("/sparkmoe/v1/cpu-share?autoload=0&model=" + httplib::encode_uri_component(id),
            json({{"model", id}, {"models", models}}).dump(), "application/json");
        if (result && result->status == 200) append_log(state, "The model " + id + " uses " + (models == 1 ? "the whole processor" : "half of the processor"));
        std::lock_guard<std::mutex> lock(state.mutex);
        // the engine did not answer in time: the next look tries again, but not for a model that left
        if (models == 1) { if (result || !state.loaded_models.count(id)) state.cpu_shares.erase(id); }
        else if (result) state.cpu_shares[id] = models;
    }
}

// Whether the second model of a comparison has room next to the first one, with the small plan that it gets there. fits: the
// memory of Windows stays free too. tight: it loads, but the computer may slow down. none: missing_mib is what has to be freed.
// Call with state.mutex held.
json pair_fit_locked(const app_state & state, const std::string & first, const std::string & second) {
    constexpr int64_t least_free = 512;
    const auto need = [&](const std::string & id, bool compact) {
        const auto profile = resolved_profile(state, id, compact);
        const json plan = model_recommendation(state, id, profile);
        const bool whole = plan["fits_in_ram"].get<bool>();
        return std::make_pair(static_cast<int64_t>(plan_memory_mib(plan, profile, whole ? plan["expert_mib"].get<uint64_t>() : static_cast<uint64_t>(std::max(0, profile.cache)))), plan);
    };
    const json memory = recommendation_json();
    const auto [size, plan] = need(second, true);
    int64_t free = memory["available_ram_mib"].get<int64_t>() - size - static_cast<int64_t>(background_reserve_mib(state, second));
    // the first model takes its memory only when it loads
    if (!state.loaded_models.count(first)) free -= need(first, false).first;
    const int64_t reserve = static_cast<int64_t>(windows_reserve_mib(state.application, memory["total_ram_mib"].get<uint64_t>()));
    const bool loaded = state.loaded_models.count(second) > 0;
    return {{"fit", loaded || (free >= reserve && plan["fits_in_ram"].get<bool>()) ? "fits" : free >= least_free ? "tight" : "none"}, {"loaded", loaded},
        {"size_mib", size}, {"free_mib", std::max<int64_t>(0, free)}, {"missing_mib", std::max<int64_t>(0, least_free - free)}, {"estimate", plan["estimate"]}};
}

// A model that compares texts (embedding, rerank) does not load for a chat. The engine loads it for /v1/embeddings and /v1/rerank.
void require_chat_model(app_state & state, const std::string & requested) {
    std::lock_guard<std::mutex> lock(state.mutex);
    const auto id = canonical_model(state, requested);
    for (const auto & model : state.library) {
        if (model["id"] == id && !sparkmoe::model_purpose(model).empty()) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-CHAT", {{"model", id}});
    }
}

// request: a generation request; the router loads the model when the request reaches it.
// start: load the model if it is not running.
// apply: also reload a running model whose saved settings changed.
enum class prepare_mode { request, start, apply };

void follow_models_locked(app_state & state, const json & runtime);

// Call with operation_mutex held. Requests keep their applied settings until the next load.
// Returns false when a request must wait until no request is active before settings are applied.
// running_only: a request that must not load a model, so it is refused when the model does not run. A model that loads now counts as running.
bool prepare_model(app_state & state, const std::string & requested, prepare_mode mode, bool replace = false, bool running_only = false) {
    std::string id;
    router_config router;
    const bool by_user = mode != prepare_mode::request && !state.restoring;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!state.drain.action.empty()) throw sparkmoe::spark_error("SE-ENGINE-DRAINING");
        id = canonical_model(state, requested);
        // a new action on models: the strip stops showing the failure of an earlier load
        if (mode != prepare_mode::request || state.last_failure != id) state.last_failure.clear();
        // and a restore that still runs leaves the models to the user
        if (by_user) {
            ++state.restore_generation;
            state.crashes.forgive(id);
        }
        const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
        if (model == state.library.end() || sparkmoe::is_draft_model(*model)) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", {{"model", requested}});
        if (model->contains("error") || !model_files_present(*model)) throw sparkmoe::spark_error("SE-LOAD-FILES-MISSING", {{"model", id}});
        if (!process_running_locked(state)) {
            if (by_user) forgive_crashes_locked(state);
            else if (state.crashes.safe_mode(sparkmoe::crash_guard::server)) throw sparkmoe::spark_error("SE-ENGINE-SAFE-MODE");
            // the supervisor starts it again in a moment, and the request waits for it
            else if (state.engine_crashed || state.engine_retry_ms) return false;
            start_router_locked(state);
        }
        router = state.applied_router;
    }
    httplib::Client client("127.0.0.1", router.port);
    client.set_connection_timeout(1);
    client.set_read_timeout(120);
    for (int attempt = 0; attempt < 100; ++attempt) {
        const auto health = client.Get("/health");
        if (health && health->status == 200) break;
        if (attempt == 99) throw sparkmoe::spark_error("SE-ENGINE-STARTING");
        {
            // It ended: the supervisor needs operation_mutex to start it again.
            std::lock_guard<std::mutex> lock(state.mutex);
            if (!process_running_locked(state)) {
                if (mode == prepare_mode::request) return false;
                throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
            }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    const auto runtime = router_models(router.port);
    const auto status = model_status(runtime, id);
    const bool running = model_running(status);
    if (!running && runtime.is_array()) {
        // a crash a moment ago counts now: the next load takes its mark off
        std::lock_guard<std::mutex> lock(state.mutex);
        follow_models_locked(state, runtime);
        if (mode != prepare_mode::request) state.last_failure.clear();
        if (by_user) state.crashes.forgive(id);
    }
    if (mode == prepare_mode::request && !running && running_only) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-LOADED", {{"model", id}});
    if (mode == prepare_mode::request && !running && !router.models_autoload) throw sparkmoe::spark_error("SE-REQ-AUTOLOAD-DISABLED");
    if (!running && !by_user) {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.crashes.safe_mode(id)) throw sparkmoe::spark_error("SE-LOAD-SAFE-MODE", {{"model", id}});
    }
    if (!running) measure_model(state, id);
    if (!running || mode == prepare_mode::apply) note_model_memory(state, id);
    bool pending;
    bool remeasured = false;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!running) {
            state.live_cache.erase(id);
            state.stops_asked.erase(id);
            // it loads with all of its threads
            state.cpu_shares.erase(id);
            if (state.restoring || id == state.applied_router.background_model || id == state.pair.second) state.loads_asked.erase(id);
            else state.loads_asked.insert(id);
        }
        pending = !state.applied_recipes.count(id) || load_pending_locked(state, id);
        // A model that is not running loads with its measured memory plan. Only its own preset section changes, so running models are untouched.
        // The same holds for the small plan of a comparison, for a careful load, and for the full plan after them.
        if (!pending) {
            const auto & applied = state.applied_profiles.at(id);
            const auto next = resolved_profile(state, id);
            remeasured = applied.careful != next.careful || (!running && ((!applied.memory_measured && next.memory_measured) || applied.compact != next.compact));
        }
    }
    if (running && (mode != prepare_mode::apply || (!pending && !remeasured))) return true;
    if (!running && mode != prepare_mode::request) free_slot_for_choice(state, router, id, runtime, replace, false);
    if (!running && !make_room(state, router, id, mode == prepare_mode::request ? runtime : router_models(router.port))) {
        if (mode == prepare_mode::request) return false;
        throw sparkmoe::spark_error("SE-BUSY-LIMIT");
    }
    if (mode == prepare_mode::request && !pending && !remeasured) return true;
    // Loading a model with its applied settings leaves the other models alone. Applying new settings reloads the presets, which restarts every running model whose preset changed, including through [*].
    if ((pending || (running && remeasured)) && state.active_requests > 0) {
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
        if (rewrite) {
            int loaded_cache = 0;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (state.live_cache.count(id)) loaded_cache = state.applied_profiles.at(id).cache;
            }
            // An unchanged preset does not restart the model, so its cache still has the size that was set while it ran.
            if (loaded_cache > 0 && model_running(load_status)) resize_running_cache(router.port, id, loaded_cache);
            std::lock_guard<std::mutex> lock(state.mutex);
            state.live_cache.erase(id);
        }
        if (load_status == "unloaded" || load_status == "failed") {
            for (int attempt = 0; ; ++attempt) {
                const auto response = client.Post("/models/load", json({{"model", id}}).dump(), "application/json");
                if (!response) throw sparkmoe::spark_error("SE-ENGINE-UNAVAILABLE");
                if (response->status == 200) break;
                const auto error = sparkmoe::upstream_error(response->status, response->body);
                if (error.code != "SE-BUSY-LIMIT") throw sparkmoe::spark_error("SE-LOAD-FAILED", {{"detail", error.what()}});
                // the router keeps the slot of a busy model, also below the count (its memory limit): the choice of the user frees one
                if (attempt > 0) throw error;
                free_slot_for_choice(state, router, id, router_models(router.port), replace, true);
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

// Loads the second model of a comparison next to the first one. The user chose it, after pair_fit_locked told what it takes.
// Call with operation_mutex held, after the comparison before it ended.
void load_pair(app_state & state, const std::string & first, const std::string & second) {
    require_chat_model(state, second);
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (std::none_of(state.library.begin(), state.library.end(), [&](const auto & model) { return model["id"] == second; })) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", {{"model", second}});
        const json fit = pair_fit_locked(state, first, second);
        if (fit["fit"] == "none") throw sparkmoe::spark_error("SE-LOAD-NO-ROOM", {{"model", second}, {"missing_mib", fit["missing_mib"]}});
        port = state.applied_router.port;
    }
    const bool running = model_running(model_status(router_models(port), second));
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (running && pair_partner_locked(state, first) == second) {
            // the next question, perhaps in the other order: which of them was loaded for the comparison stays as it was
            state.pair.used_ms = now_ms();
            return;
        }
        state.pair = {first, second, !running, now_ms()};
    }
    try { prepare_model(state, second, prepare_mode::start); }
    catch (...) {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.pair = {};
        throw;
    }
}

// The comparison ended: the model that was loaded for it leaves, and the other one gets the whole processor again.
// Returns the model that left, or nothing. Call without operation_mutex.
std::string end_pair(app_state & state) {
    std::string second;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.pair.loaded) second = state.pair.second;
        state.pair = {};
    }
    share_processor(state);
    if (second.empty()) return {};
    try { unload_model(state, second, true, false); }
    catch (const std::exception & error) {
        // an agent or a program uses it now, so it leaves when another model needs the place
        append_log(state, "The model " + second + " stays after the comparison: " + error.what());
        return {};
    }
    return second;
}

// The comparison ends by itself when nobody used it for a few minutes, for example after its window closed.
void watch_pair(app_state & state) {
    static const int64_t idle_ms = [] {
        const char * seconds = std::getenv("SPARKMOE_PAIR_IDLE_SECONDS");
        return int64_t(1000) * (seconds && *seconds ? std::max(1, std::atoi(seconds)) : 300);
    }();
    std::string second;
    int port;
    bool ended;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.pair.second.empty() && state.cpu_shares.empty()) return;
        if (state.model_requests.count(state.pair.first) || state.model_requests.count(state.pair.second)) state.pair.used_ms = now_ms();
        second = state.pair.second;
        port = state.applied_router.port;
        ended = !second.empty() && now_ms() - state.pair.used_ms > idle_ms;
    }
    if (ended && model_status(router_models(port), second) != "loading") end_pair(state);
    else share_processor(state);
}

std::vector<std::string> running_models_locked(const app_state & state, const json & runtime) {
    std::vector<std::string> result;
    if (!runtime.is_array()) return result;
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string{});
        // a model that runs only for a comparison does not come back
        if (id.empty() || (state.pair.loaded && id == state.pair.second) || !model_running(model_status(runtime, id))) continue;
        result.push_back(id);
    }
    const auto main = state.application.value("last_loaded_model", std::string{});
    const auto used = [&](const std::string & id) {
        const auto found = state.model_last_used.find(id);
        return found == state.model_last_used.end() ? int64_t(0) : found->second;
    };
    std::stable_sort(result.begin(), result.end(), [&](const auto & a, const auto & b) { return a == main ? b != main : b != main && used(a) > used(b); });
    return result;
}

// The models that run now, so they load again after a restart. Call without state.mutex.
std::vector<std::string> models_to_restore(app_state & state) {
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (!process_running_locked(state)) return {};
        port = state.applied_router.port;
    }
    const auto runtime = router_models(port);
    std::lock_guard<std::mutex> lock(state.mutex);
    return running_models_locked(state, runtime);
}

// Loads the saved models one after the other, as the engine switch does. Stops when the generation changes: a new start, or the user acts on models.
void restore_models(app_state & state, const std::vector<std::string> & models, uint64_t generation) {
    for (int attempt = 0; attempt < 120; ++attempt) {
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            if (state.restore_generation != generation || !process_running_locked(state) || (state.drain.action.empty() && router_ready_locked(state))) break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(250));
    }
    for (const auto & id : models) {
        int port;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            if (state.restore_generation != generation || !process_running_locked(state)) break;
            state.reloading = id;
            port = state.applied_router.port;
        }
        try {
            {
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    if (state.restore_generation != generation) break;
                }
                state.restoring = true;
                try { prepare_model(state, id, prepare_mode::start); }
                catch (...) { state.restoring = false; throw; }
                state.restoring = false;
            }
            log_event(state, log_level::info, "model", "model.restored", "Loading the model " + id + " again after the model server started", {{"model", id}});
            // a large model can take minutes to load
            for (int attempt = 0; attempt < 1800; ++attempt) {
                const auto status = model_status(router_models(port), id);
                if (status == "loaded" || status == "sleeping" || status == "unloaded") break;
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    if (state.restore_generation != generation || !process_running_locked(state)) break;
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(500));
            }
        } catch (const std::exception & error) {
            log_event(state, log_level::warn, "model", "model.restore_failed", "The model " + id + " did not load again after the model server started: " + error.what(), {{"model", id}});
        }
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.restore_generation == generation && process_running_locked(state)) state.restore_left.erase(std::remove(state.restore_left.begin(), state.restore_left.end(), id), state.restore_left.end());
    }
    std::lock_guard<std::mutex> lock(state.mutex);
    state.reloading.clear();
    state.restore_left.clear();
}

// Waits without holding operation_mutex while settings wait for active requests to finish. Runs on the proxy transfer thread, so keepalive covers the wait.
std::shared_ptr<request_lease> admit_request(app_state & state, const std::string & model, bool running_only, const std::function<bool()> & stopped) {
    const auto start = std::chrono::steady_clock::now();
    bool reported = false;
    while (true) {
        {
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            if (prepare_model(state, model, prepare_mode::request, false, running_only)) {
                if (reported) log_event(state, log_level::info, "gateway", "request.waited", "A request for model " + model + " starts after it waited", {{"model", model}});
                return std::make_shared<request_lease>(state, model);
            }
        }
        // The session log shows a request that waits before it reaches the model server, with what it waits for.
        if (!reported && std::chrono::steady_clock::now() - start > std::chrono::seconds(30)) {
            reported = true;
            log_event(state, log_level::info, "gateway", "request.waiting", "A request for model " + model + " is waiting: its new settings need a reload, or no model slot is free, while " +
                std::to_string(state.active_requests.load()) + " request(s) are active", {{"model", model}});
        }
        if (stopped()) throw std::runtime_error("The client closed the connection.");
        std::this_thread::sleep_for(std::chrono::milliseconds(250));
    }
}

// The two answers of a comparison have an address of their own in the engine: the ID of the conversation, a dot and a number.
std::string conversation_of(const std::string & stream) {
    return stream.substr(0, stream.find('.'));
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
        std::unordered_set<std::string> no_chat;
        for (const auto & row : state.library) if (!sparkmoe::model_purpose(row).empty()) no_chat.insert(row["id"].get<std::string>());
        for (const auto & [id, time] : state.model_last_used) if (id != helper && !no_chat.count(id)) recent.emplace_back(time, id);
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
            const double part = state.load_times->loading(model, weights_read(status.value("progress", json())), now_ms());
            return "spark-edge status=loading" + suffix + " progress=" + std::to_string(static_cast<int>(part * 100.0));
        }
        if (value == "loaded" || value == "sleeping") return "spark-edge status=queued" + suffix;
    }
    return "spark-edge status=starting" + suffix;
}

json load_failure_reason(const std::filesystem::path & log_path, const std::string & port, int exit_code);

// The value after an argument in the argument list of a model process, such as the port after "--port".
std::string argument_value(const json & arguments, const std::string & name) {
    if (!arguments.is_array()) return {};
    for (size_t i = 0; i + 1 < arguments.size(); ++i) {
        if (arguments[i].is_string() && arguments[i] == name && arguments[i + 1].is_string()) return arguments[i + 1].get<std::string>();
    }
    return {};
}

// The user asked to stop this model a moment ago, or the model server after a time: a server that started again can crash for itself.
bool stop_asked_locked(const app_state & state, const std::string & model, int64_t server_since) {
    // a model has this long to write its conversations to the drive before it is ended by force
    constexpr int64_t recent_ms = (prompt_disk_stop_timeout + 15) * 1000;
    const auto asked = [&](const std::string & name, int64_t since) {
        const auto found = state.stops_asked.find(name);
        return found != state.stops_asked.end() && found->second >= since;
    };
    const int64_t recent = now_ms() - recent_ms;
    return asked(model, recent) || asked("", std::max(recent, server_since));
}

// A process of a loaded model that ended by itself. It counts once, and the model loads again after a short wait (watch_engine).
// An engine from upstream does not tell a crash from a failed load, so there a failed model that was loaded before counts.
void record_crashes_locked(app_state & state, const json & runtime, const json & before) {
    for (const auto & row : runtime) {
        const json status = row.value("status", json::object());
        if (!status.value("failed", false)) continue;
        const auto id = row.value("id", std::string());
        const auto earlier = model_status(before, id);
        if (!status.value("crashed", false) && ((earlier != "loaded" && earlier != "sleeping") || stop_asked_locked(state, id, state.started_at_ms))) continue;
        const auto port = argument_value(status.value("args", json::array()), "--port");
        const auto key = id + "@" + port;
        if (state.counted_crashes[id] == key) continue;
        state.counted_crashes[id] = key;
        const int exit_code = status.value("exit_code", 0);
        const int64_t now = now_ms();
        state.last_crash_ms = now;
        const auto wait = state.crashes.crashed(id, exit_code, now);
        auto & reason = state.model_failures[id];
        reason = load_failure_reason(state.log_path, port, exit_code);
        reason["key"] = key;
        reason["crashed"] = true;
        state.last_failure = id;
        // a model that ran only for a comparison does not come back
        const bool compared = state.pair.loaded && id == state.pair.second;
        if (wait && !compared) state.model_retries[id] = {now + *wait, state.restore_generation};
        log_event(state, log_level::error, "model", "model.crashed", "The process of the model " + id + " crashed (exit code " + std::to_string(exit_code) + ", crash " + std::to_string(state.crashes.count(id, now)) + " of " +
            std::to_string(sparkmoe::crash_guard::limit) + "). " + (!wait ? "It does not load by itself any more: safe mode" : compared ? "It ran only for a comparison" :
            "It loads again in " + std::to_string(*wait / 1000) + " s"),
            {{"model", id}, {"exit_code", exit_code}, {"crashes", state.crashes.count(id, now)}, {"safe_mode", !wait}});
    }
}

// A failed load that the manager has not seen yet gets its reason from the log, and becomes the failure that the engine strip shows.
void record_failures_locked(app_state & state, const json & runtime) {
    for (const auto & row : runtime) {
        const json status = row.value("status", json::object());
        if (!status.value("failed", false)) continue;
        const std::string id = row.value("id", std::string());
        const std::string port = argument_value(status.value("args", json::array()), "--port");
        const std::string key = id + "@" + port;
        auto & known = state.model_failures[id];
        if (known.is_object() && known.value("key", "") == key) continue;
        known = load_failure_reason(state.log_path, port, status.value("exit_code", 0));
        known["key"] = key;
        state.last_failure = id;
        log_event(state, log_level::error, "model", "model.load_failed", "The model " + id + " did not load (" + known.value("code", "other") + "): " + known.value("text", ""), {{"model", id}, {"reason", known.value("code", "other")}});
    }
}

// What a new list of models from the router means: crashes, failed loads, how far each load is and which settings work.
void follow_models_locked(app_state & state, const json & runtime) {
    const json before = std::exchange(state.last_model_status, runtime);
    state.models_read_ms = now_ms();
    record_crashes_locked(state, runtime, before);
    record_failures_locked(state, runtime);
    track_loads(state, runtime);
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string());
        const auto status = model_status(runtime, id);
        const auto applied = state.applied_recipes.find(id);
        const auto profile = state.applied_profiles.find(id);
        const bool careful = profile != state.applied_profiles.end() && profile->second.careful;
        if ((status == "loaded" || status == "sleeping") && applied != state.applied_recipes.end() && !careful) state.known_good->loaded(id, applied->second, now_ms());
        else state.known_good->ended(id);
        if ((status == "loaded" || status == "sleeping") && state.loads_asked.erase(id)) {
            state.model_last_loaded[id] = now_ms();
            state.times_changed = true;
        }
    }
}

// The last settings of a model that worked, as a full recipe, when they are not the settings of now. Null when there are none.
json earlier_good_recipe_locked(const app_state & state, const std::string & id) {
    const json saved = state.known_good->settings(id);
    if (!saved.is_object()) return nullptr;
    // a setting from a later version has its default value in the saved ones
    const json recipe = profile_json(profile_from_json(saved, state.default_profile));
    return load_settings_locked(state, id, recipe) == load_settings_locked(state, id, recipe_locked(state, id)) ? json(nullptr) : recipe;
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
        follow_models_locked(state, runtime.is_array() ? runtime : json::array());
    }
    const auto library = library_response_locked(state, false).at("models");
    // a model that only compares texts is never the one that the chat goes back to
    std::unordered_set<std::string> no_chat;
    for (const auto & entry : library) if (!entry.value("purpose", "").empty()) no_chat.insert(entry["id"].get<std::string>());
    std::unordered_set<std::string> loaded;
    auto latest = state.application.value("last_loaded_model", std::string{});
    for (const auto & row : runtime) {
        const auto id = row.value("id", std::string{});
        const auto status = model_status(runtime, id);
        if (!id.empty() && (status == "loaded" || status == "sleeping")) {
            loaded.insert(id);
            if (!state.loaded_models.count(id) && !no_chat.count(id) && !(state.pair.loaded && id == state.pair.second)) latest = id;
        }
    }
    state.loaded_models = std::move(loaded);
    if (latest != state.application.value("last_loaded_model", std::string{})) {
        const auto previous = state.application["last_loaded_model"];
        const json previous_recent = state.application["recent_models"];
        state.application["last_loaded_model"] = latest;
        // The newest first, for the menu of the taskbar button.
        json recent = json::array({latest});
        for (const auto & id : previous_recent) if (id != latest && recent.size() < 10) recent.push_back(id);
        state.application["recent_models"] = recent;
        try { save_config_locked(state); }
        catch (const std::exception & error) {
            state.application["last_loaded_model"] = previous;
            state.application["recent_models"] = previous_recent;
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
            // The whole load, for the load bar. The progress of the engine is only about the weights.
            if (model["status"].value("value", "") == "loading") {
                const auto now = now_ms();
                model["status"]["load"] = state.load_times->loading(id, weights_read(model["status"].value("progress", json())), now);
                const auto times = state.load_times->times(id, now);
                if (times.elapsed >= 0) model["status"]["elapsed_s"] = times.elapsed;
                if (times.left >= 0) model["status"]["left_s"] = times.left;
            }
            model["name"] = entry["display_name"];
            model["sparkmoe"] = {{"favorite", entry.value("favorite", false)}, {"is_default", state.application.value("default_model", "") == id}, {"last_loaded", state.application.value("last_loaded_model", "") == id}};
            const auto failure = state.model_failures.find(id);
            if (model["status"].value("failed", false) && failure != state.model_failures.end()) {
                json reason = failure->second;
                reason.erase("key");
                model["sparkmoe"]["failure"] = std::move(reason);
            }
            const auto crashes = state.crashes.records().find(id);
            if (const int count = state.crashes.count(id, now_ms())) {
                model["sparkmoe"]["crashes"] = {{"count", count}, {"safe_mode", crashes->second.safe}, {"at_ms", crashes->second.times.back()}, {"exit_code", crashes->second.exit_code},
                    {"known_good", !earlier_good_recipe_locked(state, id).is_null()}};
            }
            if (const auto applied = state.applied_profiles.find(id); applied != state.applied_profiles.end() && applied->second.careful && model_running(model["status"].value("value", ""))) model["sparkmoe"]["careful"] = true;
        }
        result.push_back(std::move(model));
    }
    return {{"object", "list"}, {"data", result}, {"models", result}, {"status_stale", stale}};
}

// What the supervisor keeps between two looks at the model server.
struct engine_watch {
    sparkmoe::health_watch health;
    // The start of the model server that answered already. Before that it still starts.
    int64_t ready_start = 0;
};

// A model server gets ready within seconds. On a slow drive it can take longer, but not this long.
constexpr int64_t start_limit_ms = 120000;

// A loaded model works now, or is too busy to say. Asked at the model process itself, as the router does not answer.
bool models_work(const json & runtime) {
    for (const auto & row : runtime) {
        const auto status = row.value("status", json::object());
        if (status.value("value", "") != "loaded") continue;
        const auto port = argument_value(status.value("args", json::array()), "--port");
        if (port.empty()) continue;
        httplib::Client client("127.0.0.1", std::atoi(port.c_str()));
        client.set_connection_timeout(1);
        client.set_read_timeout(2);
        const auto answer = client.Get("/slots");
        if (!answer) {
            if (answer.error() == httplib::Error::Read) return true;
            continue;
        }
        const auto slots = json::parse(answer->body, nullptr, false);
        for (const auto & slot : slots.is_array() ? slots : json::array()) if (slot.is_object() && slot.value("is_processing", false)) return true;
    }
    return false;
}

// The supervisor: one look at the model server, twice a second. A model server that ended by itself starts again after a short wait,
// with the models that ran, and so does a single model. After three crashes in ten minutes it stops trying: safe mode.
void watch_engine(app_state & state, engine_watch & watch) {
    const int64_t now = now_ms();
    bool running, start = false, reload = false;
    int64_t started;
    int port;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        running = process_running_locked(state);
        if (state.engine_crashed) {
            state.engine_crashed = false;
            const auto wait = state.crashes.crashed(sparkmoe::crash_guard::server, state.last_exit_code, now);
            state.engine_retry_ms = wait ? now + *wait : 0;
            log_event(state, log_level::error, "engine", "engine.crashed", "The model server crashed (exit code " + std::to_string(state.last_exit_code) + ", crash " + std::to_string(state.crashes.count(sparkmoe::crash_guard::server, now)) + " of " +
                std::to_string(sparkmoe::crash_guard::limit) + "). " + (wait ? "It starts again in " + std::to_string(*wait / 1000) + " s" : std::string("It does not start by itself any more: safe mode")),
                {{"exit_code", state.last_exit_code}, {"crashes", state.crashes.count(sparkmoe::crash_guard::server, now)}, {"safe_mode", !wait}});
        }
        start = !running && state.engine_retry_ms && now >= state.engine_retry_ms;
        started = state.started_at_ms;
        port = state.applied_router.port;
    }
    if (start) {
        std::unique_lock<std::mutex> operation(state.operation_mutex, std::try_to_lock);
        if (!operation.owns_lock()) return;
        std::lock_guard<std::mutex> lock(state.mutex);
        // the user started or stopped it in the meantime
        if (!state.engine_retry_ms || process_running_locked(state)) return;
        auto models = std::move(state.crashed_with);
        models.erase(std::remove_if(models.begin(), models.end(), [&](const std::string & id) { return state.crashes.safe_mode(id); }), models.end());
        try {
            start_router_locked(state);
            log_event(state, log_level::info, "engine", "engine.restarted", "The model server started again after a crash");
            state.restore_models = std::move(models);
            state.restore_pending = !state.restore_models.empty();
        } catch (const std::exception & error) {
            state.last_error = error.what();
            state.crashed_with = std::move(models);
            const auto wait = state.crashes.crashed(sparkmoe::crash_guard::server, -1, now);
            state.engine_retry_ms = wait ? now + *wait : 0;
            log_event(state, log_level::error, "engine", "engine.start_failed", std::string("The model server did not start again: ") + error.what());
        }
        state.restore_wakeup.notify_all();
        return;
    }
    if (!running) return;
    const bool starting = watch.ready_start != started;
    if (starting || watch.health.due(now)) {
        httplib::Client client("127.0.0.1", port);
        client.set_connection_timeout(1);
        client.set_read_timeout(1);
        const auto answer = client.Get("/health");
        const bool ready = answer && answer->status == 200;
        const auto replace = [&](const std::string & reason) {
            log_event(state, log_level::error, "engine", "engine.hung", reason);
            std::lock_guard<std::mutex> lock(state.mutex);
            if (state.started_at_ms == started) kill_router_locked(state);
        };
        if (starting) {
            if (ready) {
                watch.ready_start = started;
                watch.health.reset();
            } else if (now - started > start_limit_ms) {
                replace("The model server did not get ready, so it is ended and starts again");
            }
            return;
        }
        bool busy = state.active_requests > 0;
        if (!ready && !busy) {
            json models;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                models = state.last_model_status;
            }
            busy = models_work(models);
        }
        if (watch.health.checked(ready, busy, now_ms())) {
            replace("The model server does not answer, so it is ended and starts again");
            return;
        }
        if (!ready) return;
    }
    bool read;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        read = now - state.models_read_ms >= 2000;
    }
    const json runtime = read ? router_models(port) : json();
    std::lock_guard<std::mutex> lock(state.mutex);
    if (state.started_at_ms != started) return;
    if (runtime.is_array()) follow_models_locked(state, runtime);
    if (state.known_good->settle(now)) {
        try { sparkmoe::atomic_write(state.data_directory / "known-good.json", state.known_good->to_json().dump(2) + '\n', false); }
        catch (const std::exception & error) { log_event(state, log_level::warn, "settings", "settings.save_failed", std::string("Cannot save the settings that worked: ") + error.what()); }
    }
    for (auto item = state.model_retries.begin(); item != state.model_retries.end();) {
        const auto & [id, retry] = *item;
        if (now < retry.first) { ++item; continue; }
        // the user acted on models, or a request loaded it already
        if (retry.second == state.restore_generation && !model_running(model_status(state.last_model_status, id))) {
            if (std::find(state.restore_models.begin(), state.restore_models.end(), id) == state.restore_models.end()) state.restore_models.push_back(id);
            reload = state.restore_pending = true;
        }
        item = state.model_retries.erase(item);
    }
    if (reload) state.restore_wakeup.notify_all();
}

// Totals of one loaded model at one moment, so the event publisher can turn them into rates.
struct engine_sample {
    int64_t at_ms = 0;
    uint64_t clears = 0; // of the charts, when it was taken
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
    const uint64_t clears = history.clears();
    for (const auto & row : runtime.is_array() ? runtime : json::array()) {
        const auto id = row.value("id", std::string());
        if (id.empty() || model_status(runtime, id) != "loaded") continue;
        const auto query = "?model=" + httplib::encode_query_component(id) + "&autoload=0";
        engine_sample sample;
        sample.at_ms = now;
        sample.clears = clears;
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
            history.add(id, now, change, last.clears);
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

// The application settings, with what the background jobs did and the automatic values, for a window.
// The text of requests and answers goes to the session log for one day after the user turned it on.
constexpr int64_t content_log_ms = int64_t(24) * 60 * 60 * 1000;

bool content_logged_locked(const app_state & state) {
    return state.application.value("log_content", false) && now_ms() < state.application.value("log_content_until_ms", int64_t(0));
}

json application_json_locked(const app_state & state) {
    json result = state.application;
    result["log_content"] = content_logged_locked(state);
    for (const char * key : {"engine_id", "previous_engine_id", "engine_choice", "recent_models"}) result.erase(key);
    result["revision"] = state.revision;
    result["quick_ask_state"] = state.quick_ask_state.load();
    result["memory_reserve_auto_mib"] = automatic_reserve_mib(recommendation_json()["total_ram_mib"].get<uint64_t>());
    result["backup_status"] = state.maintenance["backup"];
    result["update_status"] = state.maintenance["update"];
    result["copy_status"] = state.maintenance["first_copy"];
    return result;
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
        const auto paging = live.is_object() ? live.value("paging", json()) : json();
        if (!paging.is_object() || paging.value("process_rss_bytes", uint64_t(0)) == 0) continue;
        std::lock_guard<std::mutex> lock(state.mutex);
        state.streaming_memory[id] = !paging.value("enabled", false) ? json(nullptr) : json({{"bytes", paging["process_rss_bytes"]}, {"cache_bytes", paging["cache_committed_bytes"]}});
    }
}

// The size of the running log, so a window knows when to read more of it.
json log_size_json(app_state & state) {
    std::lock_guard<std::mutex> lock(state.mutex);
    std::error_code error;
    const auto size = state.log_path.empty() ? 0 : std::filesystem::file_size(state.log_path, error);
    return {{"session", state.log_session}, {"size", error ? 0 : size}, {"events", state.log->revision()}};
}

// Every topic of the live event stream, read once. Returns the live numbers of the engine.
json publish_models(app_state & state, sparkmoe::event_hub & events) {
    events.publish("status", status_json(state));
    json models = public_models(state, true);
    events.publish("models", {{"data", models["data"]}, {"stale", models["status_stale"]}});
    return models;
}

json publish_live_state(app_state & state, sparkmoe::event_hub & events, sparkmoe::downloads & downloads, std::map<std::string, engine_sample> & samples) {
    int port;
    {
        // A window that opens draws with these, so they do not wait for the answer of the engine.
        std::lock_guard<std::mutex> lock(state.mutex);
        port = state.applied_router.port;
        events.publish("library", library_response_locked(state));
        events.publish("application", application_json_locked(state));
        events.publish("ui", ui_preferences_json_locked(state));
    }
    const json models = publish_models(state, events);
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

// Lines that the "message content in the log" setting adds. They never leave the computer in a diagnostics bundle.
constexpr const char * content_log_marker = "Spark Edge: Content of ";

std::string without_content_lines(const std::string & text) {
    std::string result;
    std::istringstream input(text);
    std::string line;
    while (std::getline(input, line)) {
        if (line.find(content_log_marker) == std::string::npos) result += line + '\n';
    }
    return result;
}

// Text for one log line: line breaks become spaces, and long text ends with a mark.
std::string single_line(const std::string & text, size_t limit) {
    std::string result = text.substr(0, limit);
    for (auto & c : result) if (c == '\r' || c == '\n') c = ' ';
    if (text.size() > limit) result += " [cut]";
    return result;
}

// The writing speed of each model, as an average that follows the newest requests (EWMA). It is kept with the library
// entry in the settings, so it stays when the request list is cleaned. Short answers are left out: their speed is noise.
constexpr double speed_min_tokens = 32;
constexpr double speed_weight = 0.2;

void record_model_speed(app_state & state, const json & row) {
    if (row.value("state", "") != "done" || !row.contains("tokens_per_second") || !row["tokens_per_second"].is_number()) return;
    const double tokens = row.value("output_tokens", 0.0), speed = row["tokens_per_second"].get<double>();
    const auto id = row.value("model", "");
    if (tokens < speed_min_tokens || speed <= 0 || speed > 100000 || id.empty()) return;
    std::lock_guard<std::mutex> lock(state.mutex);
    auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry.value("id", "") == id; });
    if (model == state.library.end()) return;
    const auto previous = *model;
    const auto old = model->value("speed", json::object());
    const double samples = old.is_object() ? old.value("samples", 0.0) : 0.0;
    const double average = old.is_object() ? old.value("tokens_per_second", 0.0) : 0.0;
    // The first requests count as a plain average, so the number settles fast; later ones move it by a fifth.
    const double weight = std::max(speed_weight, 1.0 / (samples + 1));
    const double next = samples > 0 && average > 0 ? average + weight * (speed - average) : speed;
    (*model)["speed"] = {{"tokens_per_second", std::round(next * 10) / 10}, {"samples", static_cast<uint64_t>(samples) + 1}, {"updated_ms", now_ms()}};
    // What a model that streams its experts really holds, for the time that it is not loaded.
    if (const auto memory = state.streaming_memory.find(id); memory != state.streaming_memory.end()) {
        if (memory->second.is_null()) model->erase("memory");
        else (*model)["memory"] = memory->second;
    }
    try { save_config_locked(state); }
    catch (const std::exception &) { *model = previous; }
}

// Keeps the row of a request in the request list up to date, and writes one line about it to the session log.
class request_follower : public sparkmoe::proxy_observer {
public:
    request_follower(app_state & state, std::unique_ptr<sparkmoe::request_log::tracker> row, std::string model, bool content = false) :
        state_(state), row_(std::move(row)), model_(std::move(model)), content_(content) {}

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

    void head(int status, bool events) override {
        status_ = status;
        row_->head(status, events);
    }
    void data(const char * bytes, size_t size) override {
        row_->data(bytes, size);
        if (content_ && answer_.size() < content_limit) answer_.append(bytes, std::min(size, content_limit - answer_.size()));
    }
    void refused(const sparkmoe::spark_error & error) override { row_->refused(error.code); }
    void finish(bool completed, bool cancelled) override {
        if (port_) if (const auto bytes = drive_bytes_read(port_, model_)) row_->drive_end(*bytes);
        row_->finish(completed, cancelled);
        const json result = row_->result();
        record_model_speed(state_, result);
        if (result.value("state", "") == "done") {
            std::lock_guard<std::mutex> lock(state_.mutex);
            state_.known_good->answered(model_);
        }
        log_request(result);
        if (content_) session_line(state_, "Content of the answer of " + model_ + ": " + single_line(answer_, content_limit));
        state_.requests_changed();
    }

private:
    // The times and the counts of the request, never its text.
    void log_request(const json & row) {
        const auto state = row.value("state", std::string());
        const json source = row.value("source", json::object());
        const auto name = source.value("name", std::string());
        const auto error = row.value("error", std::string());
        log_event(state_, state == "error" ? log_level::warn : log_level::info, "gateway", state == "error" ? "request.failed" : state == "stopped" ? "request.stopped" : "request.completed", row_->summary(), {
            {"rid", row.value("request_id", std::string())}, {"model", row.value("model", std::string())}, {"api", row.value("protocol", std::string())}, {"stream", row.value("stream", false)},
            {"status", status_}, {"ms_total", row["duration_ms"]}, {"ms_queue", row["queue_ms"]}, {"ms_load", row["load_ms"]}, {"ms_prompt", row["prompt_ms"]}, {"ms_generation", row["generation_ms"]},
            {"prompt_tokens", row["input_tokens"]}, {"cached_tokens", row["cached_tokens"]}, {"gen_tokens", row["output_tokens"]},
            {"client", name.empty() ? source.value("kind", std::string()) : name}, {"error", error.empty() ? json(nullptr) : json(error)}});
    }

    app_state & state_;
    int status_ = 0;
    const std::unique_ptr<sparkmoe::request_log::tracker> row_;
    const std::string model_;
    // The setting "message content in the log" was on when the request came. The diagnostics bundle leaves these lines out.
    const bool content_;
    static constexpr size_t content_limit = 8000;
    std::string answer_;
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

// Why a load failed, from the lines that its model process wrote to the session log. The router writes them as "[port] time level text".
json load_failure_reason(const std::filesystem::path & log_path, const std::string & port, int exit_code) {
    json result = {{"code", "other"}, {"detail", ""}, {"text", ""}, {"lines", json::array()}, {"exit_code", exit_code}, {"at_ms", now_ms()}};
    if (port.empty()) return result;
    const std::string prefix = "[" + port + "] ";
    std::vector<std::string> lines;
    std::istringstream input(file_tail(log_path, 2 * 1024 * 1024));
    std::string line;
    while (std::getline(input, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.rfind(prefix, 0) == 0) lines.push_back(line.substr(prefix.size()));
    }
    // A port can serve an earlier process too. The lines of this load start after its last "loading model" line.
    for (size_t i = lines.size(); i-- > 0;) {
        if (lines[i].find("load_model: loading model") != std::string::npos || lines[i].find("srv    load_model: loading") != std::string::npos) {
            lines.erase(lines.begin(), lines.begin() + static_cast<std::ptrdiff_t>(i));
            break;
        }
    }
    if (lines.size() > 40) lines.erase(lines.begin(), lines.end() - 40);
    result["lines"] = lines;
    result.update(sparkmoe::load_failure(lines));
    return result;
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
    state.log->flush();
    auto events = state.log->files();
    if (events.size() > 3) events.resize(3);
    for (const auto & path : events) files.emplace_back("logs/" + utf8_path(path.filename()), clean(file_tail(path, 2 * 1024 * 1024)));
    for (const auto & path : logs) files.emplace_back("logs/" + utf8_path(path.filename()), clean(without_content_lines(file_tail(path, 2 * 1024 * 1024))));
    return sparkmoe::zip_store(files);
}

// The folder whose drive holds the models: the folder of the largest model in the library, or the first model folder.
std::filesystem::path models_drive_folder_locked(const app_state & state) {
    uint64_t largest = 0;
    std::filesystem::path folder;
    for (const auto & model : state.library) {
        if (!model.contains("path") || !model["path"].is_string() || !model.value("available", true)) continue;
        const uint64_t size = model.value("size_bytes", uint64_t(0));
        if (folder.empty() || size > largest) {
            largest = size;
            folder = native_path(model["path"].get<std::string>()).parent_path();
        }
    }
    if (!folder.empty()) return folder;
    const auto folders = model_folders(state.router);
    return folders.empty() ? state.data_directory / "models" : native_path(folders.front());
}

// The model file to read for the drive test: the largest one on this drive, at least 256 MB.
std::filesystem::path test_model_file_locked(const app_state & state, const std::string & root) {
    uint64_t largest = 0;
    std::filesystem::path chosen;
    const auto prefix = lowercase(root);
    for (const auto & model : state.library) {
        if (!model.contains("path") || !model["path"].is_string() || !model_files_present(model)) continue;
        const auto path = native_path(model["path"].get<std::string>());
        std::error_code error;
        const uint64_t size = std::filesystem::file_size(path, error);
        if (error || size < 256ull * 1024 * 1024 || size <= largest) continue;
        if (!prefix.empty() && lowercase(utf8_path(path)).rfind(prefix, 0) != 0) continue;
        largest = size;
        chosen = path;
    }
    return chosen;
}

// The backend of an engine package id such as "vulkan-<commit>". The built-in engine is "cpu".
std::string engine_backend(const std::string & id) {
    return id.empty() ? "cpu" : id.substr(0, id.find('-'));
}

// True when this computer has a graphics card that the engine can use. CPU engines always fit.
bool engine_fits(const std::string & backend, const json & gpus) {
    if (backend == "cpu") return true;
    for (const auto & gpu : gpus) {
        const auto vendor = gpu.value("vendor", std::string());
        if (backend == "vulkan") return true;
        if (backend == "cuda" && vendor == "nvidia") return true;
        if (backend == "hip" && vendor == "amd" && !gpu.value("integrated", true)) return true;
        if (backend == "sycl" && vendor == "intel") return true;
    }
    return false;
}

// The engine that the automatic choice runs: the newest installed package that fits this computer, or the built-in engine.
std::string automatic_engine(const json & installed, const json & gpus) {
    for (const auto & engine : installed) {
        if (engine_fits(engine.value("backend", std::string()), gpus)) return engine.value("id", std::string());
    }
    return "";
}

// The CPU variant of the built-in engine, from the release manifest next to the program. Empty in a build from source.
std::string bundled_variant() {
    try {
        std::ifstream input(executable_directory() / "release-manifest.json", std::ios::binary);
        if (!input) return "";
        return json::parse(input).value("variant", std::string());
    } catch (const std::exception &) {
        return "";
    }
}

json hardware_json(app_state & state) {
    std::filesystem::path folder;
    std::string engine;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        folder = models_drive_folder_locked(state);
        engine = state.engine_id;
    }
    json result = sparkmoe::detect_hardware(folder);
    result["drive"]["folder"] = utf8_path(folder);
    std::lock_guard<std::mutex> lock(state.mutex);
    const auto root = result["drive"].value("root", std::string());
    result["drive"]["speed"] = !root.empty() && state.drive_speeds.contains(root) ? state.drive_speeds[root] : json(nullptr);
    result["engine_backend"] = engine_backend(engine);
    result["gpu_in_use"] = engine_backend(engine) != "cpu";
    return result;
}

// A second drive test while one runs.
struct measure_busy : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// Reads the model drive for two seconds, past the file cache, and keeps the speed. A drive without a large model gets a test file that is deleted after.
json measure_drive(app_state & state) {
    std::unique_lock<std::mutex> busy(state.measure_mutex, std::try_to_lock);
    if (!busy.owns_lock()) throw measure_busy("A drive test is already running.");
    std::filesystem::path folder;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        folder = models_drive_folder_locked(state);
    }
    const json drive = sparkmoe::detect_drive(folder);
    const auto root = drive.value("root", std::string());
    std::filesystem::path file;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        file = test_model_file_locked(state, root);
    }
    std::string source = "model";
    std::filesystem::path temporary;
    if (file.empty()) {
        constexpr uint64_t test_bytes = 256ull * 1024 * 1024;
        if (drive.value("free_bytes", uint64_t(0)) < test_bytes + 4ull * 1024 * 1024 * 1024) throw std::runtime_error("The model drive is too full for a drive test.");
        std::error_code error;
        std::filesystem::create_directories(folder, error);
        temporary = folder / ".spark-edge-drive-test.tmp";
        try {
            sparkmoe::write_test_file(temporary, test_bytes);
        } catch (...) {
            std::filesystem::remove(temporary, error);
            throw;
        }
        file = temporary;
        source = "test-file";
    }
    sparkmoe::read_speed speed;
    try {
        speed = sparkmoe::measure_read_speed(file, std::chrono::milliseconds(2000), 4ull * 1024 * 1024 * 1024);
    } catch (...) {
        std::error_code error;
        if (!temporary.empty()) std::filesystem::remove(temporary, error);
        throw;
    }
    std::error_code error;
    if (!temporary.empty()) std::filesystem::remove(temporary, error);
    const json result = {{"bytes_per_second", std::llround(speed.bytes_per_second)}, {"measured_ms", now_ms()}, {"source", source},
        {"bytes", speed.bytes}, {"elapsed_ms", speed.elapsed_ms}};
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.drive_speeds[root.empty() ? utf8_path(folder) : root] = result;
        save_config_locked(state);
    }
    append_log(state, "Drive test: " + std::to_string(std::llround(speed.bytes_per_second / 1e6)) + " MB/s on " + root + " (" + source + ")");
    return hardware_json(state);
}

// A version such as 0.6.0-alpha, from a tag such as v0.6.0-alpha. A version without a suffix is newer than the same version with one.
std::optional<std::tuple<int, int, int, bool, std::string>> parse_version(const std::string & text) {
    static const std::regex pattern(R"((\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?)");
    std::smatch match;
    if (!std::regex_search(text, match, pattern)) return std::nullopt;
    return std::make_tuple(std::stoi(match[1]), std::stoi(match[2]), std::stoi(match[3]), !match[4].matched, match[4].str());
}

// Asks GitHub for the releases of Spark Edge, and keeps whether one is newer than this version. Sends nothing about the user.
json check_for_update(app_state & state) {
    const auto current = parse_version(SPARKMOE_VERSION);
    json update = {{"checked_ms", now_ms()}, {"current", SPARKMOE_VERSION}, {"latest", ""}, {"available", false}, {"url", ""}, {"error", ""}};
    try {
        // A pre-release user also hears about newer pre-releases.
        const bool prerelease = current && !std::get<3>(*current);
        std::optional<std::tuple<int, int, int, bool, std::string>> best;
        for (const auto & release : sparkmoe::app_releases(prerelease)) {
            const auto version = parse_version(release.value("tag", std::string()));
            if (!version || (best && *version <= *best)) continue;
            best = version;
            update["latest"] = release.value("tag", std::string());
            update["url"] = release.value("url", std::string());
        }
        update["available"] = best && current && *best > *current;
    } catch (const std::exception & error) {
        update["error"] = error.what();
    }
    std::lock_guard<std::mutex> lock(state.mutex);
    state.maintenance["update"] = update;
    save_config_locked(state);
    return update;
}

// The names in a list of texts, with commas.
std::string joined(const json & names) {
    std::string result;
    for (const auto & name : names) result += (result.empty() ? "" : ", ") + name.get<std::string>();
    return result;
}

void apply_log_settings_locked(app_state & state) {
    state.log->set_level(sparkmoe::log_level_from(state.application.value("log_level", std::string("info"))).value_or(log_level::info));
    state.log->set_limits(uint64_t(1024 * 1024) * std::max(1, state.application.value("log_total_mib", 200)), state.application.value("log_retention_days", 7));
}

// Deletes logs older than the chosen number of days. The running session stays.
void remove_old_logs(app_state & state) {
    int days;
    std::string current;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        days = state.application.value("log_retention_days", 7);
        current = state.log_session;
        apply_log_settings_locked(state);
        // the day of the content is over
        if (state.application.value("log_content", false) && !content_logged_locked(state)) {
            state.application["log_content"] = false;
            state.application.erase("log_content_until_ms");
            ++state.revision;
            save_config_locked(state);
            log_event(state, log_level::info, "settings", "settings.content_log_ended", "The text of requests is not written to the log any more: a day has passed");
        }
    }
    const auto limit = std::filesystem::file_time_type::clock::now() - std::chrono::hours(24 * std::max(1, days));
    std::error_code error;
    for (std::filesystem::directory_iterator it(state.logs_directory, error), end; !error && it != end; it.increment(error)) {
        const auto name = utf8_path(it->path().filename());
        if (name == current || name.rfind("session-", 0) != 0 || lowercase(utf8_path(it->path().extension())) != ".log") continue;
        std::error_code time_error;
        const auto written = std::filesystem::last_write_time(it->path(), time_error);
        if (!time_error && written < limit) std::filesystem::remove(it->path(), time_error);
    }
}

// The folder of the copy of the conversations from before wave UI-11.
std::filesystem::path first_copy_folder(const app_state & state) {
    return state.data_directory / "before-ui-11";
}

// Once, before the first version with projects and compaction changes a conversation: a copy of all of them with their files.
// Nothing deletes it by itself. Returns whether the copy is there, or nothing needed one.
bool keep_first_copy(app_state & state, const sparkmoe::conversation_store & conversations) {
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        if (state.maintenance["first_copy"].value("done", false)) return true;
    }
    json result = {{"done", false}, {"folder", ""}, {"error", ""}};
    try {
        const auto folder = first_copy_folder(state);
        if (conversations.copy_to(folder)) result["folder"] = utf8_path(folder);
        result["done"] = true;
    } catch (const std::exception & error) {
        result["error"] = error.what();
    }
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        // It is tried again every few minutes, and the same failure is written down once.
        if (state.maintenance["first_copy"] == result) return false;
        state.maintenance["first_copy"] = result;
        // Without it the next start asks again, and finds the copy.
        try { save_config_locked(state); } catch (const std::exception & error) { append_log(state, std::string("The state of the first copy was not saved: ") + error.what()); }
    }
    if (!result["done"]) log_event(state, log_level::error, "conversations", "copy.failed", "The copy of the conversations failed: " + result["error"].get<std::string>());
    else if (!result["folder"].get<std::string>().empty()) append_log(state, "The conversations were copied to " + result["folder"].get<std::string>());
    return result["done"];
}

// Deletes conversations that are in the recycle bin longer than the settings say. Without the first copy nothing is deleted.
void clean_recycle_bin(app_state & state, sparkmoe::conversation_store & conversations) {
    int64_t days;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        // The settings are of a newer version and were not read, so nobody knows how long the user keeps them.
        if (state.configuration_read_only) return;
        days = state.application.value("trash_days", int64_t(30));
    }
    if (!keep_first_copy(state, conversations)) return;
    if (const size_t count = conversations.clean_trash(days)) {
        append_log(state, std::to_string(count) + " conversation(s) in the recycle bin for more than " + std::to_string(days) + " days were deleted.");
    }
}

// Writes a backup of the conversations, the prompts, the projects and the sampling profiles to the chosen folder and keeps the newest seven.
void run_backup(app_state & state, const sparkmoe::conversation_store & conversations, const sparkmoe::prompt_store & prompts, const sparkmoe::project_store & projects,
        const sparkmoe::sampling_profile_store & sampling) {
    std::filesystem::path folder;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        folder = native_path(state.application.value("backup_directory", std::string()));
        state.maintenance["backup"]["running"] = true;
    }
    json result = {{"last_ms", now_ms()}, {"file", ""}, {"error", ""}, {"running", false}};
    try {
        std::error_code error;
        if (folder.empty() || !std::filesystem::is_directory(folder, error)) throw std::runtime_error("The backup folder does not exist.");
        const auto name = "spark-edge-backup-" + timestamp_string(true) + ".jsonl";
        const auto partial = folder / (name + ".partial");
        try {
            std::vector<json> more;
            const json library = prompts.list();
            for (const auto & prompt : library["prompts"]) more.push_back({{"type", "prompt"}, {"prompt", prompt}});
            for (auto & project : projects.all()) more.push_back({{"type", "project"}, {"project", std::move(project)}});
            const json saved = sampling.list();
            for (const auto & profile : saved["profiles"]) more.push_back({{"type", "sampling-profile"}, {"profile", profile}});
            for (const auto & [key, record] : saved["models"].items()) more.push_back({{"type", "model-sampling"}, {"key", key}, {"profile", record}});
            conversations.backup(partial, more);
            std::filesystem::rename(partial, folder / name);
        } catch (...) {
            std::filesystem::remove(partial, error);
            throw;
        }
        result["file"] = utf8_path(folder / name);
        std::vector<std::filesystem::path> backups;
        for (std::filesystem::directory_iterator it(folder, error), end; !error && it != end; it.increment(error)) {
            const auto file = utf8_path(it->path().filename());
            if (file.rfind("spark-edge-backup-", 0) == 0 && lowercase(utf8_path(it->path().extension())) == ".jsonl") backups.push_back(it->path());
        }
        // The names hold the time, so the newest sort last.
        std::sort(backups.begin(), backups.end());
        for (size_t i = 0; i + 7 < backups.size(); ++i) std::filesystem::remove(backups[i], error);
        log_event(state, log_level::info, "conversations", "backup.done", "Conversations backed up to " + result["file"].get<std::string>());
    } catch (const std::exception & error) {
        result["error"] = error.what();
        log_event(state, log_level::error, "conversations", "backup.failed", std::string("Conversation backup failed: ") + error.what());
    }
    std::lock_guard<std::mutex> lock(state.mutex);
    // A failed backup keeps the file of the last good one, so the window can still show it.
    if (!result["error"].get<std::string>().empty()) result["file"] = state.maintenance["backup"].value("file", std::string());
    state.maintenance["backup"] = result;
    save_config_locked(state);
}

// The program that turns speech into text, next to this one. SPARKMOE_VOICE_HELPER is a command in its place, for tests.
std::vector<std::string> voice_helper() {
    if (const char * custom = std::getenv("SPARKMOE_VOICE_HELPER"); custom && *custom) return sparkmoe::split_command(custom);
#if defined(_WIN32)
    const auto program = executable_directory() / "spark-edge-voice.exe";
#else
    const auto program = executable_directory() / "spark-edge-voice";
#endif
    std::error_code error;
    if (std::filesystem::is_regular_file(program, error)) return {program.u8string()};
    return {};
}

// SPARKMOE_VOICE_IDLE_SECONDS replaces the 5 minutes until the speech model leaves the memory, for tests.
int voice_idle_seconds() {
    const char * seconds = std::getenv("SPARKMOE_VOICE_IDLE_SECONDS");
    const int value = seconds ? std::atoi(seconds) : 0;
    return value > 0 ? value : 300;
}

// The folder of Downloads of the user, where the settings export goes. SPARKMOE_DOWNLOADS_DIR replaces it, for tests.
std::filesystem::path downloads_folder() {
    if (const char * custom = std::getenv("SPARKMOE_DOWNLOADS_DIR"); custom && *custom) return native_path(custom);
#if defined(_WIN32)
    PWSTR path = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, 0, nullptr, &path)) && path) {
        std::filesystem::path result(path);
        CoTaskMemFree(path);
        return result;
    }
    if (path) CoTaskMemFree(path);
#endif
    return home_directory() / "Downloads";
}

// The working folder of the tools when the user chose none: "Spark Edge" in Documents, which Windows can keep in OneDrive.
// SPARKMOE_DEFAULT_WORK_DIR replaces it, for tests.
std::filesystem::path default_work_folder() {
    if (const char * custom = std::getenv("SPARKMOE_DEFAULT_WORK_DIR"); custom && *custom) return native_path(custom);
#if defined(_WIN32)
    PWSTR path = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Documents, 0, nullptr, &path)) && path) {
        std::filesystem::path result(path);
        CoTaskMemFree(path);
        return result / L"Spark Edge";
    }
    if (path) CoTaskMemFree(path);
#endif
    return home_directory() / "Documents" / "Spark Edge";
}

// The name of an exported file, from the name of a conversation: without the characters and the names that Windows keeps for itself.
std::string file_stem(const std::string & name) {
    std::string result;
    for (const char value : name) {
        const auto byte = static_cast<unsigned char>(value);
        result += byte < 32 || byte == 127 || std::strchr("<>:\"/\\|?*", value) ? ' ' : value;
    }
    if (result.size() > 120) {
        size_t end = 120;
        while (end > 0 && (static_cast<unsigned char>(result[end]) & 0xC0) == 0x80) --end;
        result.resize(end);
    }
    const auto first = result.find_first_not_of(" .");
    result = first == std::string::npos ? std::string() : result.substr(first, result.find_last_not_of(" .") - first + 1);
    static const std::regex reserved("(con|prn|aux|nul|com[0-9]|lpt[0-9])(\\..*)?", std::regex::icase);
    if (std::regex_match(result, reserved)) result = "_" + result;
    return result.empty() ? "Spark Edge" : result;
}

// A free name in a folder: name.json, then "name (2).json" and so on.
std::filesystem::path free_file_name(const std::filesystem::path & folder, const std::string & stem, const std::string & extension) {
    std::error_code error;
    auto path = folder / native_path(stem + extension);
    for (int number = 2; std::filesystem::exists(path, error) && number < 1000; ++number) path = folder / native_path(stem + " (" + std::to_string(number) + ")" + extension);
    return path;
}

// UI preferences that belong to this computer and not to the settings of the user.
bool local_ui_preference(const std::string & key) {
    return key == "chatImport" || key == "onboarding";
}

// launched: what Windows asked when it started the program. app_id: the name of the program on the taskbar.
int run_manager(json launched = {{"action", "show"}}, [[maybe_unused]] const std::wstring & app_id = {}) {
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
    {
        const auto file = state.data_directory / "model-images" / "index.json";
        std::error_code error;
        const auto size = std::filesystem::file_size(file, error);
        if (!error && size <= 4 * 1024 * 1024) {
            std::ifstream input(file, std::ios::binary);
            auto images = json::parse(input, nullptr, false);
            if (images.is_object()) state.model_images = std::move(images);
        }
    }
    state.preset_path = state.data_directory / "model-profiles.ini";
    state.logs_directory = state.data_directory / "logs";
    std::filesystem::create_directories(state.logs_directory);
    state.log = std::make_unique<sparkmoe::event_log>(state.logs_directory);
    log_event(state, log_level::info, "manager", "manager.started", std::string("Spark Edge ") + SPARKMOE_VERSION + " started", {{"version", SPARKMOE_VERSION}});
    state.measurements = std::make_unique<sparkmoe::memory_measurements>(state.data_directory / "memory-measurements.json");
    state.load_times = std::make_unique<sparkmoe::load_progress>(state.data_directory / "load-times.json");
    state.requests = std::make_unique<sparkmoe::request_log>(state.data_directory / "requests.jsonl");
    state.notices = std::make_unique<sparkmoe::desktop_notices>(now_ms());
    {
        const char * hold = std::getenv("SPARKMOE_KNOWN_GOOD_SECONDS");
        state.known_good = std::make_unique<sparkmoe::known_good>(int64_t(1000) * (hold && *hold ? std::max(1, std::atoi(hold)) : 60));
        std::ifstream input(state.data_directory / "known-good.json", std::ios::binary);
        if (input) state.known_good->load(json::parse(input, nullptr, false));
    }
    load_model_times(state);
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
        log_event(state, log_level::error, "settings", "settings.recovered", state.configuration_warning);
    }
    // the switch was on before it had an end
    if (state.application.value("log_content", false) && !state.application.contains("log_content_until_ms")) state.application["log_content_until_ms"] = now_ms() + content_log_ms;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        apply_log_settings_locked(state);
    }
    if (!environment_manager_port()) listening_port() = state.router.manager_port;
    // The window shows at once. The scan of the models and the start of the engine, which can take many seconds, go on behind it.
    httplib::Server server;
    server.set_socket_options(use_own_port);
    std::atomic<bool> serving{false};
    std::atomic<bool> exit_early{false};
    std::mutex tray_notice_mutex;
    std::function<void()> tray_notice;
    bool tray_notice_due = false;
    sparkmoe::desktop_window desktop;
    const bool shows_window = std::getenv("SPARKMOE_NO_BROWSER") == nullptr && std::getenv("SPARKMOE_BROWSER_ONLY") == nullptr;
    if (shows_window) {
        sparkmoe::desktop_window::options options;
        options.user_data_directory = state.data_directory / "WebView2";
        const std::string theme = state.ui.value("theme", std::string("system"));
        options.theme = theme == "dark" ? 1 : theme == "light" ? 0 : -1;
        const json appearance = state.ui.value("appearance", json::object());
        options.reduced_motion = appearance.is_object() && appearance.contains("reduceMotion") && appearance["reduceMotion"] == true;
        options.keep_in_background = [&]() { return state.background_mode.load(); };
        // The first time X keeps Spark Edge running, a notice says where it went.
        options.hidden_to_tray = [&]() {
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (state.application.value("tray_notice_shown", false)) return;
                state.application["tray_notice_shown"] = true;
                try { save_config_locked(state); } catch (const std::exception &) {}
            }
            std::lock_guard<std::mutex> lock(tray_notice_mutex);
            // The icon next to the clock comes later in the start, and tells it then.
            if (tray_notice) tray_notice();
            else tray_notice_due = true;
        };
        options.use_hebrew = [&]() { return state.hebrew.load(); };
        options.has_active_requests = [&]() { return state.active_requests.load() > 0; };
        // The server cannot stop before it runs, so an exit that comes first waits for it.
        options.request_shutdown = [&]() {
            exit_early = true;
            if (serving) stop_http_server(state, server);
        };
        options.log = [&](const std::string & message) { append_log(state, message); };
        options.browser_fallback = [&]() { open_browser(manager_port(), "/"); };
        desktop.prepare(std::move(options));
    }
    auto initial_directory = model_folders(state.router);
    auto initial_files = model_folders_snapshot(initial_directory);
    try {
        merge_library_locked(state, scan_model_folders(initial_directory));
    } catch (const std::exception & error) {
        log_event(state, log_level::warn, "model", "library.scan_failed", std::string("Model folder scan failed: ") + error.what());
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
        log_event(state, log_level::error, "engine", "engine.start_failed", std::string("Router start failed: ") + error.what());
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
    std::atomic<bool> desktop_ready{false};
    // A request that comes while the window starts waits here for it.
    std::mutex start_mutex;
    std::string start_route;
    bool window_starting = std::getenv("SPARKMOE_NO_BROWSER") == nullptr;
    // The small window for a quick question. It starts when the user asks for it the first time.
    sparkmoe::desktop_window quick_window;
    std::mutex quick_mutex;
    std::thread quick_thread;
    bool quick_starting = false;
    bool quick_ended = false;
    // It starts again when the user asks for it. last: the program ends.
    auto close_quick = [&](bool last) {
        std::unique_lock<std::mutex> lock(quick_mutex);
        if (last) quick_ended = true;
        if (quick_starting && !last) return;
        std::thread starting = std::move(quick_thread);
        lock.unlock();
        if (starting.joinable()) starting.join();
        lock.lock();
        quick_window.stop();
    };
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
            json_response(response, browse_models_directory("", true, state.native_window ? state.native_window() : nullptr, template_file, false, false, state.hebrew));
        }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
#if defined(_WIN32)
    const sparkmoe::engine_packages engines(state.data_directory / "engines");
    const auto engine_catalog_file = state.data_directory / "engines" / "catalog.json";
    // The list of engines on GitHub is kept, so the window can show it without asking GitHub each time.
    auto saved_engine_catalog = [&]() {
        std::ifstream input(engine_catalog_file, std::ios::binary);
        json catalog = input ? json::parse(input, nullptr, false) : json::object();
        return catalog.is_object() && catalog.contains("available") && catalog["available"].is_array() ? catalog : json::object();
    };
    auto engines_json = [&](bool check) {
        const json gpus = sparkmoe::detect_gpus();
        json installed = engines.installed();
        for (auto & engine : installed) engine["fits"] = engine_fits(engine.value("backend", std::string()), gpus);
        json result = {{"installed", installed}, {"application_version", SPARKMOE_VERSION}, {"bundled_commit", SPARK_EDGE_UPSTREAM},
            {"bundled", {{"backend", "cpu"}, {"commit", SPARK_EDGE_UPSTREAM}, {"variant", bundled_variant()}}}};
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            result["active"] = state.engine_id;
            const auto choice = state.application.value("engine_choice", std::string());
            result["choice"] = choice == "auto" || choice == "manual" ? choice : state.engine_id.empty() ? "auto" : "manual";
        }
        result["automatic"] = automatic_engine(installed, gpus);
        json catalog = saved_engine_catalog();
        if (check) {
            catalog = {{"checked_ms", now_ms()}, {"available", engines.catalog()}};
            std::error_code error;
            std::filesystem::create_directories(engine_catalog_file.parent_path(), error);
            sparkmoe::atomic_write(engine_catalog_file, catalog.dump(2) + '\n', false);
        }
        if (catalog.contains("available")) {
            for (auto & engine : catalog["available"]) engine["fits"] = engine_fits(engine.value("backend", std::string()), gpus);
            result["available"] = catalog["available"];
            result["checked_ms"] = catalog.value("checked_ms", int64_t(0));
        }
        return result;
    };
    server.Get("/api/engines", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            json_response(response, engines_json(request.get_param_value("check") == "1"));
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
        if (state.active_requests > 0) { json_response(response, {{"error", "Wait for active requests to finish before switching engines."}, {"code", "requests-active"}}, 409); return; }
        try {
            auto id = json::parse(request.body).at("id").get<std::string>();
            // "auto" runs the newest installed engine that fits this computer, and keeps choosing it after the next download.
            const std::string choice = id == "auto" ? "auto" : "manual";
            if (choice == "auto") id = automatic_engine(engines.installed(), sparkmoe::detect_gpus());
            if (!id.empty()) engines.executable(id);
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (id == state.engine_id && process_running_locked(state)) {
                    state.application["engine_choice"] = choice;
                    save_config_locked(state);
                    json_response(response, {{"active", id}, {"choice", choice}});
                    return;
                }
            }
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
                forgive_crashes_locked(state);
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
                state.application["engine_choice"] = choice;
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
                        log_event(state, log_level::error, "engine", "engine.recovery_failed", std::string("Engine recovery failed: ") + error.what());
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
                json_response(response, {{"error", original.what()}, {"code", "engine-rolled-back"}, {"active", *recovery}, {"rolled_back", true}}, 409);
                return;
            }
            json_response(response, {{"active", id}, {"choice", choice}});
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
    state.parts = std::make_unique<sparkmoe::model_parts>(state.data_directory / "model-parts.json",
        [&](const std::string & url, uint64_t limit) { return downloads.read(url, limit); });
    // The searches read through downloads, so they end first.
    struct parts_end { sparkmoe::model_parts & parts; ~parts_end() { parts.stop(); } } parts_end{*state.parts};
    // The models that Hugging Face can have something for. The answers come in the library, one by one.
    const auto models_to_search = [&]() {
        json models = json::array();
        std::lock_guard<std::mutex> lock(state.mutex);
        for (const auto & model : state.library) {
            if (!model_files_present(model)) continue;
            models.push_back(model);
            models.back()["shared_folder"] = !alone_in_folder(state.library, model);
        }
        return models;
    };
    // The search runs by itself (model_watcher). The list of models asks too when it opens, so a search that failed runs again at
    // once. With a model: forgets what is known about it and searches again.
    server.Post("/api/library/parts", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto id = request.body.empty() ? std::string() : json::parse(request.body).value("model", std::string());
            size_t searching = 0;
            if (downloads.connected()) {
                const auto models = models_to_search();
                if (id.empty()) searching = state.parts->search(models, true);
                else for (const auto & model : models) if (model["id"] == id) searching = state.parts->search_again(model);
            } else if (!id.empty()) throw std::runtime_error("The connection to Hugging Face is off in the settings.");
            json_response(response, {{"searching", searching}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // Adds a model file, or every model of a folder.
    auto add_models = [&](const std::filesystem::path & path) {
        std::lock_guard<std::mutex> operation(state.operation_mutex);
        const auto discovered = sparkmoe::discover_models(path);
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            merge_library_locked(state, discovered, true);
            write_preset_locked(state);
            state.catalog_reload_pending = true;
        }
        publish_model_directory(state);
        return discovered;
    };
    auto download_action = [&](const std::string & action, const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            auto input = request.body.empty() ? json::object() : json::parse(request.body);
            for (const auto & param : request.params) input[param.first] = param.second;
            json_response(response, downloads.dispatch(action, input));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/downloads", [&](const auto & request, auto & response) { download_action("list", request, response); });
    server.Post("/api/downloads", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const json result = downloads.dispatch("add", json::parse(request.body));
            // The file is here from an earlier download. A model that the user took off the list goes back to it.
            const auto here = result.value("here", std::string());
            if (!here.empty()) {
                bool listed;
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    listed = std::any_of(state.library.begin(), state.library.end(), [&](const json & model) { return path_key(model["path"].get<std::string>()) == path_key(here); });
                }
                if (!listed) add_models(native_path(here));
            }
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    for (const std::string action : {"search", "catalog"}) server.Get("/api/downloads/" + action, [&, action](const auto & request, auto & response) { download_action(action, request, response); });
    for (const std::string action : {"pause", "resume", "remove"}) server.Post("/api/downloads/" + action, [&, action](const auto & request, auto & response) { download_action(action, request, response); });
    // The file that lets a model see or hear, for a model that is here without it.
    server.Post("/api/downloads/part", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto id = json::parse(request.body).at("model").get<std::string>();
            json model;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto library = library_response_locked(state);
                const auto wanted = canonical_model(state, id);
                for (const auto & row : library["models"]) if (row["id"] == wanted) model = row;
            }
            if (!model.contains("part")) throw std::runtime_error("Spark Edge has no part to add to this model.");
            auto part = state.parts->known(model);
            bool gone = false;
            // Without a network the download itself waits and tries again.
            try { downloads.read(part["url"].get<std::string>(), 4); }
            catch (const sparkmoe::not_there &) { gone = true; }
            catch (const std::exception &) {}
            if (gone) {
                // The file left Hugging Face since the search, so another one is searched for this model only.
                state.parts->search_again(model);
                for (int attempt = 0; attempt < 300 && state.parts->searching(model); ++attempt) std::this_thread::sleep_for(std::chrono::milliseconds(100));
                part = state.parts->known(model);
                if (!part.is_object() || state.parts->searching(model)) throw std::runtime_error("The file is no longer on Hugging Face, and no other one fits this model.");
            }
            downloads.add_part(part, native_path(model["path"].get<std::string>()));
            json_response(response, downloads.dispatch("list", json::object()));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/downloads/settings", [&](const auto & request, auto & response) { download_action("settings", request, response); });
    server.Post("/api/downloads/settings", [&](const auto & request, auto & response) { download_action("set-settings", request, response); });
    // The account token goes in, but never comes back out.
    server.Post("/api/downloads/account", [&](const auto & request, auto & response) { download_action("connect", request, response); });
    server.Delete("/api/downloads/account", [&](const auto & request, auto & response) { download_action("disconnect", request, response); });
    // Conversations of the new UI (decision H3): kept by the manager so every window sees the same ones.
    sparkmoe::conversation_store conversations(state.data_directory);
    sparkmoe::project_store projects(state.data_directory);
    clean_recycle_bin(state, conversations);
    auto conversation_action = [&](httplib::Response & response, const std::function<json()> & action, bool changes) {
        try {
            const auto result = action();
            if (changes) events.publish("conversations", {{"revision", conversations.revision()}});
            json_response(response, result);
        } catch (const sparkmoe::conversation_error & error) {
            json_response(response, {{"error", error.what()}}, error.status);
        } catch (const json::exception &) {
            json_response(response, {{"error", "Send the request as JSON."}}, 400);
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
        conversation_action(response, [&]() {
            auto input = json::parse(request.body);
            // A conversation from a file or from a window that is behind may name a project that is not here.
            if (input.is_object() && input.contains("project") && !(input["project"].is_string() && projects.has(input["project"].get<std::string>()))) input.erase("project");
            return conversations.create(input);
        }, true);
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
            // A conversation never moves to a project that another window deleted.
            const auto project = input.is_object() && input.contains("project") && input["project"].is_string() ? input["project"].get<std::string>() : std::string();
            if (!project.empty() && !projects.has(project)) throw sparkmoe::conversation_error(404, "The project was not found.");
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
    server.Post("/api/conversations/empty-trash", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() { return json{{"deleted", conversations.empty_trash()}}; }, true);
    });
    // The prompt library: texts that the user puts in the message box with "/".
    sparkmoe::prompt_store prompts(state.data_directory);
    const auto prompt_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json()> & action) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto result = action();
            events.publish("prompts", {{"revision", prompts.revision()}});
            return result;
        }, false);
    };
    server.Get("/api/prompts", [&](const httplib::Request & request, httplib::Response & response) {
        prompt_action(request, response, [&]() { return prompts.list(); });
    });
    server.Post("/api/prompts", [&](const httplib::Request & request, httplib::Response & response) {
        prompt_action(request, response, [&]() { return prompts.create(json::parse(request.body)); });
    });
    server.Post("/api/prompts/examples", [&](const httplib::Request & request, httplib::Response & response) {
        prompt_action(request, response, [&]() { return prompts.add_examples(json::parse(request.body)); });
    });
    server.Put(R"(/api/prompts/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        prompt_action(request, response, [&]() {
            const auto input = json::parse(request.body);
            return prompts.save(request.matches[1], input, revision_of(input));
        });
    });
    server.Delete(R"(/api/prompts/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        prompt_action(request, response, [&]() {
            prompts.remove(request.matches[1]);
            return json{{"ok", true}};
        });
    });
    // The sampling profiles of the chat. A window gets the records of models by their ids in the library.
    sparkmoe::sampling_profile_store sampling(state.data_directory);
    const auto sampling_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json()> & action) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto result = action();
            events.publish("sampling", {{"revision", sampling.revision()}});
            return result;
        }, false);
    };
    server.Get("/api/sampling-profiles", [&](const httplib::Request & request, httplib::Response & response) {
        sampling_action(request, response, [&]() {
            auto result = sampling.list();
            json models = json::object();
            std::lock_guard<std::mutex> lock(state.mutex);
            for (const auto & model : state.library) {
                const auto record = result["models"].find(sparkmoe::model_key(model));
                if (record != result["models"].end()) models[model["id"].get<std::string>()] = *record;
            }
            result["models"] = std::move(models);
            return result;
        });
    });
    server.Post("/api/sampling-profiles", [&](const httplib::Request & request, httplib::Response & response) {
        sampling_action(request, response, [&]() { return sampling.create(json::parse(request.body)); });
    });
    // {model, profile, revision}: what the user saved for one model. A null profile brings the values of its maker back. A backup
    // names the file of the model ("key"), as the model can have another id here.
    server.Put("/api/sampling-profiles/model", [&](const httplib::Request & request, httplib::Response & response) {
        sampling_action(request, response, [&]() {
            const auto input = json::parse(request.body);
            auto key = input.value("key", std::string());
            if (key.empty()) {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto id = canonical_model(state, input.at("model").get<std::string>());
                for (const auto & model : state.library) if (model["id"] == id) key = sparkmoe::model_key(model);
                if (key.empty()) throw sparkmoe::conversation_error(404, "The model is not in the library.");
            }
            return json{{"profile", sampling.save_model(key, input.at("profile"), input.value("revision", int64_t{0}))}};
        });
    });
    server.Put(R"(/api/sampling-profiles/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        sampling_action(request, response, [&]() {
            const auto input = json::parse(request.body);
            return sampling.save(request.matches[1], input, revision_of(input));
        });
    });
    server.Delete(R"(/api/sampling-profiles/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        sampling_action(request, response, [&]() {
            sampling.remove(request.matches[1]);
            return json{{"ok", true}};
        });
    });
    // The projects: conversations about one subject that share instructions, files and a model.
    const auto project_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json()> & action) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto result = action();
            events.publish("projects", {{"revision", projects.revision()}});
            return result;
        }, false);
    };
    server.Get("/api/projects", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() { return projects.list(); });
    });
    server.Post("/api/projects", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() { return projects.create(json::parse(request.body)); });
    });
    server.Get(R"(/api/projects/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() { return projects.get(request.matches[1]); });
    });
    server.Patch(R"(/api/projects/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() {
            const auto input = json::parse(request.body);
            return projects.update(request.matches[1], input, revision_of(input));
        });
    });
    server.Delete(R"(/api/projects/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() {
            const std::string id = request.matches[1];
            projects.remove(id);
            // The conversations stay, outside of any project.
            const auto left = conversations.leave_project(id);
            if (left) events.publish("conversations", {{"revision", conversations.revision()}});
            return json{{"ok", true}, {"conversations", left}};
        });
    });
    server.Post(R"(/api/projects/([A-Za-z0-9_-]+)/files)", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() { return projects.add_file(request.matches[1], json::parse(request.body)); });
    });
    server.Delete(R"(/api/projects/([A-Za-z0-9_-]+)/files/([A-Za-z0-9_-]+))", [&](const httplib::Request & request, httplib::Response & response) {
        project_action(request, response, [&]() { return projects.remove_file(request.matches[1], request.matches[2]); });
    });
    // A copy of the conversations of the old UI, as the window read them from the browser, before they move here (wave UI-9).
    // The file is the export format of the old UI, so Settings > Privacy > Import reads it back.
    server.Post("/api/legacy-ui/backup", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        conversation_action(response, [&]() {
            const auto input = json::parse(request.body);
            if (!input.is_array()) throw sparkmoe::conversation_error(400, "Send the conversations of the old UI as a JSON list.");
            const auto folder = state.data_directory / "backups";
            std::filesystem::create_directories(folder);
            // A large database comes in parts, one file each.
            const auto part = request.get_param_value("part");
            const bool numbered = !part.empty() && part.size() <= 4 && part.find_first_not_of("0123456789") == std::string::npos;
            const auto name = "legacy-ui-conversations-" + timestamp_string(true) + (numbered ? "-" + part : "") + ".json";
            const auto partial = folder / (name + ".partial");
            {
                std::ofstream out(partial, std::ios::binary | std::ios::trunc);
                out.write(request.body.data(), static_cast<std::streamsize>(request.body.size()));
                if (!out) throw std::runtime_error("Spark Edge could not write the backup.");
            }
            std::filesystem::rename(partial, folder / name);
            return json{{"path", utf8_path(folder / name)}, {"folder", utf8_path(folder)}, {"name", name}, {"conversations", input.size()}, {"bytes", request.body.size()}};
        }, false);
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

    // Speech to text, on this computer only. A recording comes in, its words go back, and nothing of it is kept.
    sparkmoe::voice_center::options voice_options;
    voice_options.folder = state.data_directory / "voice-models";
    voice_options.helper = voice_helper();
    voice_options.idle_seconds = voice_idle_seconds();
    voice_options.free_memory = []() { return system_memory_json().value("available_bytes", uint64_t(0)); };
    voice_options.log = [&](const std::string & line) { log_event(state, log_level::info, "voice", "message", line); };
    sparkmoe::voice_center voice(std::move(voice_options));
    const auto voice_action = [&](const httplib::Request & request, httplib::Response & response, const std::function<json()> & action) {
        if (!authorize(request, response)) return;
        try {
            json result = action();
            events.publish("voice", voice.status());
            json_response(response, result);
        } catch (const sparkmoe::voice_error & error) {
            json_response(response, {{"error", error.what()}, {"code", error.code}}, error.status);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/voice", [&](const httplib::Request & request, httplib::Response & response) {
        voice_action(request, response, [&]() { return voice.status(); });
    });
    server.Post("/api/voice/prepare", [&](const httplib::Request & request, httplib::Response & response) {
        voice_action(request, response, [&]() {
            voice.prepare(json::parse(request.body).at("model").get<std::string>());
            return json{{"ok", true}};
        });
    });
    server.Post("/api/voice/transcribe", [&](const httplib::Request & request, httplib::Response & response) {
        voice_action(request, response, [&]() {
            return voice.transcribe(request.get_param_value("model"), request.body, request.get_param_value("language"));
        });
    });
    for (const std::string action : {"download", "cancel", "remove"}) {
        server.Post("/api/voice/models/" + action, [&, action](const httplib::Request & request, httplib::Response & response) {
            voice_action(request, response, [&]() {
                const auto id = json::parse(request.body).at("model").get<std::string>();
                if (action == "remove") voice.remove(id);
                else if (action == "cancel") voice.cancel(id);
                else {
                    if (!downloads.dispatch("settings", json::object()).value("huggingface", true)) throw sparkmoe::voice_error(403, "voice-offline", "Downloads from Hugging Face are off in the settings.");
                    voice.download(id);
                }
                return voice.status();
            });
        });
    }

    // Export to PDF: the window sends a finished page, and the browser of the window prints it to the folder of Downloads. The
    // printer reads the page once, at an address that nobody can guess. The page has no scripts and loads only its pictures.
    std::mutex export_mutex;
    std::unordered_map<std::string, std::string> export_pages;
    std::set<std::string> exported_files;
    server.Get(R"(/export/([0-9a-f]{32}))", [&](const httplib::Request & request, httplib::Response & response) {
        std::string page;
        {
            std::lock_guard<std::mutex> lock(export_mutex);
            const auto found = export_pages.find(request.matches[1]);
            if (found == export_pages.end()) { response.status = 404; return; }
            page = std::move(found->second);
            export_pages.erase(found);
        }
        response.set_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
        response.set_header("Cache-Control", "no-store");
        response.set_header("X-Content-Type-Options", "nosniff");
        response.set_content(std::move(page), "text/html; charset=utf-8");
    });
    server.Post("/api/export/pdf", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        const auto token = random_hex(16);
        try {
            auto input = json::parse(request.body);
            if (!input.is_object() || !input.contains("html") || !input["html"].is_string()) throw std::runtime_error("The page to export is missing.");
            const auto folder = downloads_folder();
            std::error_code ignored;
            std::filesystem::create_directories(folder, ignored);
            sparkmoe::pdf_job job;
            job.url = "http://127.0.0.1:" + std::to_string(manager_port()) + "/export/" + token;
            job.user_data_directory = state.data_directory / "WebView2";
            job.output = free_file_name(folder, file_stem(input.value("name", std::string())), ".pdf");
            // The window stops an export by closing its request.
            job.cancelled = [&]() { return stopping_tools || request.is_connection_closed(); };
            {
                std::lock_guard<std::mutex> lock(export_mutex);
                export_pages[token] = std::move(input["html"].get_ref<std::string &>());
            }
            std::string error;
            const auto result = sparkmoe::print_pdf(job, error);
            {
                std::lock_guard<std::mutex> lock(export_mutex);
                export_pages.erase(token);
                if (result == sparkmoe::pdf_result::done) exported_files.insert(path_key(utf8_path(job.output)));
            }
            if (result == sparkmoe::pdf_result::done) {
                json_response(response, {{"path", utf8_path(job.output)}, {"name", utf8_path(job.output.filename())}, {"folder", utf8_path(folder)}});
            } else if (result == sparkmoe::pdf_result::unavailable) {
                // The window prints with the dialog of the browser instead.
                json_response(response, {{"error", "This computer has no WebView2 to make the PDF."}, {"code", "pdf_unavailable"}}, 501);
            } else {
                if (!error.empty()) append_log(state, "PDF export: " + error);
                json_response(response, {{"error", result == sparkmoe::pdf_result::cancelled ? "The export was stopped." : "The PDF could not be made."}}, 500);
            }
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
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
    const auto tool_log = [&](const std::string & text) { log_event(state, log_level::info, "tools", "message", text); };
    std::unique_ptr<sparkmoe::mcp_hub> mcp_servers;
    sparkmoe::mcp_hub::options mcp_options;
    mcp_options.data = state.data_directory;
    mcp_options.home = home_directory();
    mcp_options.changed = [&]() { if (mcp_servers) events.publish("mcp", mcp_servers->list()); };
    mcp_options.log = tool_log;
    mcp_options.enabled = [&]() { return sparkmoe::tool_settings::from(tool_preferences()).mcp; };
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
    tool_options.default_folder = default_work_folder();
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
            // a folder that is scanned already, by itself or inside another one, is scanned again and not listed twice
            std::string listed;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                for (const auto & existing : model_folders(state.router)) {
                    if (path_key(existing) == path_key(folder) || path_inside(folder, existing)) { listed = existing; break; }
                }
            }
            const auto discovered = scan_model_directory(listed.empty() ? folder : listed);
            size_t models = 0;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                if (listed.empty()) {
                    const router_config previous = state.router;
                    router_config next = previous;
                    if (next.model_directory.empty()) next.model_directory = folder;
                    else next.extra_model_directories.push_back(folder);
                    validate_router_config(next);
                    state.router = next;
                    ++state.revision;
                    try { save_config_locked(state); }
                    catch (...) { state.router = previous; --state.revision; throw; }
                }
                merge_library_locked(state, discovered);
                // as many as the library shows: a draft file only speeds up another model
                for (const auto & model : state.library) if (path_inside(model.value("path", std::string()), folder) && model_files_present(model) && !sparkmoe::is_draft_model(model)) ++models;
                write_preset_locked(state);
                state.applied_router.model_directory = state.router.model_directory;
                state.applied_router.extra_model_directories = state.router.extra_model_directories;
                ++state.catalog_revision;
                state.catalog_reload_pending = true;
            }
            publish_model_directory(state);
            json_response(response, {{"ok", true}, {"path", folder}, {"models", models}, {"listed", !listed.empty()}});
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
            for (const auto & own : {state.data_directory / "prompt-cache", state.data_directory / "backups", first_copy_folder(state), state.logs_directory, executable_directory() / "licenses"}) if (!known && path_key(utf8_path(own)) == key) known = folder = true;
            {
                // The backups and the settings export are files that Spark Edge wrote, so it can show them too.
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto backups = state.application.value("backup_directory", std::string());
                if (!known && !backups.empty() && path_key(backups) == key) known = folder = true;
                const auto backup = state.maintenance["backup"].value("file", std::string());
                if (!known && !backup.empty() && path_key(backup) == key) known = true;
            }
            if (!known) {
                std::lock_guard<std::mutex> lock(export_mutex);
                known = exported_files.count(key) > 0;
            }
            if (!known && !target.empty()) {
                const auto file = native_path(target);
                const auto name = lowercase(utf8_path(file.filename()));
                if (path_key(utf8_path(file.parent_path())) == path_key(utf8_path(downloads_folder())) && name.rfind("spark-edge-settings", 0) == 0 &&
                        name.size() > 5 && name.substr(name.size() - 5) == ".json") known = true;
            }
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
    // What the connectors get: the address of Spark Edge, the models and how to start one.
    auto connection_context_now = [&]() {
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
                model["supports_vision"] = !model.value("mmproj", std::string()).empty() && model.value("projector", json::object()).value("vision", true) && resolved_profile(state, id).vision;
                context.models.push_back(model);
            }
        }
        // The agent opens while the model loads; its first request waits and gets the load progress.
        context.start_model = [&](const std::string & id) {
            require_chat_model(state, id);
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            prepare_model(state, id, prepare_mode::start);
        };
        return context;
    };
    // After a new port: the settings that Spark Edge wrote for other programs get the new address.
    // A program that is open now keeps the old one, and the window shows its connection as one to save again.
    const std::function<void()> refresh_connections = [&]() {
        try {
            const auto result = sparkmoe::connections_dispatch("refresh", json::object(), connection_context_now());
            for (const auto & id : result["updated"]) append_log(state, "The connection " + id.get<std::string>() + " has the new address of Spark Edge now");
            for (const auto & row : result["failed"]) append_log(state, "The connection " + row.value("id", "") + " still has the old address of Spark Edge: " + row.value("error", ""));
        } catch (const std::exception & error) {
            append_log(state, std::string("The connections did not get the new address of Spark Edge: ") + error.what());
        }
    };
    auto connection_action = [&](const std::string & action, const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            json_response(response, sparkmoe::connections_dispatch(action, request.body.empty() ? json::object() : json::parse(request.body), connection_context_now()));
        } catch (const sparkmoe::connection_error & error) { json_response(response, {{"error", error.what()}, {"code", error.code}}, 400); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Get("/api/connections", [&](const auto & request, auto & response) { connection_action("list", request, response); });
    for (const std::string action : {"preview", "configure", "launch", "remove", "detect-path"}) server.Post("/api/connections/" + action, [&, action](const auto & request, auto & response) { connection_action(action, request, response); });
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
            // "backup" chooses the folder of the daily backup of the conversations (Settings > Privacy).
            const bool backup = !request.body.empty() && json::parse(request.body).value("purpose", std::string()) == "backup";
            std::string initial_directory;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                initial_directory = backup ? state.application.value("backup_directory", std::string()) : state.router.model_directory;
            }
            json_response(response, browse_models_directory(initial_directory, false, state.native_window ? state.native_window() : nullptr, false, false, backup, state.hebrew));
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
            const auto input = json::parse(request.body);
            add_models(native_path(input.value("path", std::string())));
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
                    keep_model_name(replacement, *model);
                    replacement["favorite"] = (*model)["favorite"];
                    keep_measured(replacement, *model);
                    replacement["legacy_ids"] = (*model)["legacy_ids"];
                    *model = replacement;
                }
                if (input.contains("display_name")) {
                    const auto name = input["display_name"].get<std::string>();
                    if (name.empty() || name.size() > 160 || name.find_first_of("\r\n") != std::string::npos) throw std::runtime_error("Enter a model name of up to 160 characters.");
                    (*model)["display_name"] = name;
                    (*model)["name_custom"] = name != model->value("auto_name", std::string());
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
    // Deletes the files of a model from the drive, with no way back. GET says what goes, POST does it.
    server.Get("/api/library/delete", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto id = canonical_model(state, request.get_param_value("model"));
            const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
            if (model == state.library.end()) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", {{"model", id}});
            json_response(response, files_to_delete_locked(state, *model));
        } catch (const sparkmoe::spark_error & error) {
            sparkmoe::send_api_error(response, sparkmoe::api_kind::openai, error);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/library/delete", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::string id, name;
            json removed;
            std::vector<std::filesystem::path> files;
            const auto row = [&]() {
                const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
                if (model == state.library.end()) throw sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", {{"model", id}});
                return *model;
            };
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                id = canonical_model(state, json::parse(request.body).at("model").get<std::string>());
                name = row().value("display_name", id);
            }
            // An answer that is written now is never cut for this.
            try { unload_model(state, id, true, false); }
            catch (const sparkmoe::spark_error & error) {
                if (error.code == "SE-BUSY-UNLOAD") throw sparkmoe::spark_error("SE-BUSY-DELETE", {{"model", name}});
                throw;
            }
            {
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    if (state.model_requests.count(id)) throw sparkmoe::spark_error("SE-BUSY-DELETE", {{"model", name}});
                    removed = files_to_delete_locked(state, row());
                }
                for (const auto & file : removed["files"]) files.push_back(native_path(file["path"].get<std::string>()));
                std::unique_ptr<sparkmoe::file_removal> removal;
                try { removal = std::make_unique<sparkmoe::file_removal>(files); }
                catch (const sparkmoe::file_in_use & error) { throw sparkmoe::spark_error("SE-BUSY-FILE", {{"file", error.file}}); }
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto library = state.library;
                const auto overrides = state.overrides;
                const auto forgotten = state.forgotten_models;
                const auto application = state.application;
                const auto router = state.router;
                const auto paths = state.removed_paths;
                bool reset_default = false, reset_helper = false;
                std::set<std::string> gone;
                for (const auto & file : files) gone.insert(path_key(utf8_path(file)));
                state.removed_paths.erase(row()["path"].get<std::string>());
                forget_model_locked(state, id, reset_default, reset_helper);
                for (const auto & other : library) {
                    if (other["id"] != id && gone.count(path_key(other["path"].get<std::string>()))) {
                        const auto left = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == other["id"]; });
                        if (left != state.library.end()) state.library.erase(left);
                    }
                }
                ++state.revision;
                try {
                    write_preset_locked(state);
                    save_config_locked(state);
                } catch (...) {
                    state.library = library;
                    state.overrides = overrides;
                    state.forgotten_models = forgotten;
                    state.application = application;
                    state.router = router;
                    state.removed_paths = paths;
                    --state.revision;
                    write_preset_locked(state);
                    throw;
                }
                ++state.catalog_revision;
                state.catalog_reload_pending = true;
                removal->commit();
                std::set<std::filesystem::path> folders;
                for (const auto & file : files) folders.insert(file.parent_path());
                for (const auto & folder : folders) sparkmoe::remove_download_leftovers(folder);
                log_event(state, log_level::info, "model", "model.deleted", "The user deleted the files of the model " + id + ". Its settings are kept.", {{"model", id}, {"bytes", removed["size_bytes"]}});
            }
            publish_model_directory(state);
            std::lock_guard<std::mutex> lock(state.mutex);
            json result = library_response_locked(state);
            result["deleted_bytes"] = removed["size_bytes"];
            json_response(response, result);
        } catch (const sparkmoe::spark_error & error) {
            sparkmoe::send_api_error(response, sparkmoe::api_kind::openai, error);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/application", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::lock_guard<std::mutex> lock(state.mutex);
        json_response(response, application_json_locked(state));
    });
    // Checks one application setting and puts it in next. Throws with a message for the user.
    auto set_application_field = [&](json & next, const std::string & key, const json & value) {
        if (key == "background_mode" || key == "launch_at_login" || key == "power_saving_on_battery" || key == "backup_enabled" ||
                key == "update_check" || key == "notifications") next[key] = value.get<bool>();
        else if (key == "quick_ask_keys") {
            const auto text = value.get<std::string>();
            const auto keys = sparkmoe::parse_hotkey(text);
            if (!text.empty() && !keys) throw std::runtime_error("Choose a shortcut with Ctrl, Alt or Win and one key.");
            next[key] = keys ? keys->text : "";
        }
        else if (key == "process_priority") {
            const auto priority = value.get<std::string>();
            if (priority != "normal" && priority != "high") throw std::runtime_error("Choose a normal or high priority.");
            next[key] = priority;
        }
        else if (key == "memory_reserve_mib") {
            const uint64_t total = recommendation_json()["total_ram_mib"].get<uint64_t>();
            if (!value.is_number_integer()) throw std::runtime_error("The memory for Windows is a whole number of MiB.");
            const int64_t reserve = value.get<int64_t>();
            // 0 is automatic. A model still needs at least 2 GB of the rest.
            const int64_t most = total > 2048 ? static_cast<int64_t>(std::min<uint64_t>(total - 2048, 262144)) : 512;
            if (reserve != 0 && (reserve < 512 || reserve > most)) throw std::runtime_error("Keep between 0.5 GB and " + std::to_string(most / 1024) + " GB for Windows.");
            next[key] = reserve;
        }
        else if (key == "backup_directory") {
            const auto directory = value.get<std::string>();
            std::error_code error;
            if (!directory.empty() && (!native_path(directory).is_absolute() || !std::filesystem::is_directory(native_path(directory), error))) throw std::runtime_error("The backup folder does not exist.");
            next[key] = directory;
        }
        else if (key == "log_retention_days") {
            if (!value.is_number_integer() || (value != 3 && value != 7 && value != 30)) throw std::runtime_error("Keep logs for 3, 7 or 30 days.");
            next[key] = value;
        }
        else if (key == "log_total_mib") {
            if (!value.is_number_integer() || (value != 50 && value != 200 && value != 1000)) throw std::runtime_error("Keep up to 50, 200 or 1000 MB of logs.");
            next[key] = value;
        }
        else if (key == "log_level") {
            if (!sparkmoe::log_level_from(value.get<std::string>())) throw std::runtime_error("The log level is error, warn, info, debug or trace.");
            next[key] = value;
        }
        else if (key == "log_content") {
            const bool on = value.get<bool>();
            if (on && !content_logged_locked(state)) next["log_content_until_ms"] = now_ms() + content_log_ms;
            if (!on) next.erase("log_content_until_ms");
            next[key] = on;
        }
        else if (key == "trash_days") {
            if (!value.is_number_integer() || (value != 0 && value != 7 && value != 30 && value != 90)) throw std::runtime_error("Keep deleted conversations for 7, 30 or 90 days, or 0 for always.");
            next[key] = value;
        }
        else if (key == "locale") {
            const auto locale = value.get<std::string>();
            if (locale != "he" && locale != "en") throw std::runtime_error("Choose Hebrew or English.");
            next[key] = locale;
        }
        // the window showed the notice about the new port
        else if (key == "port_notice") {
            if (value != 0) throw std::runtime_error("The notice about the port can only be closed.");
            next.erase(key);
        }
        else if (key == "default_model") {
            const auto model = value.get<std::string>();
            if (!model.empty() && std::none_of(state.library.begin(), state.library.end(), [&](const auto & row) { return row["id"] == model; })) throw std::runtime_error("Default model is not in the library.");
            next[key] = model;
        }
        else if (key == "keepalive_seconds") {
            if (!value.is_number_integer() || value.get<int>() < 0 || value.get<int>() > 600) throw std::runtime_error("Keep-alive must be 0 to 600 seconds.");
            next[key] = value;
        }
        else throw std::runtime_error("Unknown application setting.");
    };
    // Turns the start with Windows on or off.
    auto set_startup = [&](bool enabled) {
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
    // Saves the application settings in next. The caller holds the state lock.
    auto commit_application_locked = [&](const json & next) {
        if (next.value("backup_enabled", false) && next.value("backup_directory", std::string()).empty()) throw std::runtime_error("Choose a folder for the backups first.");
        const auto previous = state.application;
        const bool startup_changed = previous["launch_at_login"] != next["launch_at_login"];
        if (startup_changed) set_startup(next.value("launch_at_login", false));
        state.application = next;
        ++state.revision;
        try { save_config_locked(state); }
        catch (...) {
            state.application = previous;
            --state.revision;
            if (startup_changed) set_startup(previous.value("launch_at_login", false));
            throw;
        }
        state.background_mode = next.value("background_mode", true);
        state.hebrew = next.value("locale", "he") == std::string("he");
        state.keepalive_seconds = next.value("keepalive_seconds", 30);
        state.power_saving_on_battery = next.value("power_saving_on_battery", false);
        apply_log_settings_locked(state);
        json changed = json::array();
        for (const auto & [key, value] : next.items()) if (!previous.contains(key) || previous[key] != value) changed.push_back(key);
        // the names of the settings, not their values
        if (!changed.empty()) log_event(state, log_level::info, "settings", "settings.changed", "Settings changed: " + joined(changed), {{"settings", changed}});
        if (state.maintenance_wakeup) state.maintenance_wakeup();
    };
    server.Post("/api/application", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                auto next = state.application;
                for (const auto & field : input.items()) {
                    if (field.key() == "revision") {
                        if (field.value() != state.revision) { json_response(response, {{"error", "Settings changed in another window."}}, 409); return; }
                    } else set_application_field(next, field.key(), field.value());
                }
                commit_application_locked(next);
            }
            if (state.hotkey_changed) state.hotkey_changed();
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, application_json_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/hardware", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try { json_response(response, hardware_json(state)); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 500); }
    });
    server.Post("/api/hardware/measure", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try { json_response(response, measure_drive(state)); }
        catch (const measure_busy & error) { json_response(response, {{"error", error.what()}}, 409); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/updates/check", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        const auto update = check_for_update(state);
        json_response(response, update, update.value("error", std::string()).empty() ? 200 : 502);
    });
    server.Get("/api/about", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::error_code error;
        const auto licenses = executable_directory() / "licenses";
        json_response(response, {{"version", SPARKMOE_VERSION}, {"engine_commit", SPARK_EDGE_UPSTREAM}, {"variant", bundled_variant()},
            {"licenses", std::filesystem::is_directory(licenses, error) ? json(utf8_path(licenses)) : json(nullptr)}});
    });
    server.Post("/api/conversations/delete-all", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = request.body.empty() ? json::object() : json::parse(request.body);
            // The word in the request keeps a mistaken call from deleting everything.
            if (input.value("confirm", std::string()) != "delete-all") throw std::runtime_error("Send confirm: delete-all to delete every conversation.");
            conversations.remove_all();
            log_event(state, log_level::warn, "conversations", "conversations.deleted", "All conversations were deleted.");
            events.publish("conversations", {{"revision", conversations.revision()}});
            json_response(response, {{"ok", true}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });

    // Settings that move to another computer or come back after a reinstall: no folders, ports, engines or other facts of this computer.
    static const char * const portable_application[] = {"locale", "background_mode", "launch_at_login", "power_saving_on_battery", "keepalive_seconds",
        "default_model", "process_priority", "memory_reserve_mib", "log_retention_days", "log_total_mib", "log_level", "trash_days", "log_content", "update_check", "notifications", "quick_ask_keys"};
    static const char * const portable_server[] = {"models_max", "models_autoload", "prompt_disk_cache", "prompt_disk_cache_gib"};
    auto settings_export = [&](bool secrets) {
        json result = {{"type", "spark-edge-settings"}, {"version", 1}, {"app_version", SPARKMOE_VERSION}, {"created", timestamp_string(false)}};
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            json application = json::object();
            for (const char * key : portable_application) if (state.application.contains(key)) application[key] = state.application[key];
            result["application"] = application;
            const json router = router_config_json(state.router);
            json server_settings = json::object();
            for (const char * key : portable_server) server_settings[key] = router[key];
            result["server"] = server_settings;
            json ui = json::object();
            for (const auto & field : state.ui.items()) if (!local_ui_preference(field.key())) ui[field.key()] = field.value();
            result["ui"] = ui;
            json profiles = json::object();
            for (const auto & [model, values] : state.overrides) profiles[model] = values;
            result["models"] = {{"default_profile", profile_json(state.default_profile)}, {"profiles", profiles}};
        }
        const json saved_downloads = downloads.dispatch("settings", json::object());
        result["downloads"] = {{"verify", saved_downloads.value("verify", true)}, {"huggingface", saved_downloads.value("huggingface", true)}};
        result["mcp"] = mcp_servers->export_servers(secrets);
        if (secrets) {
            result["keys"] = {{"huggingface_token", downloads.dispatch("token", json::object()).value("token", std::string())},
                {"access_keys", state.access->export_keys()}};
        }
        return result;
    };
    server.Post("/api/settings/export", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = request.body.empty() ? json::object() : json::parse(request.body);
            const bool secrets = input.value("include_secrets", false);
            // The manager writes the file itself, so keys and passwords never pass through the window.
            const auto folder = downloads_folder();
            std::error_code error;
            std::filesystem::create_directories(folder, error);
            const auto file = free_file_name(folder, "spark-edge-settings", ".json");
            sparkmoe::atomic_write(file, settings_export(secrets).dump(2) + '\n', false);
            append_log(state, std::string("Settings exported") + (secrets ? " with keys and passwords" : "") + " to " + utf8_path(file));
            json_response(response, {{"path", utf8_path(file)}, {"name", utf8_path(file.filename())}, {"folder", utf8_path(folder)}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // Reads a settings file and, with apply, puts its settings in place. Returns what changes: [{group, key, from, to}] and what was skipped.
    // Values of keys and passwords never come back, only the fact that they change.
    auto settings_import = [&](const json & file, bool apply) {
        json changes = json::array(), skipped = json::array();
        const auto change = [&](const std::string & group, const std::string & key, const json & from, const json & to) {
            const bool simple = !from.is_structured() && !to.is_structured();
            changes.push_back({{"group", group}, {"key", key}, {"from", simple ? from : json(nullptr)}, {"to", simple ? to : json(nullptr)}});
        };
        const auto skip = [&](const std::string & group, const std::string & key, const std::string & reason) {
            skipped.push_back({{"group", group}, {"key", key}, {"reason", reason}});
        };
        bool restart = false;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            // The settings of the application.
            auto next = state.application;
            // Each part is a copy, as items() of a temporary would point to freed memory.
            const json imported_application = file.value("application", json::object());
            for (const auto & field : imported_application.items()) {
                if (std::find(std::begin(portable_application), std::end(portable_application), field.key()) == std::end(portable_application)) continue;
                try {
                    set_application_field(next, field.key(), field.value());
                    if (next[field.key()] != state.application.value(field.key(), json(nullptr))) change("application", field.key(), state.application.value(field.key(), json(nullptr)), next[field.key()]);
                } catch (const std::exception & error) { skip("application", field.key(), error.what()); }
            }
            if (apply && next != state.application) commit_application_locked(next);
            // The settings of the model server, which apply after a restart.
            json router = router_config_json(state.router);
            const json saved_router = router;
            const json imported_server = file.value("server", json::object());
            for (const auto & field : imported_server.items()) {
                if (std::find(std::begin(portable_server), std::end(portable_server), field.key()) == std::end(portable_server)) continue;
                json trial = router;
                trial[field.key()] = field.value();
                try {
                    validate_router_config(router_config_from_json(trial, state.router));
                    router = trial;
                    if (router[field.key()] != saved_router[field.key()]) change("server", field.key(), saved_router[field.key()], router[field.key()]);
                } catch (const std::exception & error) { skip("server", field.key(), error.what()); }
            }
            // The defaults of the models, and the settings of models that are in this library.
            model_profile default_profile = state.default_profile;
            const json models = file.value("models", json::object());
            if (models.contains("default_profile")) {
                try {
                    const auto imported = profile_from_json(models["default_profile"], state.default_profile);
                    validate_profile(imported, false);
                    const json before = profile_json(state.default_profile), after = profile_json(imported);
                    for (const auto & field : after.items()) if (before.value(field.key(), json(nullptr)) != field.value()) change("models", field.key(), before.value(field.key(), json(nullptr)), field.value());
                    default_profile = imported;
                } catch (const std::exception & error) { skip("models", "default_profile", error.what()); }
            }
            std::map<std::string, json> overrides;
            const json imported_profiles = models.value("profiles", json::object());
            for (const auto & field : imported_profiles.items()) {
                const bool present = std::any_of(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == field.key(); });
                if (!present) { skip("profiles", field.key(), "The model is not in the library."); continue; }
                try {
                    if (!field.value().is_object()) throw std::runtime_error("Model settings must be an object.");
                    validate_profile(profile_from_json(field.value(), default_profile), false);
                    const auto saved = state.overrides.find(field.key());
                    if (saved == state.overrides.end() || saved->second != field.value()) {
                        overrides[field.key()] = field.value();
                        change("profiles", field.key(), nullptr, nullptr);
                    }
                } catch (const std::exception & error) { skip("profiles", field.key(), error.what()); }
            }
            // The preferences of the windows. The window checks its own values when it reads them.
            json ui = state.ui;
            const json imported_ui = file.value("ui", json::object());
            for (const auto & field : imported_ui.items()) {
                const auto & key = field.key();
                if (local_ui_preference(key) || key.empty() || key.size() > 64) continue;
                const json value = key == "tools" ? sparkmoe::tool_settings::initialize(field.value(), field.value().is_object()) : field.value();
                if (state.ui.value(key, json(nullptr)) == value) continue;
                ui[key] = value;
                change("ui", key, state.ui.value(key, json(nullptr)), value);
            }
            if (ui.dump().size() > 256 * 1024) { skip("ui", "", "UI preferences are limited to 256 KB."); ui = state.ui; }
            if (apply) {
                const auto previous_router = state.router;
                const auto previous_default = state.default_profile;
                const auto previous_overrides = state.overrides;
                const auto previous_ui = state.ui;
                state.router = router_config_from_json(router, state.router);
                state.default_profile = default_profile;
                for (const auto & [model, values] : overrides) {
                    state.overrides[model] = values;
                    ++state.profile_revisions[model];
                }
                state.ui = ui;
                ++state.revision;
                try { save_config_locked(state); }
                catch (...) {
                    state.router = previous_router;
                    state.default_profile = previous_default;
                    state.overrides = previous_overrides;
                    state.ui = previous_ui;
                    --state.revision;
                    throw;
                }
                restart = router != saved_router;
            }
        }
        // Downloads, MCP servers and keys keep their own files.
        const json saved_downloads = downloads.dispatch("settings", json::object());
        json download_changes = json::object();
        for (const char * key : {"verify", "huggingface"}) {
            const json value = file.value("downloads", json::object()).value(key, json(nullptr));
            if (!value.is_boolean()) continue;
            if (value != saved_downloads.value(key, json(nullptr))) {
                change("downloads", key, saved_downloads.value(key, json(nullptr)), value);
                download_changes[key] = value;
            }
        }
        if (apply && !download_changes.empty()) downloads.dispatch("set-settings", download_changes);
        const json servers = file.value("mcp", json::object()).value("mcpServers", json::object());
        if (servers.is_object() && !servers.empty()) {
            std::set<std::string> names;
            for (const auto & server_row : mcp_servers->list().value("servers", json::array())) names.insert(server_row.value("name", std::string()));
            for (const auto & field : servers.items()) {
                if (names.count(field.key())) skip("mcp", field.key(), "A server with this name is already in the list.");
                else change("mcp", field.key(), nullptr, nullptr);
            }
            if (apply) mcp_servers->import(file["mcp"]);
        }
        const json keys = file.value("keys", json::object());
        const auto token = keys.value("huggingface_token", std::string());
        if (!token.empty()) {
            change("keys", "huggingface_token", nullptr, nullptr);
            if (apply) {
                try { downloads.dispatch("connect", {{"token", token}}); }
                catch (const std::exception & error) { skip("keys", "huggingface_token", error.what()); }
            }
        }
        if (keys.contains("access_keys") && keys["access_keys"].is_array() && !keys["access_keys"].empty()) {
            std::set<std::string> known;
            for (const auto & row : state.access->export_keys()) known.insert(row.value("sha256", std::string()));
            size_t fresh = 0;
            for (const auto & row : keys["access_keys"]) if (row.is_object() && !known.count(row.value("sha256", std::string()))) ++fresh;
            if (fresh) change("keys", "access_keys", nullptr, fresh);
            if (apply) state.access->import_keys(keys["access_keys"]);
        }
        return json{{"changes", changes}, {"skipped", skipped}, {"secrets", !keys.empty()}, {"restart", restart}};
    };
    server.Post("/api/settings/import", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = request.body.empty() ? json::object() : json::parse(request.body);
            std::string path = input.value("path", std::string());
            if (path.empty()) {
                const auto chosen = browse_models_directory("", true, state.native_window ? state.native_window() : nullptr, false, true, false, state.hebrew);
                if (chosen.value("cancelled", false)) { json_response(response, {{"cancelled", true}}); return; }
                path = chosen.value("path", std::string());
            }
            const auto file_path = native_path(path);
            std::error_code error;
            if (!file_path.is_absolute() || !std::filesystem::is_regular_file(file_path, error)) throw std::runtime_error("Choose a settings file.");
            if (std::filesystem::file_size(file_path, error) > 4 * 1024 * 1024) throw std::runtime_error("This file is too large for a settings file.");
            std::ifstream stream(file_path, std::ios::binary);
            const auto file = json::parse(stream, nullptr, false);
            if (!file.is_object() || file.value("type", std::string()) != "spark-edge-settings") throw std::runtime_error("This is not a Spark Edge settings file.");
            if (!file.contains("version") || !file["version"].is_number_integer() || file["version"].get<int>() > 1) throw std::runtime_error("This settings file is from a newer Spark Edge. Update Spark Edge first.");
            auto preview = settings_import(file, false);
            std::lock_guard<std::mutex> lock(state.mutex);
            state.pending_import = file;
            state.pending_import_token = random_hex(16);
            state.pending_import_ms = now_ms();
            preview["token"] = state.pending_import_token;
            preview["name"] = utf8_path(file_path.filename());
            preview["created"] = file.value("created", std::string());
            json_response(response, preview);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/settings/import/apply", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            json file;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const bool expired = now_ms() - state.pending_import_ms > 10 * 60 * 1000;
                if (state.pending_import_token.empty() || input.value("token", std::string()) != state.pending_import_token || expired) {
                    json_response(response, {{"error", "Choose the settings file again."}}, 409);
                    return;
                }
                file = std::move(state.pending_import);
                state.pending_import = nullptr;
                state.pending_import_token.clear();
            }
            auto result = settings_import(file, true);
            if (state.hotkey_changed) state.hotkey_changed();
            log_event(state, log_level::info, "settings", "settings.imported", "Settings imported: " + std::to_string(result["changes"].size()) + " changes");
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // Back to the settings of a new installation. Conversations, models, folders, MCP servers, agents, keys and the Hugging Face account stay.
    server.Post("/api/settings/reset", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = request.body.empty() ? json::object() : json::parse(request.body);
            if (input.value("confirm", std::string()) != "reset") throw std::runtime_error("Send confirm: reset to reset the settings.");
            bool restart;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                auto next = default_application();
                for (const char * key : {"locale", "engine_id", "previous_engine_id", "engine_choice", "last_loaded_model", "recent_models"}) {
                    if (state.application.contains(key)) next[key] = state.application[key];
                }
                commit_application_locked(next);
                router_config router;
                router.model_directory = state.router.model_directory;
                router.extra_model_directories = state.router.extra_model_directories;
                router.port = state.router.port;
                router.manager_port = state.router.manager_port;
                restart = router_config_json(router) != router_config_json(state.applied_router);
                const auto previous_router = state.router;
                const auto previous_default = state.default_profile;
                const auto previous_overrides = state.overrides;
                const auto previous_ui = state.ui;
                json ui = json::object();
                for (const auto & field : state.ui.items()) if (local_ui_preference(field.key())) ui[field.key()] = field.value();
                ui["tools"] = sparkmoe::tool_settings::initialize(nullptr, false);
                state.router = router;
                state.default_profile = recommended_default_profile();
                for (const auto & entry : state.overrides) ++state.profile_revisions[entry.first];
                state.overrides.clear();
                state.ui = ui;
                ++state.revision;
                try { save_config_locked(state); }
                catch (...) {
                    state.router = previous_router;
                    state.default_profile = previous_default;
                    state.overrides = previous_overrides;
                    state.ui = previous_ui;
                    --state.revision;
                    throw;
                }
            }
            if (state.hotkey_changed) state.hotkey_changed();
            downloads.dispatch("set-settings", {{"verify", true}, {"huggingface", true}});
            log_event(state, log_level::warn, "settings", "settings.reset", "All settings were reset.");
            json_response(response, {{"ok", true}, {"restart", restart}});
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
                if (key == "tools") next[key] = sparkmoe::tool_settings::initialize(value, false);
                else if (value.is_null()) next.erase(key);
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
            const auto preferences = ui_preferences_json_locked(state);
            if (input["values"].contains("tools")) events.publish("ui", preferences);
            json_response(response, preferences);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/model-profile", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto model = request.get_param_value("model");
            validate_model_id(model);
            note_model_memory(state, model);
            std::lock_guard<std::mutex> lock(state.mutex);
            json_response(response, model_profile_response(state, model));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Get("/api/model-image", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        std::string bytes;
        {
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto id = request.get_param_value("model");
            const auto token = request.get_param_value("v");
            const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
            if (model != state.library.end() && model_image_token(state, id) == token) {
                const auto file = user_model_image(state, token);
                std::error_code error;
                const auto size = std::filesystem::file_size(file, error);
                if (!error && size <= sparkmoe::model_artwork_limit) {
                    std::ifstream input(file, std::ios::binary);
                    bytes.assign(std::istreambuf_iterator<char>(input), {});
                }
            }
        }
        if (bytes.empty()) { json_response(response, {{"error", "Model image not found"}}, 404); return; }
        response.set_header("Cache-Control", "private, max-age=86400");
        response.set_header("X-Content-Type-Options", "nosniff");
        response.set_content(std::move(bytes), "image/png");
    });
    const auto change_model_image = [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const bool removing = request.method == "DELETE";
            if (!removing && request.body.size() > sparkmoe::model_artwork_limit) {
                json_response(response, {{"error", "Model image is too large"}}, 413);
                return;
            }
            const auto bytes = removing ? std::string{} : sparkmoe::clean_model_artwork(request.body);
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto id = request.get_param_value("model");
            const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
            if (model == state.library.end()) { json_response(response, {{"error", "Model not found"}}, 404); return; }
            const auto previous = model_image_token(state, id);
            const auto old_image = user_model_image(state, previous);
            std::error_code cleanup;
            if (request.get_param_value("v") != previous && std::filesystem::is_regular_file(old_image, cleanup)) {
                json_response(response, {{"error", "Model image changed in another window"}}, 409);
                return;
            }
            const auto token = removing ? std::string{} : random_hex(16);
            const auto image = user_model_image(state, token);
            auto index = state.model_images;
            if (removing) {
                if (!index.erase(id)) { json_response(response, library_response_locked(state)); return; }
            } else {
                std::filesystem::create_directories(image.parent_path());
                sparkmoe::atomic_write(image, bytes, false);
                index[id] = token;
            }
            try {
                sparkmoe::atomic_write(state.data_directory / "model-images" / "index.json", index.dump(), false);
            } catch (...) {
                if (!image.empty()) std::filesystem::remove(image, cleanup);
                throw;
            }
            state.model_images = std::move(index);
            ++state.revision;
            if (!old_image.empty()) std::filesystem::remove(old_image, cleanup);
            json_response(response, library_response_locked(state));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    };
    server.Put("/api/model-image", change_model_image);
    server.Delete("/api/model-image", change_model_image);
    // The image of the maker of a model, that a download from Hugging Face saved next to it. The window shows it for a
    // maker it has no logo for.
    server.Get("/api/model-maker-image", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto requested = request.get_param_value("model");
            validate_model_id(requested);
            std::filesystem::path image;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                const auto id = canonical_model(state, requested);
                const auto model = std::find_if(state.library.begin(), state.library.end(), [&](const json & entry) { return entry["id"] == id; });
                if (model != state.library.end()) image = sparkmoe::maker_image_of(native_path(model->value("path", std::string())));
            }
            if (image.empty()) { json_response(response, {{"error", "This model has no maker image."}}, 404); return; }
            std::ifstream input(image, std::ios::binary);
            std::ostringstream content;
            content << input.rdbuf();
            const auto type = image.extension() == ".png" ? "image/png" : image.extension() == ".webp" ? "image/webp" : "image/jpeg";
            response.set_header("Cache-Control", "private, max-age=3600");
            response.set_header("X-Content-Type-Options", "nosniff");
            response.set_content(content.str(), type);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    auto save_profile = [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const bool reset = request.method == "DELETE";
            const json input = reset ? json::object() : json::parse(request.body);
            const auto requested = reset ? request.get_param_value("model") : input.value("model", std::string());
            validate_model_id(requested);
            std::unique_lock<std::mutex> lock(state.mutex);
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
                const auto checked = profile_from_json(recipe, state.default_profile);
                validate_profile(checked);
                validate_draft_choice_locked(state, model, checked);
                json overrides = state.overrides.count(model) ? state.overrides[model] : json::object();
                overrides.update(changes);
                state.overrides[model] = overrides;
            }
            ++state.profile_revisions[model];
            ++state.revision;
            try { save_config_locked(state); }
            catch (...) { state.overrides = previous; --state.profile_revisions[model]; --state.revision; throw; }
            lock.unlock();
            follow_saved_cache(state, model);
            lock.lock();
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
    // Two models side by side. GET: whether the second one has room next to the first one. POST: loads it there. DELETE: the end.
    server.Get("/api/compare", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto first = canonical_model(state, request.get_param_value("first"));
            const auto second = canonical_model(state, request.get_param_value("second"));
            validate_model_id(first);
            validate_model_id(second);
            json result = pair_fit_locked(state, first, second);
            result["pair"] = !state.pair.second.empty() && pair_partner_locked(state, first) == second;
            json_response(response, result);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/compare", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            std::string first, second;
            bool same;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                first = canonical_model(state, input.at("first").get<std::string>());
                second = canonical_model(state, input.at("second").get<std::string>());
            }
            validate_model_id(first);
            validate_model_id(second);
            if (first == second) throw sparkmoe::spark_error("SE-REQ-INVALID", "A comparison needs two different models.");
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                same = pair_partner_locked(state, first) == second;
                // another model takes the place of the first one, so that one leaves and the second one stays
                if (!same && state.pair.loaded && state.pair.second == first) std::swap(state.pair.first, state.pair.second);
            }
            if (!same) end_pair(state);
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            load_pair(state, first, second);
            json_response(response, {{"ok", true}});
        } catch (const sparkmoe::spark_error & error) {
            sparkmoe::send_api_error(response, sparkmoe::api_kind::openai, error);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Delete("/api/compare", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        json_response(response, {{"ok", true}, {"unloaded", end_pair(state)}});
    });
    // Changes the expert cache of a running model without a reload and without saving the size. A size that is saved does this by itself.
    server.Post("/api/model-cache", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const auto input = json::parse(request.body);
            const int mib = input.at("cache_mib").get<int>();
            if (mib < 1) throw std::runtime_error("invalid expert cache size");
            std::string id;
            int port;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                id = canonical_model(state, input.at("model").get<std::string>());
                port = state.applied_router.port;
                if (!cache_follows_locked(state, id)) throw std::runtime_error("Reload the model to use a fixed expert cache size.");
            }
            std::lock_guard<std::mutex> changing(state.cache_mutex);
            resize_running_cache(port, id, mib);
            std::lock_guard<std::mutex> lock(state.mutex);
            state.live_cache[id] = mib;
            json_response(response, model_profile_response(state, id));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/start", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            start_engine(state);
            json_response(response, {{"ok", true}});
        } catch (const std::exception & error) {
            json_response(response, {{"error", error.what()}}, 400);
        }
    });
    // The body of a stop, a restart and an exit: "wait_seconds" lets the running requests end first, and "now" ends them.
    // Without both, a stop and a restart are refused while a request runs. Returns nothing when the answer is already set.
    auto drain_for = [&](const std::string & action, const httplib::Request & request, httplib::Response & response) -> std::unique_ptr<request_drain> {
        const json body = request.body.empty() ? json::object() : json::parse(request.body, nullptr, false);
        const bool now = body.is_object() && body.value("now", false);
        int wait = -1;
        if (body.is_object() && body.contains("wait_seconds")) wait = std::clamp(body["wait_seconds"].get<int>(), 0, 3600);
        // a second click on "stop now" ends the wait of the first one
        if (now && end_drain(state, false)) {
            json_response(response, {{"ok", true}, {"joined", true}});
            return nullptr;
        }
        if (!now && wait < 0 && state.active_requests > 0) {
            json_response(response, {{"error", "Wait for active requests to finish before the " + action + " of the server."}, {"code", "active-requests"}}, 409);
            return nullptr;
        }
        std::unique_ptr<request_drain> drain;
        try { drain = std::make_unique<request_drain>(state, action, std::max(0, wait), now); }
        catch (const std::runtime_error & error) {
            json_response(response, {{"error", error.what()}, {"code", "already-stopping"}}, 409);
            return nullptr;
        }
        if (!drain->cancelled) return drain;
        json_response(response, {{"error", "The " + action + " was canceled."}, {"code", "cancelled"}}, 409);
        return nullptr;
    };
    // Ends or cancels the wait of a stop: {"now": true} or {"cancel": true}.
    server.Post("/api/drain", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        const json body = json::parse(request.body, nullptr, false);
        const bool now = body.is_object() && body.value("now", false), cancel = body.is_object() && body.value("cancel", false);
        if (now == cancel) { json_response(response, {{"error", "Choose now or cancel."}}, 400); return; }
        json_response(response, {{"ok", end_drain(state, cancel)}});
    });
    server.Post("/api/restart", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            int next_port;
            { std::lock_guard<std::mutex> lock(state.mutex); next_port = state.router.manager_port; }
            const bool moves = next_port != manager_port();
            if (moves && !port_free(next_port)) {
                json_response(response, {{"error", "Another program uses the new port, or Windows keeps it for itself. Choose another one."}, {"code", "port-in-use"}}, 409);
                return;
            }
            {
                const auto drain = drain_for("restart", request, response);
                if (!drain) return;
                stop_engine(state);
                // before new requests come in, as one of them would start it without its models
                start_engine(state, true);
            }
            json_response(response, {{"ok", true}, {"manager_port", next_port}});
            if (moves) {
                // This answer still goes out. Then the HTTP server ends and starts again on the new port.
                desktop.allow_port(next_port);
                close_quick(false);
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
        try {
            const auto drain = drain_for("stop", request, response);
            if (!drain) return;
            stop_engine(state);
            json_response(response, {{"ok", true}});
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    server.Post("/api/shutdown", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            append_log(state, "Spark Edge shutdown requested");
            const json body = request.body.empty() ? json::object() : json::parse(request.body, nullptr, false);
            std::unique_ptr<request_drain> drain;
            if (body.is_object() && (body.contains("wait_seconds") || body.contains("now"))) {
                drain = drain_for("exit", request, response);
                if (!drain) return;
                // an answer that is still written would hold the exit
                if (state.active_requests > 0) stop_engine(state);
            }
            json_response(response, {{"ok", true}});
            stop_http_server(state, server);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // A model that crashed: "careful" loads it without the parts that crash most, "known-good" puts back the last settings that worked and loads it.
    server.Post("/api/models/recover", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            const json input = json::parse(request.body);
            const auto how = input.value("how", std::string());
            if (how != "careful" && how != "known-good") throw std::runtime_error("Choose careful or known-good.");
            std::string model;
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                model = canonical_model(state, input.value("model", std::string()));
                if (std::none_of(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == model; })) throw std::runtime_error("Model not found.");
                if (how == "careful") state.careful_models.insert(model);
                else {
                    const json good = earlier_good_recipe_locked(state, model);
                    if (good.is_null()) throw std::runtime_error("There are no earlier settings that worked.");
                    const auto previous = state.overrides;
                    const json standard = profile_json(state.default_profile);
                    json changes = json::object();
                    for (const auto & [key, value] : good.items()) if (standard[key] != value) changes[key] = value;
                    if (changes.empty()) state.overrides.erase(model);
                    else state.overrides[model] = changes;
                    ++state.profile_revisions[model];
                    ++state.revision;
                    try { save_config_locked(state); }
                    catch (...) { state.overrides = previous; --state.profile_revisions[model]; --state.revision; throw; }
                    state.careful_models.erase(model);
                }
            }
            log_event(state, log_level::info, "model", how == "careful" ? "model.careful_load" : "model.known_good", "Loading the model " + model + (how == "careful" ? " carefully after crashes" : " with its last settings that worked"), {{"model", model}});
            std::lock_guard<std::mutex> operation(state.operation_mutex);
            const int64_t asked = now_ms();
            prepare_model(state, model, prepare_mode::apply);
            state.notices->load_asked(model, asked);
            json_response(response, {{"ok", true}});
        } catch (const sparkmoe::spark_error & error) { sparkmoe::send_api_error(response, sparkmoe::api_kind::openai, error); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // What a program or the user asked from outside the window: launch_request tells the kinds.
    sparkmoe::launch_box opened;
    // Why a file cannot be a model of its own. Null for a file that may be one.
    auto file_problem = [](const std::filesystem::path & path) -> json {
        std::error_code error;
        if (!std::filesystem::is_regular_file(path, error)) return "missing";
        // The image part of another model.
        if (lowercase(path.filename().u8string()).find("mmproj") != std::string::npos) return "projector";
        return nullptr;
    };
    auto open_request = [&](json asked) -> json {
        if (asked.value("action", std::string("show")) == "link") asked = sparkmoe::link_request(asked.value("url", std::string()));
        const auto action = asked.value("action", std::string("show"));
        const auto open = [&](const std::string & route) -> json {
            if (state.open_route) state.open_route(route);
            return {{"ok", true}, {"route", route}};
        };
        if (action == "show") {
            if (state.open_ui) state.open_ui();
            return {{"ok", true}};
        }
        if (action == "quick-ask") {
            if (state.quick_ask) state.quick_ask(false);
            return {{"ok", true}};
        }
        if (action == "new-chat") return open("/#/chat");
        if (action == "route") return open(asked["route"].get<std::string>());
        json request;
        if (action == "model") {
            std::lock_guard<std::mutex> lock(state.mutex);
            const auto id = canonical_model(state, asked.value("id", std::string()));
            const bool known = std::any_of(state.library.begin(), state.library.end(), [&](const json & row) { return row["id"] == id; });
            request = {{"kind", "model"}, {"id", id}, {"known", known}};
        } else if (action == "file" || action == "add") {
            auto path = native_path(asked.value("path", std::string()));
            if (!path.is_absolute()) throw std::runtime_error("Send the whole path of the file.");
            // Any part of a model that has more than one file stands for the model.
            static const std::regex part(R"((.*)-\d{5}(-of-\d{5}\.gguf))", std::regex::icase);
            std::smatch pieces;
            const std::string name = path.filename().u8string();
            if (std::regex_match(name, pieces, part)) {
                const auto first = path.parent_path() / std::filesystem::u8path(pieces[1].str() + "-00001" + pieces[2].str());
                std::error_code error;
                if (std::filesystem::is_regular_file(first, error)) path = first;
            }
            request = {{"kind", action == "add" ? "added" : "file"}, {"path", path.u8string()}};
            if (action == "add") {
                // Added here and not by the window: files that the user chose together come as one request each, and the window shows only the last.
                request["filename"] = path.filename().u8string();
                request["problem"] = file_problem(path);
                if (request["problem"].is_null()) {
                    try {
                        const auto found = add_models(path)[0]["path"];
                        std::lock_guard<std::mutex> lock(state.mutex);
                        for (const auto & row : state.library) if (row["path"] == found) request["id"] = row["id"];
                        append_log(state, "Added to the library from Windows: " + request["filename"].get<std::string>());
                    } catch (const std::exception & error) { request["problem"] = "unreadable"; request["error"] = error.what(); }
                }
            }
        } else throw std::runtime_error("Unknown request.");
        return open("/#/open/" + opened.put(std::move(request)));
    };
    server.Post("/api/open", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try { json_response(response, open_request(request.body.empty() ? json::object() : json::parse(request.body))); }
        catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // The window takes the request behind the token in its address, once.
    server.Post("/api/open/take", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            auto asked = opened.take(json::parse(request.body).value("token", std::string()));
            if (asked.is_null()) { json_response(response, {{"error", "This request was already opened."}}, 404); return; }
            if (asked["kind"] == "file") {
                const auto path = native_path(asked["path"].get<std::string>());
                asked["filename"] = path.filename().u8string();
                asked["problem"] = file_problem(path);
                if (asked["problem"].is_null()) {
                    try {
                        json model = sparkmoe::discover_models(path)[0];
                        asked["path"] = model["path"];
                        std::lock_guard<std::mutex> lock(state.mutex);
                        const auto known = std::find_if(state.library.begin(), state.library.end(), [&](const json & row) { return row["path"] == model["path"]; });
                        asked["known"] = known == state.library.end() ? json(nullptr) : (*known)["id"];
                        asked["model"] = std::move(model);
                    } catch (const std::exception & error) { asked["problem"] = "unreadable"; asked["error"] = error.what(); }
                }
            }
            json_response(response, asked);
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
    });
    // The events of the manager, the newest first. All filters are optional.
    server.Get("/api/logs/events", [&](const httplib::Request & request, httplib::Response & response) {
        if (!authorize(request, response)) return;
        try {
            sparkmoe::event_log::query filter;
            const auto level = request.get_param_value("level");
            if (!level.empty()) {
                const auto known = sparkmoe::log_level_from(level);
                if (!known) throw std::runtime_error("The level is error, warn, info, debug or trace.");
                filter.level = *known;
            }
            filter.component = request.get_param_value("component");
            filter.model = request.get_param_value("model");
            filter.request = request.get_param_value("rid");
            filter.text = request.get_param_value("text");
            if (request.has_param("limit")) filter.limit = std::clamp<size_t>(std::stoul(request.get_param_value("limit")), 1, 2000);
            json_response(response, state.log->read(filter));
        } catch (const std::exception & error) { json_response(response, {{"error", error.what()}}, 400); }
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
            state.log->flush();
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
        const auto rid = response.get_header_value("X-Request-Id");
        request.headers.erase("X-Request-Id");
        request.headers.emplace("X-Request-Id", rid);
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
                    if (auto row = state.requests->reattach(conversation_of(request.get_param_value("conv_id")))) options.observer = std::make_shared<request_follower>(state, std::move(row), std::string());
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
                unload_model(state, model, body.value("wait", false), body.value("stop", false));
                json_response(response, {{"success", true}});
                return;
            }
            bool background = false;
            // The model of a chat reads its own answer ahead. Another model would read it for nothing, so this work never goes to the background model.
            const bool prepares = lowercase(request.get_header_value("X-Spark-Work")) == "prepare";
            if (generation) {
                const bool alias = model == background_model_alias;
                if (alias) model.clear();
                background = alias || lowercase(request.get_header_value("X-Spark-Priority")) == "background";
                if (background && !prepares) model = background_target(state, model, request.body.size());
            }
            // The chat of the app loads a model only when the user asked for it, so its requests say that they must not.
            bool running_only = lowercase(request.get_header_value("X-Spark-Autoload")) == "never";
            {
                std::lock_guard<std::mutex> lock(state.mutex);
                // the background model is chosen in the settings for exactly this work, so it may load
                if (background && !prepares && !model.empty() && model == state.applied_router.background_model) running_only = false;
                if (model.empty()) model = state.application.value("default_model", "");
                if (model.empty() && state.library.size() == 1) model = state.library[0]["id"].get<std::string>();
                model = canonical_model(state, model);
            }
            require_chat_model(state, model);
            if (request.path == "/models/load") {
                // The user chose the second model of a comparison for itself, so it loads again with its full plan.
                bool compared;
                { std::lock_guard<std::mutex> lock(state.mutex); compared = state.pair.loaded && state.pair.second == model; }
                if (compared) end_pair(state);
                std::lock_guard<std::mutex> operation(state.operation_mutex);
                { std::lock_guard<std::mutex> lock(state.mutex); state.careful_models.erase(model); }
                // replace: the user agreed to stop the answers of the model that holds the slot
                const int64_t asked = now_ms();
                prepare_model(state, model, prepare_mode::apply, body.value("replace", false));
                state.notices->load_asked(model, asked);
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
                if (prepares && info.source.kind == "helper") info.source.kind = "prepare";
                if (grant && grant->connector) info.source = {"agent", grant->id, sparkmoe::connector_name(grant->id), false};
                else if (grant && info.source.kind != "agent") info.source = {"api", "", grant->name, false};
                else if (network && info.source.kind != "agent") info.source.kind = "api";
                info.source.network = network;
                info.protocol = request.path.find("/chat/") != std::string::npos ? "chat" : request.path.find("/messages") != std::string::npos ? "messages" :
                    request.path.find("/responses") != std::string::npos ? "responses" : "completion";
                info.model = model;
                info.conversation = conversation_of(request.get_header_value(background ? "X-Spark-Conversation" : "X-Conversation-Id").substr(0, 128));
                info.stream = options.stream;
                info.request_id = rid;
                log_event(state, log_level::debug, "gateway", "request.received", "A request for " + model, {{"rid", rid}, {"model", model}, {"api", info.protocol}, {"stream", info.stream},
                    {"client", info.source.name.empty() ? info.source.kind : info.source.name}, {"bytes", request.body.size()}});
                bool content;
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    content = content_logged_locked(state);
                }
                if (content) session_line(state, "Content of the request to " + model + ": " + single_line(body.dump(), 8000));
                follower = std::make_shared<request_follower>(state, state.requests->start(std::move(info)), model, content);
                options.observer = follower;
                state.requests_changed();
            }
            options.admit = [&state, model, running_only, admitted, follower](const std::function<bool()> & stopped) {
                auto lease = admit_request(state, model, running_only, stopped);
                admitted->store(true);
                share_processor(state);
                int port;
                { std::lock_guard<std::mutex> lock(state.mutex); port = state.applied_router.port; }
                if (follower) follower->admitted(port);
                return sparkmoe::admission{std::move(lease), port};
            };
            options.status = [&state, model, admitted]() { return wait_status(state, model, admitted->load()); };
            options.cut = [&state, model, arrived = now_ms()]() {
                std::lock_guard<std::mutex> lock(state.mutex);
                return sparkmoe::spark_error(stop_asked_locked(state, model, arrived) ? "SE-ENGINE-STOPPED" : "SE-ENGINE-CRASHED");
            };
            options.api = api;
            options.keepalive_seconds = state.keepalive_seconds;
            options.read_timeout_seconds = generation_timeout_seconds;
            httplib::Request forwarded = request;
            body["model"] = model;
            add_saved_settings(state, body, request.path, model);
            forwarded.body = body.dump();
            sparkmoe::proxy_request(forwarded, response, port, options);
        } catch (const sparkmoe::spark_error & error) {
            sparkmoe::send_api_error(response, api, error);
            log_event(state, log_level::warn, "gateway", "request.refused", "A request was refused: " + error.code, {{"rid", rid}, {"path", request.path}, {"status", response.status}, {"error", error.code}});
        } catch (const std::exception & error) {
            sparkmoe::send_api_error(response, api, sparkmoe::spark_error("SE-REQ-INVALID", std::string(error.what())));
            log_event(state, log_level::warn, "gateway", "request.refused", std::string("A request was refused: ") + error.what(), {{"rid", rid}, {"path", request.path}, {"status", response.status}, {"error", "SE-REQ-INVALID"}});
        }
    };
    // Every answer has the id of its request, also an error. The details of the log list all the requests.
    const auto follow_http = [&](httplib::Server & target) {
        target.set_pre_routing_handler([](const httplib::Request & request, httplib::Response & response) {
            response.set_header("X-Request-Id", request_id(request));
            return httplib::Server::HandlerResponse::Unhandled;
        });
        target.set_logger([&state](const httplib::Request & request, const httplib::Response & response) {
            const auto level = request.method == "GET" || request.method == "HEAD" ? log_level::trace : log_level::debug;
            if (!state.log->enabled(level)) return;
            // the address of a connection has its key
            const std::string path = request.path.rfind("/connect/", 0) == 0 ? "/connect/..." : request.path;
            log_event(state, level, "http", "http.request", request.method + " " + path + " " + std::to_string(response.status),
                {{"rid", response.get_header_value("X-Request-Id")}, {"method", request.method}, {"path", path}, {"status", response.status}});
        });
    };
    follow_http(server);
    auto refuse_key = [&](const httplib::Request & request, httplib::Response & response) {
        sparkmoe::send_api_error(response, sparkmoe::api_kind_for(request.path), sparkmoe::spark_error("SE-AUTH-INVALID-KEY"));
        response.set_header("WWW-Authenticate", "Bearer");
    };
    network_listener network([&](httplib::Server & other) {
        other.new_task_queue = []() { return new httplib::ThreadPool(4, 32); };
        other.set_payload_max_length(64 * 1024 * 1024);
        follow_http(other);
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
        if (request.method == "GET" && sparkmoe::serve_spark_ui(request, response)) return;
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

    // With no models the UI opens its setup wizard by itself.
    const std::string initial_route = "/";
    state.native_window = [&]() { return desktop.native_handle(); };
    // True when the window still starts. It opens at the route then.
    auto waits_for_window = [&](const std::string & route) {
        std::lock_guard<std::mutex> lock(start_mutex);
        if (window_starting && !route.empty()) start_route = route;
        // The window can be there before its page, also closed to the notification area or behind other windows.
        if (window_starting) desktop.show();
        return window_starting;
    };
    state.open_ui = [&]() { if (!waits_for_window("") && (!desktop_ready || !desktop.show())) open_browser(manager_port(), initial_route); };
    state.open_route = [&](const std::string & route) { if (!waits_for_window(route) && (!desktop_ready || !desktop.show_page(route))) open_browser(manager_port(), route); };
    state.quick_ask = [&](bool toggle) {
        const std::string route = "/#/quick";
        std::lock_guard<std::mutex> lock(quick_mutex);
        if (quick_ended || quick_starting) return;
        if (toggle ? quick_window.toggle() : quick_window.show()) return;
        if (std::getenv("SPARKMOE_NO_BROWSER")) return;
        if (std::getenv("SPARKMOE_BROWSER_ONLY")) { open_browser(manager_port(), route); return; }
        if (quick_thread.joinable()) quick_thread.join();
        quick_starting = true;
        quick_thread = std::thread([&, route]() {
            sparkmoe::desktop_window::options options;
            options.quick = true;
            options.url = "http://127.0.0.1:" + std::to_string(manager_port()) + route;
            options.user_data_directory = state.data_directory / "WebView2";
            options.open_main = [&](const std::string & place) { state.open_route(place); };
            options.log = [&](const std::string & message) { append_log(state, "Quick question: " + message); };
            const bool started = quick_window.start(std::move(options));
            {
                std::lock_guard<std::mutex> ready(quick_mutex);
                quick_starting = false;
                if (started || quick_ended) return;
            }
            open_browser(manager_port(), route);
        });
    };
    if (!server.bind_to_port("127.0.0.1", manager_port())) {
        append_log(state, "The Spark Edge application port is already in use.");
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_router_locked(state);
        return 1;
    }
    save_endpoint(state);
    if (state.access->network()) start_network();
    // a port from the environment is for this run only, so the other programs keep the saved one
    if (!environment_manager_port()) refresh_connections();
#if defined(_WIN32)
    notification_area tray(state, server, app_id);
    const bool tray_enabled = std::getenv("SPARKMOE_NO_TRAY") == nullptr;
    const bool tray_ready = tray_enabled && tray.start();
    if (tray_enabled) append_log(state, tray_ready ? "Notification area icon ready" : "Notification area icon unavailable");
    if (tray_ready) state.hotkey_changed = [&]() { tray.refresh_hotkey(); };
    if (tray_enabled) {
        std::lock_guard<std::mutex> lock(tray_notice_mutex);
        tray_notice = [&]() {
            if (state.hebrew) tray.notify(L"Spark Edge \u05de\u05de\u05e9\u05d9\u05da \u05dc\u05e4\u05e2\u05d5\u05dc",
                L"\u05d4\u05de\u05d5\u05d3\u05dc\u05d9\u05dd \u05d5\u05d4\u05e1\u05d5\u05db\u05e0\u05d9\u05dd \u05de\u05de\u05e9\u05d9\u05db\u05d9\u05dd \u05dc\u05e2\u05d1\u05d5\u05d3. "
                L"\u05dc\u05e4\u05ea\u05d9\u05d7\u05d4: \u05dc\u05d7\u05d9\u05e6\u05d4 \u05e2\u05dc \u05d4\u05e1\u05de\u05dc \u05dc\u05d9\u05d3 \u05d4\u05e9\u05e2\u05d5\u05df. "
                L"\u05dc\u05d9\u05e6\u05d9\u05d0\u05d4: \u05dc\u05d7\u05d9\u05e6\u05d4 \u05d9\u05de\u05e0\u05d9\u05ea \u05e2\u05dc\u05d9\u05d5, \u05d5\u05d0\u05d6 \u05d9\u05e6\u05d9\u05d0\u05d4.");
            else tray.notify(L"Spark Edge keeps running", L"Models and agents keep working. To open it, click its icon next to the clock. To exit, right-click the icon and choose Exit.");
        };
        if (tray_notice_due) tray_notice();
    }
#endif
    std::thread window_thread([&]() {
        if (std::getenv("SPARKMOE_NO_BROWSER")) return;
        for (int attempt = 0; attempt < 100 && !server.is_running(); ++attempt) std::this_thread::sleep_for(std::chrono::milliseconds(25));
        if (!server.is_running()) return;
        serving = true;
        if (exit_early) { stop_http_server(state, server); return; }
        try { if (launched["action"] != "show") open_request(launched); }
        catch (const std::exception & error) { append_log(state, std::string("The request of Windows failed: ") + error.what()); }
        const auto next_route = [&]() {
            std::lock_guard<std::mutex> lock(start_mutex);
            return std::exchange(start_route, std::string());
        };
        const auto first_route = next_route();
        desktop_ready = shows_window && desktop.open("http://127.0.0.1:" + std::to_string(manager_port()) + (first_route.empty() ? initial_route : first_route));
        {
            std::lock_guard<std::mutex> lock(start_mutex);
            window_starting = false;
        }
        // An exit while the window started is no reason for a browser.
        if (state.next_manager_port < 0) return;
        const auto route = next_route();
        if (!desktop_ready) open_browser(manager_port(), !route.empty() ? route : first_route.empty() ? initial_route : first_route);
        else if (!route.empty()) state.open_route(route);
    });
    // Jobs of the day: the backup of the conversations, the check for a new version, and the deletion of old logs and of
    // conversations that are in the recycle bin for too long.
    std::mutex maintenance_mutex;
    std::condition_variable maintenance_signal;
    bool maintenance_due = true;
    bool stop_maintenance = false;
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.maintenance_wakeup = [&]() {
            {
                std::lock_guard<std::mutex> lock(maintenance_mutex);
                maintenance_due = true;
            }
            maintenance_signal.notify_one();
        };
    }
    std::thread maintenance([&]() {
        constexpr int64_t day_ms = 24 * 60 * 60 * 1000;
        // Tests and offline builds turn the automatic check off. The button in the settings still works.
        const bool automatic_updates = std::getenv("SPARKMOE_NO_UPDATE_CHECK") == nullptr;
        const auto started = std::chrono::steady_clock::now();
        // The start of the application cleaned the recycle bin already.
        int64_t trash_cleaned = now_ms();
        std::unique_lock<std::mutex> wait(maintenance_mutex);
        while (true) {
            maintenance_signal.wait_for(wait, std::chrono::minutes(10), [&]() { return stop_maintenance || maintenance_due; });
            if (stop_maintenance) break;
            maintenance_due = false;
            wait.unlock();
            try {
                remove_old_logs(state);
                if (now_ms() - trash_cleaned >= day_ms) {
                    clean_recycle_bin(state, conversations);
                    trash_cleaned = now_ms();
                } else {
                    // A copy that failed at the start, as the drive was full, is made when it can be.
                    keep_first_copy(state, conversations);
                }
                bool backup, update;
                {
                    std::lock_guard<std::mutex> lock(state.mutex);
                    const auto now = now_ms();
                    backup = state.application.value("backup_enabled", false) && !state.application.value("backup_directory", std::string()).empty() &&
                        now - state.maintenance["backup"].value("last_ms", int64_t(0)) >= day_ms;
                    // The first check waits a few minutes, so the start of the application stays quick.
                    update = automatic_updates && state.application.value("update_check", true) &&
                        now - state.maintenance["update"].value("checked_ms", int64_t(0)) >= day_ms &&
                        std::chrono::steady_clock::now() - started >= std::chrono::minutes(2);
                }
                if (backup) run_backup(state, conversations, prompts, projects, sampling);
                if (update) check_for_update(state);
            } catch (const std::exception & error) {
                log_event(state, log_level::warn, "manager", "job.failed", std::string("A daily job failed: ") + error.what());
            }
            wait.lock();
        }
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
        unsigned prune_tick = 0;
        // Hugging Face is asked about new models a moment after the start, so the application opens first. Tests turn it off.
        const bool search_parts = std::getenv("SPARKMOE_NO_UPDATE_CHECK") == nullptr;
        const auto started = std::chrono::steady_clock::now();
        std::optional<uint64_t> searched_catalog;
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
                    // a model file deleted anywhere, also outside the model folders, every few seconds and once at the start
                    if (prune_tick++ % 5 == 0) prune_missing_models(state);
                    publish_model_directory(state);
                    last_error.clear();
                }
                previous = std::move(files);
                save_model_times(state);
#if defined(_WIN32)
                apply_power_policy(state);
#endif
                // it unloads a model, which takes this lock for itself
                if (operation.owns_lock()) operation.unlock();
                watch_pair(state);
                // Measure one model per tick while no request runs, so model settings show measured plans before the first load.
                uint64_t revision;
                { std::lock_guard<std::mutex> lock(state.mutex); revision = state.revision; }
                if (state.active_requests == 0 && revision != measured_revision && !measure_next_model(state)) measured_revision = revision;
                if (!downloads.connected()) searched_catalog.reset();
                else if (search_parts && std::chrono::steady_clock::now() - started >= std::chrono::seconds(8)) {
                    uint64_t catalog;
                    { std::lock_guard<std::mutex> lock(state.mutex); catalog = state.catalog_revision; }
                    const auto retry = state.parts->retry_at();
                    if (searched_catalog != catalog || (retry && retry * 1000 <= now_ms())) {
                        searched_catalog = catalog;
                        state.parts->search(models_to_search());
                    }
                }
            } catch (const std::exception & error) {
                if (last_error != error.what()) log_event(state, log_level::warn, "model", "library.scan_failed", std::string("Model folder refresh failed: ") + error.what());
                last_error = error.what();
            }
            wait.lock();
        }
    });
#if defined(_WIN32)
    // Tells what ended while the user worked in another program, and keeps the taskbar button and its menu up to date.
    std::mutex shell_mutex;
    std::condition_variable shell_wakeup;
    bool stop_shell = false;
    std::thread shell_watcher([&]() {
        if (!tray_ready || FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return;
        {
            sparkmoe::taskbar_bar bar;
            std::vector<sparkmoe::jump_item> recent_shown;
            int language_shown = -1;
            std::string last_error;
            std::unique_lock<std::mutex> wait(shell_mutex);
            while (!shell_wakeup.wait_for(wait, std::chrono::seconds(1), [&]() { return stop_shell; })) {
                wait.unlock();
                try {
                    const bool loads = state.notices->waits_for_load() || state.load_times->active();
                    const json models = loads ? public_models(state, true)["data"] : json::array();
                    const json jobs = downloads.dispatch("list", json::object())["jobs"];
                    const auto news = state.notices->update(models, jobs, state.requests->list(200)["requests"], now_ms());
                    bar.show(desktop.native_handle(), sparkmoe::progress_of(models, jobs));
                    const bool hebrew = state.hebrew;
                    std::vector<sparkmoe::jump_item> recent;
                    bool notify;
                    {
                        std::lock_guard<std::mutex> lock(state.mutex);
                        notify = state.application.value("notifications", true);
                        for (const auto & id : state.application["recent_models"]) {
                            const auto row = std::find_if(state.library.begin(), state.library.end(), [&](const json & model) { return model["id"] == id; });
                            if (row == state.library.end() || recent.size() == 5) continue;
                            recent.push_back({utf8_to_wide(row->value("display_name", id.get<std::string>())), L"--model " + quote_windows_arg(utf8_to_wide(id.get<std::string>()))});
                        }
                    }
                    if (recent != recent_shown || language_shown != int(hebrew)) {
                        const std::vector<sparkmoe::jump_item> tasks = {{hebrew ? L"שיחה חדשה" : L"New chat", L"--new-chat"}, {hebrew ? L"שאלה מהירה" : L"Quick question", L"--quick-ask"}};
                        if (!sparkmoe::write_jump_list(app_id, hebrew ? L"מודלים אחרונים" : L"Recent models", recent, tasks)) append_log(state, "Cannot write the menu of the taskbar button");
                        recent_shown = std::move(recent);
                        language_shown = int(hebrew);
                    }
                    // A user who looks at Spark Edge sees it there.
                    DWORD front = 0;
                    GetWindowThreadProcessId(GetForegroundWindow(), &front);
                    if (notify && front != GetCurrentProcessId()) {
                        for (const auto & item : news) {
                            const auto [title, text] = sparkmoe::notice_text(item, hebrew);
                            tray.notify(utf8_to_wide(title), utf8_to_wide(text), item.route);
                        }
                    }
                    last_error.clear();
                } catch (const std::exception & error) {
                    if (last_error != error.what()) append_log(state, std::string("Windows notices failed: ") + error.what());
                    last_error = error.what();
                }
                wait.lock();
            }
        }
        CoUninitialize();
    });
#endif
    // Starts the model server and the models again after a crash. The exit stops it first, so it never starts them then.
    std::mutex supervisor_mutex;
    std::condition_variable supervisor_wakeup;
    bool stop_supervisor = false;
    std::thread supervisor([&]() {
        engine_watch watch;
        std::string last_error;
        std::unique_lock<std::mutex> wait(supervisor_mutex);
        while (!supervisor_wakeup.wait_for(wait, std::chrono::milliseconds(500), [&]() { return stop_supervisor; })) {
            wait.unlock();
            try {
                watch_engine(state, watch);
                last_error.clear();
            } catch (const std::exception & error) {
                if (last_error != error.what()) log_event(state, log_level::warn, "engine", "engine.check_failed", std::string("The check of the model server failed: ") + error.what());
                last_error = error.what();
            }
            wait.lock();
        }
    });
    bool stop_restorer = false;
    std::thread model_restorer([&]() {
        std::unique_lock<std::mutex> lock(state.mutex);
        while (true) {
            state.restore_wakeup.wait(lock, [&]() { return stop_restorer || state.restore_pending; });
            if (stop_restorer) break;
            const auto models = std::move(state.restore_models);
            state.restore_models.clear();
            state.restore_left = models;
            state.restore_pending = false;
            const auto generation = state.restore_generation;
            lock.unlock();
            restore_models(state, models, generation);
            lock.lock();
        }
    });
    // Reads the live state once a second, and more often while a model loads, while a window listens on /api/events.
    std::thread event_publisher([&]() {
        std::map<std::string, engine_sample> samples;
        std::string last_error;
        int unwatched = 0;
        int quick = 0;
        std::unique_lock<std::mutex> wait(publisher_mutex);
        while (true) {
            // A loading model is read more often, so its bar moves smoothly.
            const auto pause = std::chrono::milliseconds(state.load_times->active() ? 250 : 1000);
            publisher_wakeup.wait_for(wait, pause, [&]() { return stop_publisher || publish_now; });
            if (stop_publisher) break;
            const bool asked = publish_now;
            publish_now = false;
            // Between the full readings only the models are read. The speeds and the charts need steps of one second.
            quick = !asked && state.load_times->active() ? (quick + 1) % 4 : 0;
            if (quick != 0) {
                if (events.subscribers() == 0) continue;
                wait.unlock();
                try { publish_models(state, events); } catch (const std::exception &) {}
                wait.lock();
                continue;
            }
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
                events.publish("prompts", {{"revision", prompts.revision()}});
                events.publish("projects", {{"revision", projects.revision()}});
                events.publish("sampling", {{"revision", sampling.revision()}});
                events.publish("mcp", mcp_servers->list());
                events.publish("voice", voice.status());
                events.publish("access", access_json());
                last_error.clear();
            } catch (const std::exception & error) {
                if (last_error != error.what()) log_event(state, log_level::warn, "manager", "events.failed", std::string("Live events failed: ") + error.what());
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
        refresh_connections();
        if (state.access->network()) start_network();
        desktop.move_to_port(next_port);
    }
    {
        std::lock_guard<std::mutex> lock(supervisor_mutex);
        stop_supervisor = true;
    }
    supervisor_wakeup.notify_one();
    supervisor.join();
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
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_restorer = true;
        ++state.restore_generation;
    }
    state.restore_wakeup.notify_all();
    model_restorer.join();
    {
        std::lock_guard<std::mutex> lock(maintenance_mutex);
        stop_maintenance = true;
    }
    maintenance_signal.notify_one();
    maintenance.join();
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        state.maintenance_wakeup = nullptr;
    }
#if defined(_WIN32)
    {
        std::lock_guard<std::mutex> lock(shell_mutex);
        stop_shell = true;
    }
    shell_wakeup.notify_one();
    shell_watcher.join();
#endif
    if (window_thread.joinable()) window_thread.join();
    close_quick(true);
    desktop.stop();
#if defined(_WIN32)
    if (tray_enabled) tray.stop();
#endif
    save_conversations_before_stop(state);
    save_model_times(state);
    {
        std::lock_guard<std::mutex> lock(state.mutex);
        stop_router_locked(state);
    }
    return ok ? 0 : 1;
}

} // namespace

#if defined(_WIN32)
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    std::wstring app_id = L"SparkMoE.Desktop";
    std::wstring mutex_name = L"Local\\SparkMoEManager";
    if (manager_port() != default_manager_port) {
        mutex_name += L"-" + std::to_wstring(manager_port());
    }
    // a folder of its own for the settings is a Spark Edge of its own, as in the tests
    if (const wchar_t * data = _wgetenv(L"SPARKMOE_DATA_DIR"); data && *data) {
        const auto own = L"-" + std::to_wstring(std::hash<std::wstring>{}(data));
        mutex_name += own;
        app_id += own;
    }
    SetCurrentProcessExplicitAppUserModelID(app_id.c_str());
    int count = 0;
    std::vector<std::string> arguments;
    if (wchar_t ** values = CommandLineToArgvW(GetCommandLineW(), &count)) {
        for (int index = 1; index < count; ++index) arguments.push_back(wide_to_utf8(values[index]));
        LocalFree(values);
    }
    json request = sparkmoe::launch_request(arguments);
    if (request.contains("path")) {
        // The other process has another current folder.
        std::error_code error;
        const auto path = std::filesystem::absolute(native_path(request["path"].get<std::string>()), error);
        if (!error) request["path"] = path.u8string();
    }
    HANDLE instance = CreateMutexW(nullptr, TRUE, mutex_name.c_str());
    if (!instance) {
        return 1;
    }
    if (GetLastError() == ERROR_ALREADY_EXISTS) {
        CloseHandle(instance);
        // This process has the right to bring a window to the front, as the user started it. The running one gets it.
        AllowSetForegroundWindow(ASFW_ANY);
        const auto body = request.dump(-1, ' ', false, json::error_handler_t::replace);
        // The running one may still start, and then nothing listens yet.
        for (int attempt = 0; attempt < 30; ++attempt) {
            httplib::Client client("127.0.0.1", running_manager_port());
            client.set_connection_timeout(0, 500000);
            client.set_read_timeout(60);
            const auto answer = client.Post("/api/open", body, "application/json");
            if (answer || answer.error() != httplib::Error::Connection) break;
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
        }
        return 0;
    }
    const int result = run_manager(std::move(request), app_id);
    ReleaseMutex(instance);
    CloseHandle(instance);
    return result;
}
#else
int main() {
    return run_manager();
}
#endif
