// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "connections.h"
#include "child-process.h"
#include "model-library.h"

#include <algorithm>
#include <cwctype>
#include <chrono>
#include <cctype>
#include <condition_variable>
#include <cstdlib>
#include <fstream>
#include <map>
#include <mutex>
#include <random>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <tlhelp32.h>
#include <appmodel.h>
#include <shobjidl.h>
#include <wrl/client.h>
#else
#include <unistd.h>
#endif

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;
std::mutex connections_mutex;

std::string path_text(const fs::path & path) { return path.u8string(); }
fs::path path_native(const std::string & path) { return fs::u8path(path); }

std::string env(const char * name) {
#if defined(_WIN32)
    const auto key = path_native(name).wstring();
    const DWORD size = GetEnvironmentVariableW(key.c_str(), nullptr, 0);
    if (!size) { return {}; }
    std::wstring value(size, L'\0');
    const DWORD count = GetEnvironmentVariableW(key.c_str(), value.data(), size);
    value.resize(count);
    return path_text(fs::path(value));
#else
    const char * value = std::getenv(name);
    return value ? value : "";
#endif
}

bool safe_id(const std::string & value) {
    return !value.empty() && value.size() <= 128 && std::all_of(value.begin(), value.end(), [](unsigned char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_';
    });
}

bool safe_model_id(const std::string & value) {
    if (value.empty() || value.size() > 128 || value.front() == '.') { return false; }
    auto normalized = value;
    std::replace(normalized.begin(), normalized.end(), '.', '-');
    return safe_id(normalized);
}

int64_t context_length(const json & model) {
    const auto found = model.find("context_length");
    return found != model.end() && found->is_number_integer() ? std::max<int64_t>(0, found->get<int64_t>()) : 0;
}

// How long agents wait for a stream that sends no event, such as while a large model loads: 30 minutes.
constexpr const char * stream_wait_ms = "1800000";

void check_text(const std::string & value, const char * name, size_t max_size = 4096) {
    if (value.size() > max_size || value.find_first_of(std::string("\0\r\n", 3)) != std::string::npos) {
        throw std::runtime_error(std::string("Invalid ") + name);
    }
}

void no_links(const fs::path & path) {
    fs::path current;
    for (const auto & part : fs::absolute(path).lexically_normal()) {
        current /= part;
#if defined(_WIN32)
        const DWORD attributes = GetFileAttributesW(current.c_str());
        if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
            throw std::runtime_error("Connection storage cannot contain a junction or symbolic link");
        }
#else
        std::error_code error;
        if (fs::is_symlink(fs::symlink_status(current, error))) {
            throw std::runtime_error("Connection storage cannot contain a symbolic link");
        }
#endif
    }
}

fs::path storage_root(const connection_context & context) {
    if (context.data_directory.empty()) { throw std::runtime_error("Connection data directory is missing"); }
    const auto root = fs::absolute(context.data_directory / "connections").lexically_normal();
    no_links(root);
    return root;
}

void write_file(const fs::path & path, const std::string & contents) {
    no_links(path);
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    out.write(contents.data(), static_cast<std::streamsize>(contents.size()));
    out.close();
    if (!out) { throw std::runtime_error("Cannot write connection file: " + path_text(path)); }
}

json read_json(const fs::path & path) {
    no_links(path);
    if (!fs::is_regular_file(path) || fs::file_size(path) > 1024 * 1024) {
        throw std::runtime_error("Connection record is missing or too large");
    }
    std::ifstream input(path, std::ios::binary);
    return json::parse(input);
}

std::string unique_suffix() {
    std::random_device source;
    std::ostringstream result;
    result << std::hex << std::chrono::system_clock::now().time_since_epoch().count() << '-' << source();
    return result.str();
}

fs::path find_program(const std::string & name) {
    std::vector<fs::path> directories;
    std::stringstream paths(env("PATH"));
    std::string item;
#if defined(_WIN32)
    constexpr char separator = ';';
#else
    constexpr char separator = ':';
#endif
    while (std::getline(paths, item, separator)) {
        if (item.size() >= 2 && item.front() == '"' && item.back() == '"') { item = item.substr(1, item.size() - 2); }
        const auto path = path_native(item);
        if (path.is_absolute()) { directories.push_back(path); }
    }
#if defined(_WIN32)
    const auto home = path_native(env("USERPROFILE"));
    if (!home.empty()) {
        directories.push_back(home / ".local" / "bin");
        directories.push_back(home / ".opencode" / "bin");
    }
    const auto local = path_native(env("LOCALAPPDATA"));
    if (name == "codex" && local.is_absolute()) directories.push_back(local / "Programs" / "OpenAI" / "Codex" / "bin");
    const std::vector<std::string> suffixes = {".exe", ".cmd"};
#else
    const std::vector<std::string> suffixes = {""};
#endif
    // folder by folder, as Windows does: an earlier folder wins over a better suffix in a later one
    for (const auto & directory : directories) {
        for (const auto & suffix : suffixes) {
            const auto candidate = directory / (name + suffix);
            std::error_code error;
            if (fs::is_regular_file(candidate, error)) {
#if !defined(_WIN32)
                if (access(candidate.c_str(), X_OK) != 0) { continue; }
#endif
                return candidate;
            }
        }
    }
    return {};
}

#if defined(_WIN32)
std::wstring quote_argument(const std::wstring & value) {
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

std::wstring command_line(const fs::path & executable, const std::vector<std::string> & arguments) {
    std::wstring result = quote_argument(executable.wstring());
    for (const auto & argument : arguments) { result += L' ' + quote_argument(path_native(argument).wstring()); }
    return result;
}

std::string program_version(const fs::path & executable) {
    DWORD ignored = 0;
    const DWORD size = GetFileVersionInfoSizeW(executable.c_str(), &ignored);
    if (!size || size > 1024 * 1024) return {};
    std::vector<unsigned char> data(size);
    if (!GetFileVersionInfoW(executable.c_str(), 0, size, data.data())) return {};
    void * value = nullptr;
    UINT length = 0;
    if (!VerQueryValueW(data.data(), L"\\", &value, &length) || length < sizeof(VS_FIXEDFILEINFO)) return {};
    const auto & version = *static_cast<const VS_FIXEDFILEINFO *>(value);
    if (!version.dwProductVersionMS && !version.dwProductVersionLS) return {};
    return std::to_string(HIWORD(version.dwProductVersionMS)) + "." + std::to_string(LOWORD(version.dwProductVersionMS)) +
        "." + std::to_string(HIWORD(version.dwProductVersionLS)) + "." + std::to_string(LOWORD(version.dwProductVersionLS));
}

// The version number that a command line program prints for --version, such as 0.160.0 for "codex-cli 0.160.0".
// The answer is kept until the file changes. Without ask, only a kept answer is given and nothing runs.
std::string command_version(const fs::path & executable, bool ask) {
    static std::mutex cache_mutex;
    static std::map<fs::path, std::pair<fs::file_time_type, std::string>> cache;
    std::lock_guard<std::mutex> lock(cache_mutex);
    std::error_code error;
    const auto modified = fs::last_write_time(executable, error);
    if (error) { return {}; }
    const auto cached = cache.find(executable);
    if (cached != cache.end() && cached->second.first == modified) { return cached->second.second; }
    if (!ask) { return {}; }
    std::mutex output_mutex;
    std::condition_variable ended;
    std::string output, errors;
    bool done = false;
    try {
        child_process::options options;
        options.arguments = {path_text(executable), "--version"};
        options.directory = executable.parent_path();
        options.on_output = [&](std::string && line) {
            std::lock_guard<std::mutex> guard(output_mutex);
            if (output.empty()) { output = std::move(line); }
        };
        options.on_error = [&](std::string && line) {
            std::lock_guard<std::mutex> guard(output_mutex);
            if (errors.empty()) { errors = std::move(line); }
        };
        options.on_end = [&]() {
            std::lock_guard<std::mutex> guard(output_mutex);
            done = true;
            ended.notify_all();
        };
        child_process program(std::move(options));
        std::unique_lock<std::mutex> wait(output_mutex);
        ended.wait_for(wait, std::chrono::seconds(2), [&]() { return done; });
    } catch (const std::exception &) {}
    static const std::regex number(R"(\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?)");
    std::smatch match;
    std::string version;
    if (std::regex_search(output, match, number) || std::regex_search(errors, match, number)) { version = match.str(); }
    cache[executable] = {modified, version};
    return version;
}
#else
std::string program_version(const fs::path &) { return {}; }
std::string command_version(const fs::path &, bool) { return {}; }
#endif

// An installed program, and how Spark Edge starts it.
struct program {
    fs::path path;                    // what is installed: a native program or an npm launcher
    fs::path executable;              // what runs; empty when Spark Edge cannot start it
    std::vector<std::string> prefix;  // arguments before all others, such as the script that node runs
    std::string version;
};

// The version of the npm package that has this file.
std::string package_version(const fs::path & file) {
    for (auto folder = file.parent_path(); !folder.empty() && folder.filename() != "node_modules" && folder != folder.parent_path(); folder = folder.parent_path()) {
        std::error_code error;
        if (!fs::is_regular_file(folder / "package.json", error)) { continue; }
        std::ifstream input(folder / "package.json", std::ios::binary);
        const auto package = json::parse(input, nullptr, false);
        if (package.is_object() && package.contains("version") && package["version"].is_string()) { return package["version"].get<std::string>(); }
    }
    return {};
}

program installed_program(const fs::path & path) {
    program result;
    result.path = path;
    if (path.empty()) { return result; }
#if defined(_WIN32)
    if (path.extension() == ".exe") {
        result.executable = path;
        result.version = program_version(path);
        return result;
    }
    // An npm launcher (.cmd) runs a native program, or a script with node. Spark Edge runs the same file itself, because cmd.exe changes special characters in arguments.
    std::error_code error;
    if (fs::file_size(path, error) > 64 * 1024 || error) { return result; }
    std::ifstream input(path, std::ios::binary);
    const std::string text((std::istreambuf_iterator<char>(input)), {});
    static const std::regex target(R"re("%(?:~dp0|dp0%)\\?([^"%]+)"\s+%\*)re");
    std::smatch match;
    if (!std::regex_search(text, match, target)) { return result; }
    const auto file = (path.parent_path() / path_native(match[1].str())).lexically_normal();
    if (!fs::is_regular_file(file, error)) { return {}; }
    result.version = package_version(file);
    if (file.extension() == ".exe") {
        result.executable = file;
        if (result.version.empty()) { result.version = program_version(file); }
        return result;
    }
    auto node = path.parent_path() / "node.exe";
    if (!fs::is_regular_file(node, error)) { node = find_program("node"); }
    if (node.extension() == ".exe") {
        result.executable = node;
        result.prefix = {path_text(file)};
    }
#endif
    return result;
}

// A program found in PATH. A native one says its own version: its file properties can lack it or add a fourth number.
program path_program(const std::string & name, bool ask_version) {
    auto result = installed_program(find_program(name));
    if (result.path.extension() == ".exe") {
        if (auto version = command_version(result.path, ask_version); !version.empty()) { result.version = std::move(version); }
    }
    return result;
}

// SmartiAI for Windows installs for the user or for the whole computer.
program smartiai_program() {
    program result;
    for (const auto & folder : {path_native(env("LOCALAPPDATA")) / "Programs", path_native(env("ProgramFiles"))}) {
        std::error_code error;
        const auto file = folder / "SmartiAI" / "SmartiAI.exe";
        if (!folder.is_absolute() || !fs::is_regular_file(file, error)) { continue; }
        result.path = result.executable = file;
        std::ifstream input(file.parent_path() / "release_manifest.json", std::ios::binary);
        std::string text((std::istreambuf_iterator<char>(input)), {});
        if (text.rfind("\xEF\xBB\xBF", 0) == 0) { text.erase(0, 3); }
        const auto manifest = json::parse(text, nullptr, false);
        if (manifest.is_object() && manifest.contains("version") && manifest["version"].is_string()) { result.version = manifest["version"].get<std::string>(); }
        break;
    }
    return result;
}

// Continue is an extension of a code editor, which keeps it in a folder with its version in the name.
json editor_extension(const std::string & extension) {
    const auto home = path_native(env("USERPROFILE"));
    const std::pair<const char *, const char *> editors[] = {{".vscode", "VS Code"}, {".vscode-insiders", "VS Code Insiders"}, {".cursor", "Cursor"}};
    for (const auto & editor : editors) {
        std::error_code error;
        if (!home.is_absolute()) { break; }
        for (fs::directory_iterator it(home / editor.first / "extensions", error), end; !error && it != end; it.increment(error)) {
            const auto name = path_text(it->path().filename());
            const auto prefix = extension + "-";
            if (name.rfind(prefix, 0) != 0) { continue; }
            const auto file = it->path() / "package.json";
            if (!fs::is_regular_file(file, error)) { error.clear(); continue; }
            std::ifstream input(file, std::ios::binary);
            const auto package = json::parse(input, nullptr, false);
            if (!package.is_object() || !package.contains("version") || !package["version"].is_string()) continue;
            const auto publisher = package.value("publisher", json());
            const auto id = package.value("name", json());
            if (!publisher.is_string() || !id.is_string()) continue;
            auto identity = publisher.get<std::string>() + "." + id.get<std::string>();
            std::transform(identity.begin(), identity.end(), identity.begin(), [](unsigned char c) { return std::tolower(c); });
            if (identity != extension) continue;
            return {{"host", editor.second}, {"version", package["version"]}, {"path", path_text(it->path())}};
        }
    }
    return nullptr;
}

struct desktop_installation {
    fs::path path;
    std::string version;
    std::string source;
};

#if defined(_WIN32)
std::vector<desktop_installation> registered_packages(const wchar_t * family, bool & complete) {
    UINT32 count = 0, length = 0;
    const auto status = GetPackagesByPackageFamily(family, &count, nullptr, &length, nullptr);
    if (status == ERROR_SUCCESS) return {};
    if (status != ERROR_INSUFFICIENT_BUFFER || count > 128 || length > 65536) { complete = false; return {}; }
    std::vector<PWSTR> names(count);
    std::vector<wchar_t> buffer(length);
    if (GetPackagesByPackageFamily(family, &count, names.data(), &length, buffer.data()) != ERROR_SUCCESS) {
        complete = false;
        return {};
    }
    std::vector<desktop_installation> installs;
    for (UINT32 i = 0; i < count; ++i) {
        const std::wstring name(names[i]);
        const auto start = name.find(L'_');
        const auto end = name.find(L'_', start + 1);
        if (start == std::wstring::npos || end == std::wstring::npos) continue;
        installs.push_back({{}, fs::path(name.substr(start + 1, end - start - 1)).u8string(), "package"});
    }
    return installs;
}

std::wstring registry_text(HKEY root, const std::wstring & key, const wchar_t * name, DWORD flags) {
    wchar_t buffer[4096];
    DWORD size = sizeof(buffer);
    if (RegGetValueW(root, key.c_str(), name, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | flags, nullptr, buffer, &size) != ERROR_SUCCESS) return {};
    return buffer;
}

std::wstring lower(std::wstring value) {
    std::transform(value.begin(), value.end(), value.begin(), [](wchar_t c) { return std::towlower(c); });
    return value;
}

std::vector<desktop_installation> desktop_files(const wchar_t * product, const wchar_t * executable, const fs::path & relative, bool & complete) {
    std::vector<desktop_installation> installs;
    const auto add = [&](fs::path file, const char * source, std::string version = {}) {
        std::error_code error;
        if (!file.is_absolute() || lower(file.filename().wstring()) != lower(executable) || !fs::is_regular_file(file, error)) return;
        file = fs::weakly_canonical(file, error);
        if (error || std::any_of(installs.begin(), installs.end(), [&](const auto & install) { return lower(install.path.wstring()) == lower(file.wstring()); })) return;
        if (version.empty()) version = program_version(file);
        installs.push_back({std::move(file), std::move(version), source});
    };
    const auto path_value = [](std::wstring text) {
        if (text.empty()) return fs::path{};
        if (text.front() == L'"') {
            const auto end = text.find(L'"', 1);
            if (end != std::wstring::npos) text = text.substr(1, end - 1);
        } else if (const auto comma = text.rfind(L','); comma != std::wstring::npos) {
            text.resize(comma);
        }
        return fs::path(text);
    };
    const std::wstring uninstall = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    for (const auto hive : {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}) {
        for (const auto view : {KEY_WOW64_64KEY, KEY_WOW64_32KEY}) {
            HKEY key = nullptr;
            const auto opened = RegOpenKeyExW(hive, uninstall.c_str(), 0, KEY_READ | view, &key);
            if (opened != ERROR_SUCCESS) {
                if (opened != ERROR_FILE_NOT_FOUND && opened != ERROR_PATH_NOT_FOUND) complete = false;
                continue;
            }
            const DWORD flags = view == KEY_WOW64_64KEY ? RRF_SUBKEY_WOW6464KEY : RRF_SUBKEY_WOW6432KEY;
            for (DWORD i = 0;; ++i) {
                wchar_t name[256];
                DWORD length = static_cast<DWORD>(std::size(name));
                const auto status = RegEnumKeyExW(key, i, name, &length, nullptr, nullptr, nullptr, nullptr);
                if (status == ERROR_NO_MORE_ITEMS) break;
                if (status != ERROR_SUCCESS) { complete = false; break; }
                const std::wstring entry = uninstall + L"\\" + name;
                const auto title = lower(registry_text(hive, entry, L"DisplayName", flags));
                const auto expected = lower(product);
                if (title != expected && title.rfind(expected + L" ", 0) != 0) continue;
                const auto version = fs::path(registry_text(hive, entry, L"DisplayVersion", flags)).u8string();
                add(path_value(registry_text(hive, entry, L"DisplayIcon", flags)), "uninstall", version);
                add(path_value(registry_text(hive, entry, L"InstallLocation", flags)) / executable, "uninstall", version);
            }
            RegCloseKey(key);
        }
    }
    for (const char * root : {"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"}) {
        const auto base = path_native(env(root));
        add(base / relative / executable, "directory");
        if (std::string_view(root) == "LOCALAPPDATA") add(base / "Programs" / relative / executable, "directory");
    }
    const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (SUCCEEDED(com) || com == RPC_E_CHANGED_MODE) {
        for (const char * root : {"APPDATA", "ProgramData"}) {
            const auto base = path_native(env(root));
            if (!base.is_absolute()) continue;
            std::error_code error;
            const auto menu = base / "Microsoft" / "Windows" / "Start Menu" / "Programs";
            for (fs::recursive_directory_iterator it(menu, fs::directory_options::skip_permission_denied, error), end; !error && it != end; it.increment(error)) {
                const auto & file = it->path();
                const auto title = lower(file.stem().wstring());
                const auto expected = lower(product);
                if (lower(file.extension().wstring()) != L".lnk" || (title != expected && title.rfind(expected + L" ", 0) != 0)) continue;
                Microsoft::WRL::ComPtr<IShellLinkW> link;
                Microsoft::WRL::ComPtr<IPersistFile> persist;
                wchar_t target[4096]{};
                if (SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))) &&
                    SUCCEEDED(link.As(&persist)) && SUCCEEDED(persist->Load(file.c_str(), STGM_READ)) &&
                    SUCCEEDED(link->GetPath(target, static_cast<int>(std::size(target)), nullptr, SLGP_RAWPATH))) add(target, "shortcut");
            }
            if (error && error != std::errc::no_such_file_or_directory) complete = false;
        }
        if (SUCCEEDED(com)) CoUninitialize();
    } else {
        complete = false;
    }
    return installs;
}
#endif

struct connector {
    const char * id;
    const char * name;
    const char * binary;      // empty: not found through PATH
    const char * support;     // supported, experimental, export (a file that the user loads), manual
    const char * protocol;    // the API that the connection test uses
    bool project;             // it works on a project folder
    const char * install_url;
    const char * description;
    const char * setup_url = "";
    const char * extension = "";
};

const connector connectors[] = {
    {"claude-code", "Claude Code", "claude", "experimental", "messages", true, "https://code.claude.com/docs/en/setup",
        "Experimental: a custom local model using the Anthropic-compatible API. Non-Claude models are not supported by Anthropic."},
    {"codex", "Codex CLI", "codex", "supported", "responses", true, "https://developers.openai.com/codex/cli",
        "Launch with process-local provider settings. Existing account and permission settings remain in place."},
    {"smartiai", "SmartiAI", "", "supported", "chat", false, "https://github.com/menachem-dadon/SmartiAI-Agent-for-Windows",
        "Sets the local model server and the model in the SmartiAI settings. The previous values return when the connection is removed."},
    {"continue", "Continue", "cn", "export", "chat", false, "https://docs.continue.dev",
        "Export a separate YAML configuration for the Continue model selector."},
    {"opencode", "OpenCode", "opencode", "supported", "chat", true, "https://opencode.ai/docs",
        "Launch with process-local provider settings. Existing account and permission settings remain in place."},
    {"openclaw", "OpenClaw", "openclaw", "experimental", "responses", false, "https://docs.openclaw.ai/install",
        "Adds Spark Edge to the model providers of OpenClaw and selects the model. The previous values return when the connection is removed."},
    {"codex-desktop", "Codex Desktop", "", "manual", "responses", false, "https://developers.openai.com/codex",
        "Custom model availability depends on the installed desktop version. Use the isolated Codex CLI connection; Spark Edge does not change the running desktop app or its model picker."},
    {"claude-desktop", "Claude Desktop", "", "manual", "messages", false, "https://claude.ai/download",
        "Desktop app detection. Standalone Claude Code is detected separately."},
    {"opencode-desktop", "OpenCode Desktop", "", "manual", "chat", false, "https://opencode.ai/download",
        "Set up the local provider using the OpenCode configuration.", "https://opencode.ai/docs/providers/#custom-provider"},
    {"aider", "Aider", "aider", "manual", "chat", true, "https://aider.chat/docs/install.html",
        "Set the OpenAI-compatible API base and model in Aider.", "https://aider.chat/docs/llms/openai-compat.html"},
    {"pi", "Pi", "pi", "manual", "chat", true, "https://docs.pi.dev/latest/quickstart",
        "Add a provider using openai-completions in models.json.", "https://docs.pi.dev/latest/models-configuration"},
    {"cline", "Cline", "cline", "manual", "chat", false, "https://cline.bot",
        "Select OpenAI Compatible in Cline provider settings.", "https://docs.cline.bot/provider-config/openai-compatible", "saoudrizwan.claude-dev"},
    {"kilo-code", "Kilo Code", "kilo", "manual", "chat", false, "https://kilo.ai",
        "Select or configure an OpenAI-compatible provider.", "https://kilo.ai/docs/ai-providers/openai-compatible", "kilocode.kilo-code"},
    {"goose", "Goose", "goose", "manual", "chat", false, "https://goose-docs.ai/docs/getting-started/installation/",
        "Select the custom OpenAI-compatible provider.", "https://goose-docs.ai/docs/getting-started/providers/"},
    {"hermes-agent", "Hermes Agent", "hermes", "manual", "chat", false, "https://hermesagent.com/",
        "Use custom endpoint settings for the local model.", "https://hermesagent.com/docs/integrations/providers"},

};

const connector & find_connector(const std::string & id) {
    for (const auto & entry : connectors) { if (id == entry.id) { return entry; } }
    throw std::runtime_error("Unknown connector");
}

// These two keep their model in a settings file of their own, so Spark Edge changes that file and not the start of the program.
bool changes_settings(const std::string & id) { return id == "smartiai" || id == "openclaw"; }
// The address of Spark Edge is in files that these connectors write once, so a new port needs a new save.
// The others get the address when they open.
bool keeps_address(const std::string & id) { return changes_settings(id) || id == "continue"; }

struct connector_state {
    program app;
    json info;
};

// ask_version: native programs in PATH run --version. Only the list asks; the other steps use a kept answer.
connector_state inspect_connector(const std::string & id, bool ask_version = false) {
    const auto & entry = find_connector(id);
    connector_state result;
    bool version_two = false;
    json host = nullptr;
    json installs = json::array();
    bool complete = true;
#if defined(_WIN32)
    std::vector<desktop_installation> desktop;
    if (id == "codex-desktop") desktop = registered_packages(L"OpenAI.Codex_2p2nqsd0c76g0", complete);
    if (id == "claude-desktop") {
        desktop = registered_packages(L"Claude_pzs8sxrjxfjjc", complete);
        auto files = desktop_files(L"Claude", L"Claude.exe", L"Claude", complete);
        desktop.insert(desktop.end(), files.begin(), files.end());
    }
    if (id == "opencode-desktop") desktop = desktop_files(L"OpenCode", L"OpenCode.exe", L"@opencode-aidesktop", complete);
    for (const auto & install : desktop) {
        installs.push_back({{"source", install.source}, {"path", path_text(install.path)}, {"version", install.version}});
    }
    if (!desktop.empty()) {
        result.app.path = desktop[0].path;
        result.app.version = desktop[0].version;
    }
#endif
    if (id == "smartiai") {
        result.app = smartiai_program();
    } else if (id == "continue" || *entry.extension) {
        const auto extension = editor_extension(id == "continue" ? "continue.continue" : entry.extension);
        if (extension.is_object()) {
            result.app.path = path_native(extension["path"].get<std::string>());
            result.app.version = extension["version"].get<std::string>();
            host = extension["host"];
        } else {
            result.app = path_program(entry.binary, ask_version);
        }
    } else if (*entry.binary) {
        result.app = path_program(entry.binary, ask_version);
        if (id == "opencode" && result.app.path.empty()) {
            result.app = path_program("opencode2", ask_version);
            version_two = !result.app.path.empty();
        }
        if (id == "opencode" && (result.app.version.rfind("2.", 0) == 0 || result.app.version.find(" 2.") != std::string::npos)) { version_two = true; }
    }
    if (!result.app.path.empty() && installs.empty()) {
        installs.push_back({{"source", host.is_string() ? "extension" : "path"}, {"path", path_text(result.app.path)}, {"version", result.app.version}});
    }
    const bool installed = !installs.empty();
    const std::string support = version_two ? "export" : entry.support;
    const bool launch = !result.app.executable.empty() && support != "export" && support != "manual";
    result.info = {{"id", id}, {"name", entry.name}, {"installed", installed}, {"detection", installed ? "installed" : complete ? "missing" : "incomplete"}, {"installations", installs}, {"executable", path_text(result.app.path)},
        {"version", result.app.version}, {"support", support}, {"launch_supported", launch}, {"version_two", version_two},
        {"project", entry.project}, {"protocol", entry.protocol}, {"host", host}, {"install_url", entry.install_url}, {"setup_url", entry.setup_url},
        {"description", version_two ? "OpenCode 2 configuration export. Automatic isolated launch is not verified for this version." : entry.description}};
    return result;
}

// Splits extra launch arguments as a Windows program does: spaces separate, double quotes group, \" is a quote.
std::vector<std::string> split_arguments(const std::string & text) {
    std::vector<std::string> result;
    std::string current;
    bool quoted = false, started = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '\\' && i + 1 < text.size() && text[i + 1] == '"') { current += '"'; ++i; started = true; }
        else if (c == '"') { quoted = !quoted; started = true; }
        else if ((c == ' ' || c == '\t') && !quoted) {
            if (started) { result.push_back(current); }
            current.clear();
            started = false;
        } else { current += c; started = true; }
    }
    if (quoted) { throw connection_error("arguments-invalid", "A quotation mark in the launch arguments is not closed"); }
    if (started) { result.push_back(current); }
    return result;
}

// The same start as a script, so the user sees what runs and can do it without Spark Edge.
std::string launch_script(const json & environment, const program & app, const json & arguments, const std::string & project, bool anthropic) {
    const auto escape = [](const std::string & value) {
        std::string result;
        for (const char c : value) { result += c; if (c == '%') { result += '%'; } }
        return result;
    };
    const auto quoted = [&](const std::string & value) {
        if (!value.empty() && value.find_first_of(" \t\"&|<>^()%") == std::string::npos) { return value; }
        std::string result = "\"";
        for (const char c : escape(value)) { result += c == '"' ? std::string("\\\"") : std::string(1, c); }
        return result + '"';
    };
    std::string script = "@echo off\r\nchcp 65001 >nul\r\nrem Spark Edge sets its own key when it opens the agent. Put an access key here to use this file without it.\r\n";
    script += std::string("set \"") + (anthropic ? "ANTHROPIC_AUTH_TOKEN" : "SPARKMOE_API_KEY") + "=sparkmoe-local\"\r\n";
    for (const auto & entry : environment.items()) { script += "set \"" + entry.key() + "=" + escape(entry.value().get<std::string>()) + "\"\r\n"; }
    if (!project.empty()) { script += "cd /d " + quoted(project) + "\r\n"; }
    script += quoted(path_text(app.executable.empty() ? app.path : app.executable));
    for (const auto & argument : app.prefix) { script += ' ' + quoted(argument); }
    for (const auto & argument : arguments) { script += ' ' + quoted(argument.get<std::string>()); }
    return script + "\r\n";
}

json selected_models(const json & input, const connection_context & context) {
    const auto id = input.value("model_id", "");
    if (!safe_model_id(id)) { throw std::runtime_error("Select a valid model ID"); }
    json models = json::array();
    for (const auto & model : context.models) {
        if (model.value("id", "") == id) { models.push_back(model); break; }
    }
    if (models.empty()) { throw connection_error("model-missing", "The selected model is no longer available"); }
    if (input.value("include_favorites", false)) {
        for (const auto & model : context.models) {
            if (model.value("favorite", false) && model.value("id", "") != id && safe_model_id(model.value("id", ""))) { models.push_back(model); }
        }
    }
    return models;
}

// The settings file of SmartiAI. Empty when SmartiAI never ran.
fs::path smartiai_settings() {
    for (const auto & folder : {path_native(env("SMARTI_DATA_DIR")), path_native(env("APPDATA")) / "SmartiAI", path_native(env("LOCALAPPDATA")) / "SmartiAI"}) {
        std::error_code error;
        if (folder.is_absolute() && fs::is_regular_file(folder / "smarti_settings.json", error)) { return folder / "smarti_settings.json"; }
    }
    return {};
}

fs::path openclaw_settings() {
    auto path = path_native(env("OPENCLAW_CONFIG_PATH"));
    if (path.empty()) {
        const auto folder = path_native(env("OPENCLAW_STATE_DIR"));
        const auto home = path_native(env("OPENCLAW_HOME"));
        path = !folder.empty() ? folder / "openclaw.json" : (home.empty() ? path_native(env("USERPROFILE")) : home) / ".openclaw" / "openclaw.json";
    }
    std::error_code error;
    return path.is_absolute() && fs::is_regular_file(path, error) ? path : fs::path();
}

fs::path settings_file(const std::string & connector) { return connector == "smartiai" ? smartiai_settings() : openclaw_settings(); }

// A value inside an object by its path. Null when a part of the path is missing.
json get_at(const json & root, const std::vector<std::string> & path) {
    const json * value = &root;
    for (const auto & key : path) {
        if (!value->is_object() || !value->contains(key)) { return nullptr; }
        value = &value->at(key);
    }
    return *value;
}

// Null removes the value, and the objects that it leaves empty.
void set_at(json & root, const std::vector<std::string> & path, const json & value, size_t depth = 0) {
    if (depth + 1 == path.size()) {
        if (value.is_null()) { if (root.is_object()) { root.erase(path[depth]); } }
        else { root[path[depth]] = value; }
        return;
    }
    if (!root.is_object() || !root.contains(path[depth])) {
        if (value.is_null()) { return; }
        root[path[depth]] = json::object();
    }
    auto & child = root[path[depth]];
    if (!child.is_object()) {
        if (value.is_null()) { return; }
        throw connection_error("settings-unreadable", "The settings file has an unexpected value at " + path[depth]);
    }
    set_at(child, path, value, depth + 1);
    if (value.is_null() && child.empty()) { root.erase(path[depth]); }
}

constexpr const char * openclaw_provider = "sparkedge";
constexpr const char * hidden_key = "<added by Spark Edge>";

// What a connector sets in the settings file of its program: a list of {path, value}. key: the local credential of the connector.
json settings_changes(const std::string & connector, const json & models, const connection_context & context, const json & current, const std::string & key) {
    const auto id = models[0].at("id").get<std::string>();
    json changes = json::array();
    const auto change = [&](const std::vector<std::string> & path, const json & value) { changes.push_back({{"path", path}, {"value", value}}); };
    if (connector == "smartiai") {
        // SmartiAI sends no key to a local server, so its key is a part of the address.
        const auto root = context.api_base_url.substr(0, context.api_base_url.size() - 3);
        change({"api_mode"}, "local");
        change({"local_server_url"}, root + "/connect/" + key + "/v1");
        change({"selected_local_model"}, id);
        return changes;
    }
    json entries = json::array();
    for (const auto & model : models) {
        const auto window = context_length(model);
        json entry = {{"id", model.at("id")}, {"name", model.value("display_name", model.at("id").get<std::string>()) + " (Spark Edge)"},
            {"reasoning", get_at(model, {"metadata", "supports_reasoning"}) == true},
            {"input", model.value("supports_vision", false) ? json::array({"text", "image"}) : json::array({"text"})},
            {"cost", {{"input", 0}, {"output", 0}, {"cacheRead", 0}, {"cacheWrite", 0}}}};
        if (window > 0) {
            entry["contextWindow"] = window;
            entry["maxTokens"] = std::max<int64_t>(1, std::min<int64_t>(8192, window / 4));
        }
        entries.push_back(entry);
    }
    const auto name = std::string(openclaw_provider) + "/" + id;
    if (get_at(current, {"models", "mode"}).is_null()) { change({"models", "mode"}, "merge"); }
    change({"models", "providers", openclaw_provider}, {{"baseUrl", context.api_base_url}, {"apiKey", key}, {"api", "openai-responses"}, {"models", entries}});
    // the default model is a name, or an object with the name and its fallbacks
    if (get_at(current, {"agents", "defaults", "model"}).is_string()) { change({"agents", "defaults", "model"}, name); }
    else { change({"agents", "defaults", "model", "primary"}, name); }
    // this list, when there is one, limits the models that may be used
    if (get_at(current, {"agents", "defaults", "models"}).is_object()) { change({"agents", "defaults", "models", name}, {{"alias", "Spark Edge"}}); }
    return changes;
}

connection_error settings_missing(const std::string & connector) {
    return {"settings-missing", connector == "smartiai" ? "SmartiAI has no settings yet. Open it once, close it, and connect again." :
        "OpenClaw has no settings yet. Run its setup once (openclaw onboard) and connect again."};
}

json read_settings(const fs::path & path, const std::string & connector) {
    std::error_code error;
    if (fs::file_size(path, error) > 8 * 1024 * 1024 || error) { throw connection_error("settings-unreadable", "The settings file is missing or too large"); }
    std::ifstream input(path, std::ios::binary);
    auto value = json::parse(input, nullptr, false);
    // OpenClaw allows comments in its file. Writing it again would lose them.
    if (!value.is_object()) {
        throw connection_error("settings-unreadable", connector == "openclaw" ? "The OpenClaw settings file has comments or another format, so Spark Edge does not change it. Add the shown provider to it yourself." :
            "The settings file of SmartiAI cannot be read, so Spark Edge does not change it.");
    }
    return value;
}

void write_settings(const fs::path & path, const json & value, const std::string & connector) {
    atomic_write(path, value.dump(connector == "smartiai" ? 4 : 2) + "\n", false);
}

// A program that runs keeps its settings in memory and writes its own copy over ours.
bool program_running(const fs::path & executable) {
#if defined(_WIN32)
    const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) { return false; }
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    bool running = false;
    for (BOOL more = Process32FirstW(snapshot, &entry); more && !running; more = Process32NextW(snapshot, &entry)) {
        if (_wcsicmp(entry.szExeFile, executable.filename().c_str()) != 0) { continue; }
        const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
        if (!process) { continue; }
        std::wstring path(32768, L'\0');
        DWORD size = static_cast<DWORD>(path.size());
        if (QueryFullProcessImageNameW(process, 0, path.data(), &size)) {
            path.resize(size);
            running = _wcsicmp(path.c_str(), executable.c_str()) == 0;
        }
        CloseHandle(process);
    }
    CloseHandle(snapshot);
    return running;
#else
    (void) executable;
    return false;
#endif
}

void require_closed(const std::string & connector) {
    if (connector == "smartiai" && program_running(smartiai_program().executable)) {
        throw connection_error("program-running", "Close SmartiAI first, also next to the clock. While it runs it would write its own settings over the connection.");
    }
}

json make_preview(const json & input, const connection_context & context) {
    const auto connector = input.value("connector", "");
    const auto inspected = inspect_connector(connector);
    const auto & info = inspected.info;
    if (info.value("support", "") == "manual") { throw std::runtime_error("This agent requires manual configuration"); }
    const auto models = selected_models(input, context);
    const auto id = models[0].at("id").get<std::string>();
    const auto project = input.value("project_dir", "");
    check_text(project, "project directory");
    check_text(context.api_base_url, "API URL");
    if (context.api_base_url.rfind("http://127.0.0.1:", 0) != 0 || context.api_base_url.size() < 4 ||
        context.api_base_url.substr(context.api_base_url.size() - 3) != "/v1") {
        throw std::runtime_error("Connections require the local Spark Edge API endpoint");
    }
    const auto port = context.api_base_url.substr(17, context.api_base_url.size() - 20);
    if (port.empty() || port.size() > 5 || !std::all_of(port.begin(), port.end(), [](char c) { return c >= '0' && c <= '9'; }) ||
        std::stoi(port) < 1 || std::stoi(port) > 65535) { throw std::runtime_error("Invalid local API port"); }
    if (!project.empty() && (!path_native(project).is_absolute() || !fs::is_directory(path_native(project)))) {
        throw connection_error("folder-missing", "Select an existing absolute project directory");
    }
    const auto launch_text = input.value("launch_arguments", "");
    check_text(launch_text, "launch arguments", 1000);
    json files = json::array(), arguments = json::array(), environment = json::object(), warnings = json::array(), notes = json::array();
    std::string target;
    // The code is for the new UI, which has its own text for it.
    const auto warn = [&](const char * code, const std::string & text) { notes.push_back(code); warnings.push_back(text); };
    auto add_file = [&](const std::string & name, const std::string & content) { files.push_back({{"name", name}, {"content", content}}); };
    if (connector == "codex") {
        const std::string provider = "{name=\"Spark Edge\",base_url=" + json(context.api_base_url).dump() +
            ",env_key=\"SPARKMOE_API_KEY\",requires_openai_auth=false,wire_api=\"responses\",stream_idle_timeout_ms=" + stream_wait_ms + "}";
        arguments = {"-c", "model_provider=\"sparkmoe\"", "-c", "model_providers.sparkmoe=" + provider, "--model", id};
        if (context_length(models[0]) > 0) {
            arguments.push_back("-c");
            arguments.push_back("model_context_window=" + std::to_string(context_length(models[0])));
        }
        if (!project.empty()) { arguments.push_back("--cd"); arguments.push_back(project); }
        add_file("provider.toml", "model = " + json(id).dump() + "\nmodel_provider = \"sparkmoe\"\n\n[model_providers.sparkmoe]\nname = \"Spark Edge\"\nbase_url = " +
            json(context.api_base_url).dump() + "\nenv_key = \"SPARKMOE_API_KEY\"\nrequires_openai_auth = false\nwire_api = \"responses\"\nstream_idle_timeout_ms = " + stream_wait_ms + "\n");
        warn("responses", "Codex CLI requires the Responses API. The selected model uses its own ID; the desktop model picker is unchanged.");
        if (models.size() > 1) { warn("favorites-export", "Each favourite is exported in models.json. Select another model in Spark Edge to create its Codex launcher."); }
    } else if (connector == "opencode") {
        json entries = json::object();
        for (const auto & model : models) {
            json entry = {{"name", model.value("display_name", model.at("id").get<std::string>())}};
            const auto window = context_length(model);
            if (window > 0) { entry["limit"] = {{"context", window}, {"output", std::max<int64_t>(1, std::min<int64_t>(8192, window / 4))}}; }
            entries[model.at("id").get<std::string>()] = entry;
        }
        if (!context.background_model.empty()) { entries[context.background_model] = {{"name", "Spark Edge background model"}}; }
        json config = {{"$schema", "https://opencode.ai/config.json"}, {"model", "sparkmoe/" + id}};
        if (info.value("version_two", false)) {
            config["providers"]["sparkmoe"] = {
                {"name", "Spark Edge"}, {"env", {"SPARKMOE_API_KEY"}}, {"package", "@opencode/ai/providers/openai-compatible"},
                {"settings", {{"baseURL", context.api_base_url}}}, {"models", entries}};
        } else {
            config["small_model"] = "sparkmoe/" + (context.background_model.empty() ? id : context.background_model);
            config["provider"]["sparkmoe"] = {
                {"npm", "@ai-sdk/openai-compatible"}, {"name", "Spark Edge"}, {"options", {{"baseURL", context.api_base_url}, {"apiKey", "{env:SPARKMOE_API_KEY}"}}},
                {"models", entries}};
            environment["OPENCODE_CONFIG_CONTENT"] = config.dump();
        }
        arguments = {"--model", "sparkmoe/" + id};
        add_file("opencode.json", config.dump(2) + "\n");
    } else if (connector == "continue") {
        std::string yaml = "name: Spark Edge\nversion: 1.0.0\nschema: v1\nmodels:\n";
        for (const auto & model : models) {
            yaml += "  - name: " + json(model.value("display_name", model.at("id").get<std::string>())).dump() + "\n    provider: openai\n    model: " +
                model.at("id").dump() + "\n    apiBase: " + json(context.api_base_url).dump() +
                "\n    apiKey: ${{ secrets.SPARKMOE_API_KEY }}\n    useResponsesApi: false\n    roles: [chat, edit, apply]\n";
            if (model.contains("supports_tools") && model["supports_tools"].is_boolean()) {
                yaml += model["supports_tools"].get<bool>() ? "    capabilities: [tool_use]\n" : "    capabilities: []\n";
            }
            if (context_length(model) > 0) {
                yaml += "    defaultCompletionOptions:\n      contextLength: " + std::to_string(context_length(model)) + "\n";
            }
        }
        add_file("config.yaml", yaml);
        warn("continue-import", "Import the YAML as a separate Continue configuration and supply SPARKMOE_API_KEY as a Continue secret. Existing IDE settings are not changed.");
    } else if (connector == "claude-code") {
        if (!input.value("experimental", false)) { warn("opt-in", "Explicit experimental opt-in is required before configuration or launch."); }
        // Checked against Claude Code 2.1.335. The token goes in ANTHROPIC_AUTH_TOKEN at launch; an empty API key avoids a second credential.
        environment = {{"ANTHROPIC_BASE_URL", context.api_base_url.substr(0, context.api_base_url.size() - 3)}, {"ANTHROPIC_API_KEY", ""},
            // provider settings in Claude Code settings files cannot redirect this process
            {"CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST", "1"},
            {"CLAUDE_CODE_USE_BEDROCK", ""}, {"CLAUDE_CODE_USE_VERTEX", ""}, {"CLAUDE_CODE_USE_FOUNDRY", ""},
            {"CLAUDE_CODE_USE_ANTHROPIC_AWS", ""}, {"CLAUDE_CODE_USE_MANTLE", ""},
            // the header changes with the first message, so without this each new conversation processes the whole prompt again
            {"CLAUDE_CODE_ATTRIBUTION_HEADER", "0"},
            {"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"}, {"DISABLE_ERROR_REPORTING", "1"}, {"DISABLE_FEEDBACK_COMMAND", "1"},
            {"CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY", "1"}, {"ENABLE_CLAUDEAI_MCP_SERVERS", "false"}, {"CLAUDE_CODE_TOTAL_TOKENS_REMINDER", "off"},
            // the auto mode safety check runs on Anthropic servers, which this process does not use
            {"CLAUDE_CODE_AUTO_MODE_SERVER", "0"},
            {"ANTHROPIC_CUSTOM_MODEL_OPTION", id}, {"ANTHROPIC_CUSTOM_MODEL_OPTION_NAME", models[0].value("display_name", id)},
            {"ANTHROPIC_CUSTOM_MODEL_OPTION_DESCRIPTION", "Experimental local Spark Edge model"},
            {"ANTHROPIC_DEFAULT_OPUS_MODEL", id}, {"ANTHROPIC_DEFAULT_SONNET_MODEL", id}, {"ANTHROPIC_DEFAULT_HAIKU_MODEL", id},
            {"CLAUDE_CODE_SUBAGENT_MODEL", id},
            {"CLAUDE_STREAM_IDLE_TIMEOUT_MS", stream_wait_ms}, {"API_TIMEOUT_MS", stream_wait_ms}};
        // Titles and summaries; subagents stay on the selected model.
        if (!context.background_model.empty()) { environment["ANTHROPIC_SMALL_FAST_MODEL"] = context.background_model; }
        const auto window = context_length(models[0]);
        // /model lists two more names, so the first two favourites go there. The whole session uses one context size, so a favourite with a smaller one stays out.
        size_t next = 1;
        for (const std::string name : {"ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL"}) {
            while (next < models.size() && context_length(models[next]) < window) { next++; }
            if (next >= models.size()) { break; }
            const auto & model = models[next++];
            environment[name] = model.at("id");
            environment[name + "_NAME"] = model.value("display_name", model.at("id").get<std::string>());
            environment[name + "_DESCRIPTION"] = "Local Spark Edge model";
        }
        if (window > 0) {
            // Claude Code assumes a 1M-token window for models it does not know.
            environment["CLAUDE_CODE_MAX_CONTEXT_TOKENS"] = std::to_string(window);
            if (window >= 100000 && window <= 1000000) { environment["CLAUDE_CODE_AUTO_COMPACT_WINDOW"] = std::to_string(window); }
            environment["CLAUDE_CODE_MAX_OUTPUT_TOKENS"] = std::to_string(std::min<int64_t>(32000, std::max<int64_t>(4096, window / 4)));
            if (window < 32768) { warn("small-context", "Claude Code sends more than 10,000 tokens of instructions and tool definitions. A context below 32K tokens leaves little room for the conversation."); }
        }
        arguments = {"--model", id};
        add_file("environment.json", environment.dump(2) + "\n");
        warn("experimental", "Experimental: Anthropic does not support non-Claude models. Tool calling, compaction and model-specific behaviour need validation with the selected model.");
    }
    if (changes_settings(connector)) {
        const auto path = settings_file(connector);
        json shown = json::object();
        if (path.empty()) {
            warn("settings-missing", settings_missing(connector).what());
        }
        json current = json::object();
        try { if (!path.empty()) { current = read_settings(path, connector); } }
        catch (const connection_error & error) { warn(error.code.c_str(), error.what()); }
        for (const auto & change : settings_changes(connector, models, context, current, hidden_key)) {
            set_at(shown, change.at("path").get<std::vector<std::string>>(), change.at("value"));
        }
        target = path_text(path);
        add_file(connector == "smartiai" ? "smarti_settings.json" : "openclaw.json", shown.dump(2) + "\n");
        if (connector == "openclaw") { arguments = {"dashboard"}; }
    }
    for (const auto & argument : split_arguments(launch_text)) { arguments.push_back(argument); }
    if (!inspected.app.path.empty() && info.at("project").get<bool>() && info.at("support") != "export") {
        add_file("launch.cmd", launch_script(environment, inspected.app, arguments, project, connector == "claude-code"));
    }
    add_file("models.json", json{{"models", models}}.dump(2) + "\n");
    if (!info.value("installed", false) && connector != "continue") { warn("not-installed", "The application is not installed or its executable is not on PATH. Spark Edge does not install external applications."); }
    if (info.value("installed", false) && !info.value("launch_supported", false) && connector != "continue") {
        warn("no-launch", "Automatic launch needs a supported native Windows executable. Use the exported configuration for this installation.");
    }
    if (!models[0].contains("supports_tools") || !models[0]["supports_tools"].is_boolean()) {
        warn("tools-unknown", "Tool-calling capability has not been verified for this model.");
    } else if (!models[0]["supports_tools"].get<bool>()) { warn("no-tools", "This model does not advertise tool calling; coding-agent features may not work."); }
    return {{"connector", connector}, {"model_id", id}, {"project_dir", project}, {"files", files}, {"arguments", arguments}, {"environment", environment},
        {"warnings", warnings}, {"notes", notes}, {"support", info.at("support")}, {"launch_supported", info.at("launch_supported")}, {"executable", info.at("executable")}, {"settings_file", target}};
}

json saved_record(const fs::path & root, const std::string & id) {
    if (!safe_id(id)) { throw std::runtime_error("Invalid connection ID"); }
    auto record = read_json(root / id / "connection.json");
    if (record.value("id", "") != id || record.value("owner", "") != "SparkMoE") { throw std::runtime_error("Not a Spark Edge connection"); }
    return record;
}

// The record without the settings of the other program.
json public_record(json record) {
    record.erase("settings");
    return record;
}

std::vector<json> saved_records(const fs::path & root, json * warnings = nullptr) {
    std::vector<json> records;
    if (!fs::is_directory(root)) { return records; }
    for (const auto & entry : fs::directory_iterator(root)) {
        const auto id = path_text(entry.path().filename());
        if (!safe_id(id) || !entry.is_directory()) { continue; }
        try { records.push_back(saved_record(root, id)); }
        catch (const std::exception &) { if (warnings) { warnings->push_back("Skipped an invalid connection record: " + id); } }
    }
    return records;
}

// The value with the credential of a connector taken out, because the record of a connection is a plain file.
json without_key(const json & value) {
    static const std::regex credential("sk-spark-local-[A-Za-z0-9]+|sparkmoe-local");
    return json::parse(std::regex_replace(value.dump(), credential, hidden_key));
}

// Puts back the values that the program had before the connection. A value that was changed since then stays.
json undo_settings(json current, const json & changes) {
    for (const auto & change : changes) {
        const auto path = change.at("path").get<std::vector<std::string>>();
        const auto now = get_at(current, path);
        // the provider of Spark Edge is ours also after the user edited it
        const bool ours = without_key(now) == change.at("value") || (!now.is_null() && path.back() == openclaw_provider);
        if (ours) { set_at(current, path, change.at("previous")); }
    }
    return current;
}

json save_connection(const json & input, const connection_context & context) {
    auto preview = make_preview(input, context);
    const auto connector = input.at("connector").get<std::string>();
    if (connector == "claude-code" && !input.value("experimental", false)) { throw std::runtime_error("Enable experimental Claude Code support explicitly"); }
    const auto root = storage_root(context);
    std::string id = input.value("id", "");
    if (id.empty() && changes_settings(connector)) {
        // these programs have one settings file, so they have one connection
        for (const auto & record : saved_records(root)) { if (record.value("connector", "") == connector) { id = record.at("id").get<std::string>(); } }
    }
    const bool update = !id.empty();
    json old_record = json::object();
    if (update) {
        old_record = saved_record(root, id);
        if (old_record.value("connector", "") != connector) { throw std::runtime_error("This connection belongs to another program"); }
    }
    else { id = connector + '-' + unique_suffix(); }
    if (!safe_id(id)) { throw std::runtime_error("Invalid connection ID"); }
    fs::create_directories(root);
    const auto destination = root / id;
    const auto staging = root / (".staging-" + unique_suffix());
    const auto backup = root / ".backups" / (id + '-' + unique_suffix());
    no_links(destination);
    no_links(staging);
    fs::create_directory(staging);
    json record = {{"owner", "SparkMoE"}, {"schema_version", 1}, {"id", id}, {"connector", connector}, {"model_id", input.at("model_id")},
        {"project_dir", input.value("project_dir", "")}, {"include_favorites", input.value("include_favorites", false)},
        {"experimental", input.value("experimental", false)}, {"launch_arguments", input.value("launch_arguments", "")}, {"config_dir", path_text(destination)}, {"api_base_url", context.api_base_url},
        {"last_launch_ms", old_record.value("last_launch_ms", json(nullptr))}};
    fs::path settings_path;
    json new_settings;
    if (changes_settings(connector)) {
        try {
            require_closed(connector);
            settings_path = settings_file(connector);
            if (settings_path.empty()) { throw settings_missing(connector); }
            auto before = read_settings(settings_path, connector);
            // the values from before the first connection, also when it is saved again
            if (old_record.contains("settings")) { before = undo_settings(before, old_record.at("settings").at("changes")); }
            auto changes = settings_changes(connector, selected_models(input, context), context, before, context.credential ? context.credential(connector) : "sparkmoe-local");
            new_settings = before;
            for (auto & change : changes) {
                const auto path = change.at("path").get<std::vector<std::string>>();
                change["previous"] = get_at(before, path);
                set_at(new_settings, path, change.at("value"));
                change["value"] = without_key(change.at("value"));
            }
            // A whole copy stays next to the file, as it can have secrets of the other program.
            if (!old_record.contains("settings")) {
                auto copy = settings_path;
                copy.replace_filename(path_text(settings_path.stem()) + ".before-spark-edge.json");
                fs::copy_file(settings_path, copy, fs::copy_options::overwrite_existing);
            }
            record["settings"] = {{"file", path_text(settings_path)}, {"changes", changes}};
        } catch (...) { fs::remove_all(staging); throw; }
    }
    for (const auto & file : preview.at("files")) { write_file(staging / file.at("name").get<std::string>(), file.at("content").get<std::string>()); }
    write_file(staging / "connection.json", record.dump(2) + "\n");
    write_file(staging / "launch.json", json{{"executable", preview.at("executable")}, {"arguments", preview.at("arguments")},
        {"environment", preview.at("environment")}, {"credential_environment", "SPARKMOE_API_KEY"}}.dump(2) + "\n");
    if (update) {
        no_links(backup);
        fs::create_directories(backup.parent_path());
        fs::rename(destination, backup);
    }
    try { fs::rename(staging, destination); }
    catch (...) { if (update) { fs::rename(backup, destination); } throw; }
    if (!settings_path.empty()) {
        try { write_settings(settings_path, new_settings, connector); }
        catch (...) {
            fs::remove_all(destination);
            if (update) { fs::rename(backup, destination); }
            throw;
        }
    }
    preview["connection"] = public_record(record);
    if (update) { preview["backup_path"] = path_text(backup); }
    return preview;
}

json launch_connection(const json & record, const connection_context & context) {
    const auto preview = make_preview(record, context);
    if (!preview.at("launch_supported").get<bool>()) { throw connection_error("no-launch", "Automatic launch is unavailable. Use the exported configuration or install the supported native application."); }
    if (record.value("connector", "") == "claude-code" && !record.value("experimental", false)) { throw std::runtime_error("Experimental connector was not enabled"); }
    const auto connector = record.value("connector", "");
    const auto app = inspect_connector(connector).app;
    auto project = record.value("project_dir", "");
    if (!find_connector(connector).project) { project = path_text(app.path.parent_path()); }
    if (project.empty()) { throw connection_error("folder-missing", "Choose a project directory before launching an agent"); }
    const auto key = context.credential ? context.credential(connector) : std::string();
    if (key.empty()) { throw std::runtime_error("A local Spark Edge API key is required for launch"); }
    check_text(key, "local API key");
    if (!context.start_model) { throw std::runtime_error("Model start is unavailable"); }
    context.start_model(record.at("model_id").get<std::string>());
#if defined(_WIN32)
    const auto executable = app.executable;
    auto arguments = app.prefix;
    for (const auto & argument : preview.at("arguments")) { arguments.push_back(argument.get<std::string>()); }
    auto command = command_line(executable, arguments);
    struct case_insensitive {
        bool operator()(const std::wstring & a, const std::wstring & b) const { return _wcsicmp(a.c_str(), b.c_str()) < 0; }
    };
    std::map<std::wstring, std::wstring, case_insensitive> variables;
    wchar_t * inherited = GetEnvironmentStringsW();
    if (!inherited) { throw std::runtime_error("Cannot read process environment"); }
    for (const wchar_t * item = inherited; *item; item += wcslen(item) + 1) {
        const std::wstring value(item);
        const auto delimiter = value.find(L'=', value.front() == L'=' ? 1 : 0);
        if (delimiter != std::wstring::npos) { variables[value.substr(0, delimiter)] = value.substr(delimiter + 1); }
    }
    FreeEnvironmentStringsW(inherited);
    for (const auto & entry : preview.at("environment").items()) { variables[path_native(entry.key()).wstring()] = path_native(entry.value().get<std::string>()).wstring(); }
    variables[L"SPARKMOE_API_KEY"] = path_native(key).wstring();
    if (connector == "claude-code") { variables[L"ANTHROPIC_AUTH_TOKEN"] = path_native(key).wstring(); }
    std::vector<wchar_t> environment;
    for (const auto & variable : variables) {
        const auto line = variable.first + L'=' + variable.second;
        environment.insert(environment.end(), line.begin(), line.end());
        environment.push_back(L'\0');
    }
    environment.push_back(L'\0');
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(executable.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT,
        environment.data(), path_native(project).c_str(), &startup, &process)) {
        throw connection_error("launch-failed", "Cannot launch connector: Windows error " + std::to_string(GetLastError()));
    }
    const auto pid = process.dwProcessId;
    CloseHandle(process.hProcess);
    CloseHandle(process.hThread);
    return {{"launched", true}, {"id", record.at("id")}, {"pid", pid}, {"warnings", preview.at("warnings")}};
#else
    throw std::runtime_error("Automatic launch is available on Windows. Use the exported configuration on this platform.");
#endif
}
}

std::string connector_name(const std::string & id) {
    for (const auto & entry : connectors) { if (id == entry.id) { return entry.name; } }
    return id;
}

std::string connector_protocol(const std::string & id) { return find_connector(id).protocol; }

json connections_dispatch(const std::string & action, const json & input, const connection_context & context) {
    std::unique_lock<std::mutex> lock(connections_mutex);
    if (!input.is_object()) { throw std::runtime_error("Connection request must be a JSON object"); }
    if (action == "preview") { return make_preview(input, context); }
    if (action == "configure") { return save_connection(input, context); }
    const auto root = storage_root(context);
    if (action == "list") {
        json infos = json::array(), saved = json::array(), warnings = json::array();
        for (const auto & entry : connectors) {
            auto info = inspect_connector(entry.id, true).info;
            const auto file = root / ".detection" / (std::string(entry.id) + ".json");
            std::error_code error;
            if (fs::is_regular_file(file, error)) {
                const auto selected = path_native([&]() {
                    try { return read_json(file).value("path", ""); }
                    catch (const std::exception &) { return std::string{}; }
                }());
                info["selected_path"] = path_text(selected);
                if (!info["installed"].get<bool>()) {
                    info["manual_detection_only"] = true;
                    const bool found = selected.is_absolute() && fs::is_regular_file(selected, error);
                    info["installed"] = found;
                    info["detection"] = found ? "installed" : error && error != std::errc::no_such_file_or_directory ? "incomplete" : "missing";
                    if (found) info["installations"].push_back({{"source", "manual"}, {"path", path_text(selected)}, {"version", ""}});
                }
            }
            infos.push_back(std::move(info));
        }
        for (const auto & record : saved_records(root, &warnings)) {
            auto row = public_record(record);
            row["outdated"] = keeps_address(record.value("connector", "")) && record.value("api_base_url", "") != context.api_base_url;
            saved.push_back(row);
        }
        return {{"connectors", infos}, {"connections", saved}, {"warnings", warnings}, {"api_base_url", context.api_base_url}};
    }
    if (action == "detect-path") {
        const auto id = input.value("connector", "");
        find_connector(id);
        const auto value = input.value("path", "");
        check_text(value, "program path");
        const auto file = root / ".detection" / (id + ".json");
        no_links(file);
        if (value.empty()) {
            fs::remove(file);
        } else {
            const auto selected = path_native(value);
            if (!selected.is_absolute() || !fs::is_regular_file(selected)) {
                throw connection_error("program-path-missing", "Select an existing program file");
            }
#if defined(_WIN32)
            const auto ext = lower(selected.extension().wstring());
            if (ext != L".exe" && ext != L".cmd" && ext != L".bat") {
                throw connection_error("program-path-missing", "Select an executable program file");
            }
#else
            if (access(selected.c_str(), X_OK) != 0) throw connection_error("program-path-missing", "Select an executable program file");
#endif
            fs::create_directories(file.parent_path());
            atomic_write(file, json{{"path", value}}.dump(), false);
        }
        return {{"ok", true}};
    }
    if (action == "refresh") {
        // Saves again each connection with an old address of Spark Edge. A program that is open now, or a model that is gone, keeps it.
        json updated = json::array(), failed = json::array();
        for (const auto & record : saved_records(root)) {
            const auto connector = record.value("connector", "");
            if (!keeps_address(connector) || record.value("api_base_url", "") == context.api_base_url) continue;
            json again = {{"id", record.at("id")}, {"connector", connector}, {"model_id", record.value("model_id", "")}};
            for (const char * key : {"project_dir", "include_favorites", "experimental", "launch_arguments"}) {
                if (record.contains(key)) again[key] = record.at(key);
            }
            try {
                save_connection(again, context);
                updated.push_back(record.at("id"));
            } catch (const connection_error & error) {
                failed.push_back({{"id", record.at("id")}, {"code", error.code}, {"error", error.what()}});
            } catch (const std::exception & error) {
                failed.push_back({{"id", record.at("id")}, {"error", error.what()}});
            }
        }
        return {{"updated", updated}, {"failed", failed}};
    }
    if (action == "launch") {
        const auto record = saved_record(root, input.value("id", ""));
        // Readiness can load a model and must not block other connection requests.
        lock.unlock();
        const auto result = launch_connection(record, context);
        lock.lock();
        try {
            auto started = saved_record(root, input.value("id", ""));
            started["last_launch_ms"] = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
            write_file(root / input.value("id", "") / "connection.json", started.dump(2) + "\n");
        } catch (const std::exception &) {} // the connection was removed in the meantime
        return result;
    }
    if (action == "remove") {
        const auto id = input.value("id", "");
        const auto record = saved_record(root, id);
        const auto connector = record.value("connector", "");
        if (record.contains("settings")) {
            const auto path = path_native(record.at("settings").at("file").get<std::string>());
            std::error_code error;
            if (fs::is_regular_file(path, error)) {
                require_closed(connector);
                const auto current = read_settings(path, connector);
                const auto restored = undo_settings(current, record.at("settings").at("changes"));
                if (restored != current) { write_settings(path, restored, connector); }
            }
        }
        const auto backup = root / ".backups" / (id + "-removed-" + unique_suffix());
        no_links(backup);
        fs::create_directories(backup.parent_path());
        fs::rename(root / id, backup);
        return {{"removed", true}, {"id", id}, {"backup_path", path_text(backup)}};
    }
    throw std::runtime_error("Unknown connection action");
}
}
