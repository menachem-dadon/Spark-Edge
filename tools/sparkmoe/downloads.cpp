// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "downloads.h"
#include "secrets.h"
#include "model-library.h"
#include "model-parts.h"
#include "download.h"
extern "C" {
#include "hash/sha256/sha256.h"
}
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <fstream>
#include <map>
#include <mutex>
#include <regex>
#include <set>
#include <thread>
#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincrypt.h>
#include <winhttp.h>
#endif

namespace sparkmoe {
using json = nlohmann::ordered_json;
namespace {
const char * const huggingface_off = "Hugging Face is turned off. Turn it on in Settings, Models and storage.";
// Hugging Face refused a file of a model that needs approval (gated): without an account (access-account), or the account has no access yet (access-terms).
struct access_error : std::runtime_error {
    explicit access_error(bool account)
        : std::runtime_error(account ? "Your Hugging Face account has no access to this model yet. Accept the model terms on its Hugging Face page, then try again."
                                     : "This model needs approval on Hugging Face. Connect your Hugging Face account in Settings, Models and storage, "
                                       "and accept the model terms on its Hugging Face page."),
          code(account ? "access-terms" : "access-account") {}
    std::string code;
};

std::string encode(const std::string & value, bool slash = false) {
    std::string result;
    const char hex[] = "0123456789ABCDEF";
    for (unsigned char c : value) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || (slash && c == '/')) result += c;
        else { result += '%'; result += hex[c >> 4]; result += hex[c & 15]; }
    }
    return result;
}
void validate_repo(const std::string & repo) {
    if (!std::regex_match(repo, std::regex("[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+")) || repo.size() > 180) throw std::runtime_error("Enter a Hugging Face repository as owner/model.");
}
bool valid_token(const std::string & token) {
    return token.size() >= 20 && token.size() <= 200 && std::regex_match(token, std::regex("hf_[A-Za-z0-9]+"));
}
int64_t unix_now() {
    return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}
#if defined(_WIN32)
std::wstring wide(const std::string & value) {
    const int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (!count && !value.empty()) throw std::runtime_error("Invalid URL encoding.");
    std::wstring result(count, 0);
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), count);
    return result;
}
struct internet_handle {
    HINTERNET value = nullptr;
    explicit internet_handle(HINTERNET handle) : value(handle) { if (!value) throw std::runtime_error("Cannot connect. Check the network and try again."); }
    ~internet_handle() { WinHttpCloseHandle(value); }
};
std::string header(HINTERNET request, DWORD name) {
    DWORD size = 0;
    WinHttpQueryHeaders(request, name, WINHTTP_HEADER_NAME_BY_INDEX, nullptr, &size, nullptr);
    if (!size || size > 65536) return {};
    std::wstring value(size / sizeof(wchar_t), 0);
    if (!WinHttpQueryHeaders(request, name, WINHTTP_HEADER_NAME_BY_INDEX, value.data(), &size, nullptr)) return {};
    value.resize(size / sizeof(wchar_t));
    std::string result;
    for (const auto c : value) {
        if (c > 127 || c == '\r' || c == '\n') throw std::runtime_error("Invalid download response header.");
        result += static_cast<char>(c);
    }
    return result;
}
// Follows redirects here, not in WinHTTP, so that the account token goes only to huggingface.co.
void get_https(std::string url, const std::string & headers,
        const std::function<bool(int, const std::string &, const std::string &, const std::string &)> & head,
        const std::function<bool(const char *, size_t)> & body, const std::string & token = {}) {
    for (int hop = 0; hop < 10; ++hop) {
        auto address = wide(url);
        URL_COMPONENTS parts{};
        parts.dwStructSize = sizeof(parts);
        parts.dwHostNameLength = parts.dwUrlPathLength = parts.dwExtraInfoLength = DWORD(-1);
        if (!WinHttpCrackUrl(address.c_str(), static_cast<DWORD>(address.size()), 0, &parts) || parts.nScheme != INTERNET_SCHEME_HTTPS) throw std::runtime_error("An HTTPS download URL is required.");
        const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
        const std::wstring path = std::wstring(parts.lpszUrlPath, parts.dwUrlPathLength) + std::wstring(parts.lpszExtraInfo, parts.dwExtraInfoLength);
        internet_handle session(WinHttpOpen(L"Spark Edge", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
        WinHttpSetTimeouts(session.value, 10000, 10000, 10000, 10000);
        internet_handle connection(WinHttpConnect(session.value, host.c_str(), parts.nPort, 0));
        internet_handle request(WinHttpOpenRequest(connection.value, L"GET", path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE));
        DWORD feature = WINHTTP_DISABLE_REDIRECTS;
        WinHttpSetOption(request.value, WINHTTP_OPTION_DISABLE_FEATURE, &feature, sizeof(feature));
        DWORD auth = WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
        WinHttpSetOption(request.value, WINHTTP_OPTION_AUTOLOGON_POLICY, &auth, sizeof(auth));
        std::string all = headers;
        if (!token.empty() && host == L"huggingface.co" && parts.nPort == INTERNET_DEFAULT_HTTPS_PORT) all += "Authorization: Bearer " + token + "\r\n";
        const auto extra = wide(all);
        if (!WinHttpSendRequest(request.value, extra.c_str(), static_cast<DWORD>(extra.size()), nullptr, 0, 0, 0) || !WinHttpReceiveResponse(request.value, nullptr)) throw std::runtime_error("Download connection failed. Check the network and try again.");
        DWORD status = 0, size = sizeof(status);
        WinHttpQueryHeaders(request.value, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &status, &size, nullptr);
        if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
            const auto location = header(request.value, WINHTTP_QUERY_LOCATION);
            if (location.rfind("https://", 0) == 0) url = location;
            else if (!location.empty() && location[0] == '/' && (location.size() < 2 || location[1] != '/')) {
                std::string name;
                for (const auto c : host) name += static_cast<char>(c);
                url = "https://" + name + (parts.nPort == INTERNET_DEFAULT_HTTPS_PORT ? "" : ":" + std::to_string(parts.nPort)) + location;
            } else throw std::runtime_error("The download server sent an unsafe redirect.");
            continue;
        }
        if (!head(static_cast<int>(status), header(request.value, WINHTTP_QUERY_CONTENT_LENGTH), header(request.value, WINHTTP_QUERY_ETAG), header(request.value, WINHTTP_QUERY_CONTENT_RANGE))) return;
        std::vector<char> buffer(65536);
        DWORD received = 0;
        while (true) {
            if (!WinHttpReadData(request.value, buffer.data(), static_cast<DWORD>(buffer.size()), &received)) throw std::runtime_error("The download was interrupted. Resume to try again.");
            if (!received || !body(buffer.data(), received)) return;
        }
    }
    throw std::runtime_error("The download server sent too many redirects.");
}
#else
void get_https(std::string, const std::string &,
        const std::function<bool(int, const std::string &, const std::string &, const std::string &)> &,
        const std::function<bool(const char *, size_t)> &, const std::string & = {}) {
    throw std::runtime_error("In-app downloads are available in the Windows desktop build. Download the GGUF files and add their folder.");
}
#endif
json remote_json(const std::string & url, const std::string & token = {}) {
    std::string content;
    get_https(url, "Accept: application/json\r\n", [&](int status, const auto &, const auto &, const auto &) {
        if (status == 401 || status == 403) throw access_error(!token.empty());
        if (status != 200) throw std::runtime_error("Hugging Face returned HTTP " + std::to_string(status) + ". Check the repository and access requirements.");
        return true;
    }, [&](const char * data, size_t size) {
        if (content.size() + size > 8 * 1024 * 1024) throw std::runtime_error("The repository listing is too large. Paste a direct GGUF download link.");
        content.append(data, size);
        return true;
    }, token);
    return json::parse(content);
}
const std::regex & resolve_pattern() {
    static const std::regex pattern(R"(https://huggingface\.co/([A-Za-z0-9_-]+/[A-Za-z0-9_.-]+)/resolve/([A-Za-z0-9_.-]+)/([A-Za-z0-9_./%+-]+\.gguf))");
    return pattern;
}
std::vector<std::string> download_urls(const std::string & url) {
    if (url.size() > 2048 || !std::regex_match(url, resolve_pattern()) || url.find("..") != std::string::npos) throw std::runtime_error("Paste a public Hugging Face GGUF download link ending in .gguf.");
    std::smatch split;
    if (std::regex_search(url, split, std::regex("-[0-9]{5}-of-([0-9]{5})\\.gguf$")) && std::stoi(split[1].str()) > 1024) throw std::runtime_error("This download has too many model parts.");
    const auto parts = common_download_get_all_parts(url);
    if (parts.size() > 1024) throw std::runtime_error("This download has too many model parts.");
    return parts;
}
// The file path inside the repository, as Hugging Face lists it.
std::string repository_path(const std::string & url) {
    std::smatch match;
    return std::regex_match(url, match, resolve_pattern()) ? match[3].str() : std::string();
}
std::string lowercase(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return value;
}
// A separate MTP file of a model: "mtp" or "nextn" as a word of the file name.
bool mtp_file(const std::string & name) {
    static const std::regex pattern(R"((^|[-_./])(mtp|nextn)([-_.]|$))", std::regex::icase);
    const auto slash = name.rfind('/');
    return std::regex_search(name.substr(slash == std::string::npos ? 0 : slash + 1), pattern);
}

// The kind of a maker image by its first bytes: png, jpg, webp, or an empty string for anything else.
std::string image_type(const std::string & data) {
    if (data.size() > 8 && data.compare(0, 8, std::string("\x89PNG\r\n\x1a\n", 8)) == 0) return "png";
    if (data.size() > 3 && data.compare(0, 3, std::string("\xff\xd8\xff", 3)) == 0) return "jpg";
    if (data.size() > 12 && data.compare(0, 4, "RIFF") == 0 && data.compare(8, 4, "WEBP") == 0) return "webp";
    return {};
}

// Keeps the maker of a downloaded model in the note of its folder, and the image of the maker next to it, for a
// maker the app has no logo for. It runs only here, while the model comes from Hugging Face anyway. A failure leaves
// the folder as it was.
void save_maker(const std::filesystem::path & folder, const std::string & url, const std::string & token) {
    std::smatch match;
    if (!std::regex_match(url, match, resolve_pattern())) return;
    const auto repo = match[1].str();
    json model = json::object();
    try { model = remote_json("https://huggingface.co/api/models/" + repo, token); } catch (...) {}
    const auto maker = download_maker(model, repo);
    if (maker.empty()) return;
    json source = {{"repo", repo}, {"maker", maker}};
    const auto card = model.is_object() ? model.value("cardData", json(nullptr)) : json(nullptr);
    if (card.is_object()) {
        const auto relation = card.value("base_model_relation", json(nullptr));
        if (relation == "quantized" || relation == "finetune" || relation == "adapter" || relation == "merge") source["relation"] = relation;
    }
    const auto base = quantized_from(model);
    if (!base.empty()) source["base"] = base;
    atomic_write(folder / ".spark-edge-source.json", source.dump(), false);
    std::string address;
    for (const std::string kind : {"organizations", "users"}) {
        try { address = remote_json("https://huggingface.co/api/" + kind + "/" + maker + "/avatar").value("avatarUrl", std::string()); } catch (...) {}
        if (!address.empty()) break;
    }
    if (address.rfind("https://cdn-avatars.huggingface.co/", 0) != 0 || address.size() > 1024) return;
    std::string image;
    try {
        get_https(address, "", [](int status, const auto &, const auto &, const auto &) { return status == 200; }, [&](const char * data, size_t size) {
            if (image.size() + size > maker_image_limit) throw std::runtime_error("The image is too large.");
            image.append(data, size);
            return true;
        });
    } catch (...) { return; }
    const auto type = image_type(image);
    if (type.empty()) return;
    for (const char * other : {"png", "jpg", "webp"}) {
        std::error_code error;
        if (type != other) std::filesystem::remove(folder / (std::string(".spark-edge-maker.") + other), error);
    }
    atomic_write(folder / (".spark-edge-maker." + type), image, false);
}
}

std::string download_maker(const json & model, const std::string & repo) {
    static const std::regex account(R"([A-Za-z0-9][A-Za-z0-9_.-]{0,95})");
    auto owner = [&](const std::string & id) {
        const auto slash = id.find('/');
        const auto name = slash == std::string::npos ? std::string() : id.substr(0, slash);
        return std::regex_match(name, account) && name.find("..") == std::string::npos ? name : std::string();
    };
    json base = nullptr;
    if (model.is_object() && model.contains("cardData") && model["cardData"].is_object()) base = model["cardData"].value("base_model", json(nullptr));
    if (base.is_array() && !base.empty()) base = base[0];
    if (base.is_string()) {
        const auto found = owner(base.get<std::string>());
        if (!found.empty()) return found;
    }
    return owner(repo);
}

std::string quantized_from(const json & model) {
    static const std::regex tag(R"(base_model:quantized:([A-Za-z0-9][A-Za-z0-9_.-]{0,95}/[A-Za-z0-9_.-]{1,96}))");
    const auto tags = model.is_object() ? model.value("tags", json(nullptr)) : json(nullptr);
    if (!tags.is_array()) return {};
    for (const auto & item : tags) {
        std::smatch match;
        const auto text = item.is_string() ? item.get<std::string>() : std::string();
        if (std::regex_match(text, match, tag) && text.find("..") == std::string::npos) return match[1].str();
    }
    return {};
}

std::string file_sha256(const std::filesystem::path & path, const std::function<bool(uint64_t)> & progress) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) throw std::runtime_error("Cannot read the downloaded file to check it.");
    sha256_t state;
    sha256_init(&state);
    std::vector<char> data(1 << 20);
    uint64_t total = 0, reported = 0;
    while (stream.read(data.data(), static_cast<std::streamsize>(data.size())) || stream.gcount()) {
        sha256_update(&state, reinterpret_cast<const unsigned char *>(data.data()), static_cast<size_t>(stream.gcount()));
        total += static_cast<uint64_t>(stream.gcount());
        if (progress && total - reported >= (16u << 20)) {
            reported = total;
            if (!progress(total)) return {};
        }
    }
    if (!stream.eof()) throw std::runtime_error("Reading the downloaded file failed.");
    if (progress && !progress(total)) return {};
    std::array<unsigned char, SHA256_DIGEST_SIZE> digest{};
    sha256_final(&state, digest.data());
    std::string hex;
    constexpr char digits[] = "0123456789abcdef";
    for (const auto byte : digest) {
        hex.push_back(digits[byte >> 4]);
        hex.push_back(digits[byte & 15]);
    }
    return hex;
}

std::string quant_label(const std::string & filename) {
    return quant_of_name(filename);
}

void https_download(const std::string & url, const std::function<void(const char *, size_t)> & consume) {
    get_https(url, "Accept: application/json, application/octet-stream\r\n",
        [](int status, const auto &, const auto &, const auto &) {
            if (status != 200) throw std::runtime_error("Download returned HTTP " + std::to_string(status));
            return true;
        },
        [&](const char * bytes, size_t count) { consume(bytes, count); return true; });
}

void https_read(const std::string & url, uint64_t offset, const std::function<void(uint64_t)> & start, const std::function<bool(const char *, size_t)> & body) {
    std::string headers = "Accept-Encoding: identity\r\n";
    if (offset) headers += "Range: bytes=" + std::to_string(offset) + "-\r\n";
    get_https(url, headers, [&](int status, const auto &, const auto &, const auto & range) {
        const bool rest = status == 206 && offset && range.rfind("bytes " + std::to_string(offset) + "-", 0) == 0;
        if (status != 200 && !rest) throw std::runtime_error("Download returned HTTP " + std::to_string(status));
        start(rest ? offset : 0);
        return true;
    }, body);
}

struct downloads::impl {
    std::filesystem::path data, default_directory, settings, token_path;
    std::function<void(const std::filesystem::path &)> imported;
    std::mutex mutex;
    std::condition_variable changed;
    json jobs = json::array();
    json options = {{"verify", true}, {"huggingface", true}, {"directory", ""}, {"account", ""}};
    std::string token;
    std::atomic<bool> stopping{false}, paused{false};
    std::string active;
    std::set<std::string> removed;
    std::thread worker;
    uint64_t sequence = 0;

    impl(const std::filesystem::path & folder, std::function<void(const std::filesystem::path &)> callback) :
            data(folder), default_directory(folder / "models"), settings(folder / "downloads.json"),
            token_path(folder / "huggingface-token.bin"), imported(std::move(callback)) {
        if (std::filesystem::exists(settings)) {
            try {
                std::ifstream input(settings);
                auto saved = json::parse(input);
                sequence = saved.value("sequence", uint64_t(0));
                const auto saved_options = saved.value("options", json::object());
                for (const auto & key : {"verify", "huggingface"}) if (saved_options.contains(key) && saved_options[key].is_boolean()) options[key] = saved_options[key];
                for (const auto & key : {"directory", "account"}) if (saved_options.contains(key) && saved_options[key].is_string()) options[key] = saved_options[key];
                for (auto job : saved.value("jobs", json::array())) {
                    if (!std::regex_match(job.value("id", ""), std::regex("download-[0-9]+"))) continue;
                    download_urls(job.value("url", ""));
                    const auto status = job.value("status", "");
                    if (status == "downloading" || status == "queued" || status == "verifying") job["status"] = "paused";
                    jobs.push_back(std::move(job));
                }
            } catch (...) { std::filesystem::copy_file(settings, settings.parent_path() / "downloads-recovery.json", std::filesystem::copy_options::skip_existing); }
        }
        try {
            if (std::filesystem::is_regular_file(token_path)) {
                std::ifstream input(token_path, std::ios::binary);
                const std::string sealed((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
                token = unprotect_secret(sealed);
                if (!valid_token(token)) token.clear();
            }
        } catch (...) { token.clear(); }
        if (token.empty()) options["account"] = "";
        worker = std::thread([this]() { run(); });
    }
    ~impl() { stopping = true; changed.notify_all(); if (worker.joinable()) worker.join(); }
    void save() { atomic_write(settings, json({{"sequence", sequence}, {"options", options}, {"jobs", jobs}}).dump(2)); }
    std::filesystem::path directory() const {
        const auto chosen = options.value("directory", "");
        return chosen.empty() ? default_directory : std::filesystem::u8path(chosen);
    }
    json settings_json() const {
        return {{"verify", options["verify"]}, {"huggingface", options["huggingface"]}, {"directory", directory().u8string()},
            {"default_directory", default_directory.u8string()}, {"custom_directory", !options.value("directory", "").empty()},
            {"account", {{"connected", !token.empty()}, {"name", options.value("account", "")}}}};
    }
    // The list keeps finished downloads out of sight, so the oldest of them make room for a new one.
    void make_room() {
        while (jobs.size() >= 256) {
            const auto oldest = std::find_if(jobs.begin(), jobs.end(), [](const json & job) { return job.value("status", "") == "completed"; });
            if (oldest == jobs.end()) throw std::runtime_error("Too many downloads are in the list. Remove some of them first.");
            jobs.erase(oldest);
        }
    }
    json & find(const std::string & id) {
        for (auto & job : jobs) if (job["id"] == id) return job;
        throw std::runtime_error("Download not found.");
    }
    void update(const std::string & id, const json & fields, bool persist = false) {
        std::lock_guard<std::mutex> lock(mutex);
        find(id).update(fields);
        if (persist) save();
    }
    std::filesystem::path job_folder(const json & job) const {
        const auto saved = job.value("folder", "");
        return saved.empty() ? default_directory / job["id"].get<std::string>() : std::filesystem::u8path(saved);
    }
    // The expected SHA-256 of each file of the repository revision, as Hugging Face lists it.
    std::map<std::string, std::string> expected_hashes(const std::string & url, const std::string & key) {
        std::map<std::string, std::string> result;
        std::smatch match;
        if (!std::regex_match(url, match, resolve_pattern())) return result;
        const auto model = remote_json("https://huggingface.co/api/models/" + match[1].str() + "/revision/" + match[2].str() + "?blobs=true", key);
        static const std::regex hex64("[0-9a-f]{64}");
        for (const auto & item : model.value("siblings", json::array())) {
            const auto lfs = item.value("lfs", json::object());
            const auto sha = lfs.is_object() ? lfs.value("sha256", "") : std::string();
            if (std::regex_match(sha, hex64)) result[item.value("rfilename", "")] = sha;
        }
        return result;
    }
    void download(const json & job) {
        const auto id = job["id"].get<std::string>();
        const auto folder = job_folder(job);
        std::filesystem::create_directories(folder);
        // A part joins a model that is already here, in the folder of that model.
        const auto owner = std::filesystem::u8path(job.value("part_of", ""));
        if (owner.empty()) {
            // The repository of the files, so the library can name a model whose file has no name in its metadata.
            std::smatch match;
            const auto url = job["url"].get<std::string>();
            if (std::regex_match(url, match, resolve_pattern())) {
                std::ofstream source(folder / ".spark-edge-source.json", std::ios::binary | std::ios::trunc);
                source << json({{"repo", match[1].str()}}).dump();
            }
        }
        std::string key;
        bool verify;
        {
            std::lock_guard<std::mutex> lock(mutex);
            key = token;
            verify = options.value("verify", true);
        }
        auto urls = download_urls(job["url"].get<std::string>());
        const auto model_parts = urls.size();
        for (const auto & extra : job.value("extra_urls", json::array())) urls.push_back(extra.get<std::string>());
        uint64_t complete = 0;
        std::filesystem::path first;
        std::vector<std::pair<std::string, std::filesystem::path>> files;
        auto last_rate = std::chrono::steady_clock::now();
        uint64_t last_bytes = 0;
        double rate = 0;
        for (size_t index = 0; index < urls.size(); ++index) {
            const auto & url = urls[index];
            if (stopping || paused) break;
            auto name = url.substr(url.rfind('/') + 1);
            if (name.size() > 220 || name.find('%') != std::string::npos || name.find_first_of("\\:") != std::string::npos) throw std::runtime_error("This filename is not supported. Download it in your browser and add the file.");
            // The library pairs a file named mtp-*.gguf with the model in its folder, as the MTP file of that model.
            if (index >= model_parts && mtp_file(name) && lowercase(name).rfind("mtp-", 0) != 0) name = "mtp-" + name;
            const auto target = folder / std::filesystem::u8path(name);
            if (first.empty()) first = target;
            files.emplace_back(url, target);
            if (std::filesystem::is_regular_file(target)) { inspect_model(target); complete += std::filesystem::file_size(target); continue; }
            const auto partial = folder / std::filesystem::u8path(name + ".partial");
            const auto etag_path = folder / std::filesystem::u8path(name + ".etag");
            uint64_t offset = std::filesystem::exists(partial) ? std::filesystem::file_size(partial) : 0;
            std::string etag;
            { std::ifstream saved(etag_path); std::getline(saved, etag); }
            std::string headers = "Accept-Encoding: identity\r\n";
            if (offset && !etag.empty()) headers += "Range: bytes=" + std::to_string(offset) + "-\r\nIf-Range: " + etag + "\r\n";
            else offset = 0;
            std::ofstream output;
            uint64_t expected = 0, received = offset;
            bool received_response = false;
            for (int attempt = 0; attempt < 2; ++attempt) {
                bool restart = false;
                get_https(url, headers, [&](int status, const auto & length, const auto & version, const auto & range) {
                    if (status == 416 && offset) {
                        if (!etag.empty() && version == etag && range == "bytes */" + std::to_string(offset)) {
                            inspect_model(partial);
                            expected = received = offset;
                            return false;
                        }
                        restart = true;
                        return false;
                    }
                    if (status == 401 || status == 403) throw access_error(!key.empty());
                    if (status != 200 && status != 206) throw std::runtime_error("Download returned HTTP " + std::to_string(status) + ". Check access or resume later.");
                    if (status == 200) offset = received = 0;
                    if (status == 206 && (offset == 0 || range.rfind("bytes " + std::to_string(offset) + "-", 0) != 0 || (!etag.empty() && version != etag))) { restart = true; return false; }
                    expected = length.empty() ? 0 : std::stoull(length) + offset;
                    std::error_code error;
                    const auto space = std::filesystem::space(folder, error);
                    if (!error && expected > offset && space.available < expected - offset + 64 * 1024 * 1024) throw std::runtime_error("There is not enough free disk space for this download.");
                    output.open(partial, std::ios::binary | (offset ? std::ios::app : std::ios::trunc));
                    if (!output) throw std::runtime_error("Cannot write the model download.");
                    atomic_write(etag_path, version, false);
                    update(id, {{"downloaded_bytes", complete + received}, {"total_bytes", complete + expected}});
                    return !stopping && !paused;
                }, [&](const char * bytes, size_t size) {
                    if (stopping || paused) return false;
                    if (!output.write(bytes, static_cast<std::streamsize>(size))) throw std::runtime_error("Cannot save the model. Check free disk space.");
                    received += size;
                    json fields = {{"downloaded_bytes", complete + received}, {"total_bytes", complete + expected}};
                    const auto now = std::chrono::steady_clock::now();
                    const double seconds = std::chrono::duration<double>(now - last_rate).count();
                    if (seconds >= 1.0) {
                        const uint64_t done = complete + received;
                        const double current = static_cast<double>(done - std::min(last_bytes, done)) / seconds;
                        rate = last_bytes ? rate * 0.6 + current * 0.4 : current;
                        last_bytes = done;
                        last_rate = now;
                        fields["bytes_per_second"] = static_cast<uint64_t>(rate);
                    }
                    update(id, fields);
                    return true;
                }, key);
                if (!restart) { received_response = true; break; }
                headers = "Accept-Encoding: identity\r\n";
                offset = received = 0;
            }
            if (!received_response) throw std::runtime_error("The server did not return a complete download. Try again later.");
            if (output.is_open()) { output.flush(); if (!output) throw std::runtime_error("Cannot finish writing the model file."); output.close(); }
            if (stopping || paused) break;
            if (expected && received != expected) throw std::runtime_error("Download is incomplete. Resume to try again.");
            inspect_model(partial);
            std::filesystem::rename(partial, target);
            complete += received;
        }
        if (stopping || paused) { update(id, {{"status", "paused"}, {"bytes_per_second", 0}}, true); return; }
        // Compare every file with the SHA-256 that Hugging Face lists, before the model goes into the library.
        std::string verdict = "skipped";
        if (verify) {
            update(id, {{"status", "verifying"}, {"verified_bytes", 0}, {"bytes_per_second", 0}});
            std::map<std::string, std::string> hashes;
            if (!owner.empty()) hashes[repository_path(job["url"].get<std::string>())] = job["sha256"].get<std::string>();
            else try { hashes = expected_hashes(job["url"].get<std::string>(), key); } catch (...) {}
            verdict = "passed";
            uint64_t checked = 0;
            for (const auto & [url, target] : files) {
                const auto size = std::filesystem::file_size(target);
                const auto found = hashes.find(repository_path(url));
                if (found == hashes.end()) { verdict = "unavailable"; checked += size; continue; }
                const auto actual = file_sha256(target, [&](uint64_t bytes) {
                    update(id, {{"verified_bytes", checked + bytes}});
                    return !stopping && !paused;
                });
                if (actual.empty()) { update(id, {{"status", "paused"}}, true); return; }
                if (actual != found->second) {
                    std::error_code error;
                    std::filesystem::remove(target, error);
                    update(id, {{"verify", "failed"}}, true);
                    throw std::runtime_error("The downloaded file does not match the file on Hugging Face, so it was deleted. Download it again.");
                }
                checked += size;
            }
        }
        if (owner.empty()) try { save_maker(folder, job["url"].get<std::string>(), key); } catch (...) {}
        if (!owner.empty()) first = owner;
        const auto models = discover_models(first);
        if (models.empty() || !models[0].value("available", false)) throw std::runtime_error("Model files are incomplete. Download all model parts.");
        imported(first);
        update(id, {{"status", "completed"}, {"path", first.u8string()}, {"downloaded_bytes", complete}, {"total_bytes", complete},
            {"error", ""}, {"verify", verdict}, {"completed_at", unix_now()}, {"bytes_per_second", 0}}, true);
    }
    void run() {
        while (!stopping) {
            json job;
            {
                std::unique_lock<std::mutex> lock(mutex);
                changed.wait(lock, [&]() { return stopping || std::any_of(jobs.begin(), jobs.end(), [](const auto & row) { return row.value("status", "") == "queued"; }); });
                if (stopping) return;
                for (auto & row : jobs) if (row.value("status", "") == "queued") { row["status"] = "downloading"; job = row; break; }
                active = job["id"].get<std::string>();
                paused = false;
            }
            try { download(job); }
            catch (const std::exception & error) {
                // the window shows a refused gated model with the way to get access
                const auto * access = dynamic_cast<const access_error *>(&error);
                try {
                    update(job["id"].get<std::string>(), {{"status", stopping || paused ? "paused" : "failed"}, {"error", error.what()},
                        {"error_code", access ? access->code : std::string()}, {"bytes_per_second", 0}}, true);
                } catch (...) {}
            }
            std::lock_guard<std::mutex> lock(mutex);
            active.clear();
            // A download removed while it ran: delete its folder now that nothing writes to it.
            if (removed.erase(job["id"].get<std::string>())) remove_folder(job);
        }
    }
    void remove_folder(const json & job) {
        const auto folder = job_folder(job);
        std::error_code error;
        if (!job.value("part_of", "").empty()) {
            // The folder belongs to the model, so only the unfinished file goes.
            for (const auto & suffix : {".partial", ".etag"}) std::filesystem::remove(folder / std::filesystem::u8path(job["filename"].get<std::string>() + suffix), error);
            return;
        }
        if (folder.filename().u8string() != job["id"].get<std::string>()) return;
        std::filesystem::remove_all(folder, error);
    }
    std::string key() {
        std::lock_guard<std::mutex> lock(mutex);
        if (!options.value("huggingface", true)) throw std::runtime_error(huggingface_off);
        return token;
    }
    std::string read(const std::string & url, uint64_t limit) {
        if (url.rfind("https://huggingface.co/", 0) != 0) throw std::runtime_error("This address is not on Hugging Face.");
        std::string content;
        get_https(url, "Accept-Encoding: identity\r\nRange: bytes=0-" + std::to_string(limit - 1) + "\r\n", [](int status, const auto &, const auto &, const auto &) {
            if (status == 401 || status == 403 || status == 404 || status == 410) throw not_there("Hugging Face returned HTTP " + std::to_string(status) + ".");
            if (status != 200 && status != 206) throw std::runtime_error("Hugging Face returned HTTP " + std::to_string(status) + ".");
            return true;
        }, [&](const char * bytes, size_t size) {
            content.append(bytes, static_cast<size_t>(std::min<uint64_t>(size, limit - content.size())));
            return content.size() < limit && !stopping;
        }, key());
        return content;
    }
    json search(const std::string & query) {
        if (query.size() < 2 || query.size() > 160) throw std::runtime_error("Enter at least two characters to search.");
        const auto rows = remote_json("https://huggingface.co/api/models?filter=gguf&limit=20&sort=downloads&direction=-1&search=" + encode(query), key());
        json models = json::array();
        for (const auto & row : rows) {
            json tags = json::array();
            for (const auto & tag : row.value("tags", json::array())) if (tag.is_string() && tag.get<std::string>().size() < 80) tags.push_back(tag);
            models.push_back({{"id", row.value("id", "")}, {"downloads", row.value("downloads", 0)}, {"likes", row.value("likes", 0)},
                {"pipeline_tag", row.value("pipeline_tag", "")}, {"tags", tags}});
        }
        return {{"models", models}};
    }
    json catalog(const std::string & repo) {
        validate_repo(repo);
        const auto token = key();
        const auto model = remote_json("https://huggingface.co/api/models/" + repo + "?blobs=true", token);
        const auto revision = model.value("sha", "main");
        static const std::regex part(R"(^(.*)-([0-9]{5})-of-([0-9]{5})\.gguf$)", std::regex::icase);
        std::map<std::string, uint64_t> group_size;
        for (const auto & item : model.value("siblings", json::array())) {
            const auto name = item.value("rfilename", "");
            std::smatch match;
            if (std::regex_match(name, match, part)) group_size[match[1].str()] += item.value("size", uint64_t(0));
        }
        json files = json::array(), projectors = json::array(), mtp_files = json::array();
        for (const auto & item : model.value("siblings", json::array())) {
            const auto name = item.value("rfilename", "");
            if (name.size() < 5 || lowercase(name.substr(name.size() - 5)) != ".gguf") continue;
            const auto url = "https://huggingface.co/" + repo + "/resolve/" + revision + "/" + encode(name, true);
            const auto lfs = item.value("lfs", json::object());
            const auto sha = lfs.is_object() ? lfs.value("sha256", "") : std::string();
            if (projector_file(name)) {
                projectors.push_back({{"name", name}, {"url", url}, {"size_bytes", item.value("size", uint64_t(0))}, {"quant", quant_label(name)}});
                continue;
            }
            if (mtp_file(name) && !std::regex_match(name, part)) {
                mtp_files.push_back({{"name", name}, {"url", url}, {"size_bytes", item.value("size", uint64_t(0))}, {"quant", quant_label(name)}});
                continue;
            }
            std::smatch match;
            int parts = 1;
            uint64_t size = item.value("size", uint64_t(0));
            if (std::regex_match(name, match, part)) {
                if (match[2].str() != "00001") continue;
                parts = std::stoi(match[3].str());
                size = group_size[match[1].str()];
            }
            files.push_back({{"name", name}, {"url", url}, {"size_bytes", size}, {"parts", parts}, {"quant", quant_label(name)}, {"sha256", sha}});
        }
        const auto gguf = model.value("gguf", json::object());
        const bool has_gguf = gguf.is_object();
        const auto architecture = has_gguf ? gguf.value("architecture", "") : std::string();
        const auto chat_template = has_gguf ? gguf.value("chat_template", "") : std::string();
        const auto gated = model.value("gated", json(false));
        const bool needs_approval = !(gated.is_boolean() && !gated.get<bool>());
        // A model that needs approval: one byte of its first file tells whether this computer may download it.
        std::string access = needs_approval ? "unknown" : "open";
        if (needs_approval && !files.empty()) {
            try {
                get_https(files[0]["url"].get<std::string>(), "Range: bytes=0-0\r\nAccept-Encoding: identity\r\n", [&](int status, const auto &, const auto &, const auto &) {
                    access = status == 401 || status == 403 ? (token.empty() ? "account" : "terms") : status == 200 || status == 206 ? "ok" : "unknown";
                    return false;
                }, [](const char *, size_t) { return false; }, token);
            } catch (const std::exception &) {}
        }
        std::smatch active;
        const bool named_active = std::regex_search(repo, active, std::regex(R"([-_.]A([0-9]+(?:\.[0-9]+)?)B(?:[-_.]|$))"));
        // Hugging Face counts every tensor, also the lookup tables (PLE) and the MTP layers that the published size leaves out.
        // Then the size in the name tells more: "35B-A3B" or "E4B".
        json params = has_gguf ? gguf.value("total", json(nullptr)) : json(nullptr);
        std::smatch size;
        if (params.is_number() && std::regex_search(repo, size, std::regex(R"([-_.](?:([0-9]+(?:\.[0-9]+)?)B-A[0-9.]+B|E([0-9]+(?:\.[0-9]+)?)B)(?:[-_.]|$))"))) {
            const double named = std::stod(size[size[1].matched ? 1 : 2].str()) * 1e9;
            if (params.get<double>() > named * 1.2) params = static_cast<uint64_t>(named);
        }
        const auto pipeline = model.value("pipeline_tag", "");
        return {{"repo", repo}, {"revision", revision}, {"files", files}, {"projectors", projectors}, {"mtp_files", mtp_files},
            {"model_card_url", "https://huggingface.co/" + repo}, {"gated", needs_approval}, {"access", access},
            {"downloads", model.value("downloads", 0)}, {"likes", model.value("likes", 0)}, {"pipeline_tag", model.value("pipeline_tag", "")},
            {"architecture", architecture}, {"params", params}, {"base_model", quantized_from(model)},
            {"context_length", has_gguf ? gguf.value("context_length", json(nullptr)) : json(nullptr)},
            {"supports_tools", chat_template.empty() ? json(nullptr) : json(chat_template.find("tools") != std::string::npos)},
            {"supports_reasoning", chat_template.empty() ? json(nullptr) : json(chat_template.find("<think>") != std::string::npos ||
                chat_template.find("enable_thinking") != std::string::npos || chat_template.find("reasoning_content") != std::string::npos)},
            {"supports_audio", pipeline.find("audio") != std::string::npos || pipeline == "any-to-any"},
            {"supports_vision", !projectors.empty() || model.value("pipeline_tag", "") == "image-text-to-text"},
            {"moe", lowercase(architecture).find("moe") != std::string::npos || named_active},
            {"active_params", named_active ? json(static_cast<uint64_t>(std::stod(active[1].str()) * 1e9)) : json(nullptr)}};
    }
    json connect(const std::string & candidate) {
        if (!valid_token(candidate)) throw std::runtime_error("Paste a Hugging Face access token. It starts with hf_.");
        std::string body;
        get_https("https://huggingface.co/api/whoami-v2", "Accept: application/json\r\n", [](int status, const auto &, const auto &, const auto &) {
            if (status == 401 || status == 403) throw std::runtime_error("Hugging Face did not accept this token. Create a read token in your Hugging Face settings and try again.");
            if (status != 200) throw std::runtime_error("Hugging Face returned HTTP " + std::to_string(status) + ". Try again later.");
            return true;
        }, [&](const char * bytes, size_t size) {
            if (body.size() + size > 1024 * 1024) throw std::runtime_error("The account response is too large.");
            body.append(bytes, size);
            return true;
        }, candidate);
        const auto account = json::parse(body).value("name", "");
        const auto sealed = protect_secret(candidate);
        std::lock_guard<std::mutex> lock(mutex);
        atomic_write(token_path, sealed, false);
        token = candidate;
        options["account"] = account;
        save();
        return settings_json();
    }
};

downloads::downloads(const std::filesystem::path & data, std::function<void(const std::filesystem::path &)> callback) : state(std::make_unique<impl>(data, std::move(callback))) {}
downloads::~downloads() = default;
std::string downloads::read(const std::string & url, uint64_t limit) { return state->read(url, limit); }
bool downloads::connected() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return state->options.value("huggingface", true);
}
void downloads::add_part(const json & part, const std::filesystem::path & model) {
    std::lock_guard<std::mutex> lock(state->mutex);
    if (!state->options.value("huggingface", true)) throw std::runtime_error(huggingface_off);
    const auto url = part.at("url").get<std::string>();
    const auto owner = model.u8string();
    download_urls(url);
    for (auto & job : state->jobs) {
        if (job["url"] != url || job.value("part_of", "") != owner) continue;
        if (job["status"] == "completed") job["status"] = "queued"; // the file was deleted since
        else if (job["status"] == "failed" || (job["status"] == "paused" && state->active != job["id"])) job["status"] = "queued";
        job["error"] = job["error_code"] = "";
        state->save();
        state->changed.notify_all();
        return;
    }
    state->make_room();
    const auto file = part.at("file").get<std::string>();
    state->jobs.push_back({{"id", "download-" + std::to_string(++state->sequence)}, {"url", url}, {"filename", file}, {"quant", quant_label(file)},
        {"extra_urls", json::array()}, {"folder", model.parent_path().u8string()}, {"part_of", owner}, {"adds", {{"vision", part.at("vision")}, {"audio", part.at("audio")}}}, {"sha256", part.at("sha256")}, {"status", "queued"},
        {"downloaded_bytes", 0}, {"total_bytes", part.at("size_bytes")}, {"verified_bytes", 0}, {"bytes_per_second", 0}, {"verify", ""}, {"error", ""},
        {"error_code", ""}, {"path", ""}, {"created_at", unix_now()}, {"completed_at", nullptr}});
    try { state->save(); } catch (...) { state->jobs.erase(state->jobs.end() - 1); throw; }
    state->changed.notify_all();
}

json downloads::dispatch(const std::string & action, const json & input) {
    if (action == "search") return state->search(input.value("q", ""));
    if (action == "catalog") return state->catalog(input.value("repo", ""));
    if (action == "connect") return state->connect(input.value("token", ""));
    std::lock_guard<std::mutex> lock(state->mutex);
    if (action == "settings") return state->settings_json();
    // Only for a settings export that the user asked to include secrets in. No route of the manager sends this action.
    if (action == "token") return {{"token", state->token}};
    if (action == "set-settings") {
        auto next = state->options;
        for (const auto & key : {"verify", "huggingface"}) {
            if (!input.contains(key)) continue;
            if (!input[key].is_boolean()) throw std::runtime_error("Download settings must be on or off.");
            next[key] = input[key];
        }
        if (input.contains("directory")) {
            if (!input["directory"].is_string()) throw std::runtime_error("Choose a full folder path for downloads.");
            const auto value = input["directory"].get<std::string>();
            if (!value.empty()) {
                const auto folder = std::filesystem::u8path(value);
                if (!folder.is_absolute() || value.size() > 1024) throw std::runtime_error("Choose a full folder path for downloads.");
                std::error_code error;
                std::filesystem::create_directories(folder, error);
                if (!std::filesystem::is_directory(folder, error)) throw std::runtime_error("Spark Edge cannot use this download folder.");
            }
            next["directory"] = value;
        }
        const auto previous = state->options;
        state->options = next;
        try { state->save(); } catch (...) { state->options = previous; throw; }
        return state->settings_json();
    }
    if (action == "disconnect") {
        std::error_code error;
        std::filesystem::remove(state->token_path, error);
        if (error) throw std::runtime_error("Cannot remove the saved token.");
        state->token.clear();
        state->options["account"] = "";
        state->save();
        return state->settings_json();
    }
    if (action == "add") {
        if (!state->options.value("huggingface", true)) throw std::runtime_error(huggingface_off);
        auto url = input.value("url", "");
        const auto query = url.find('?');
        if (query != std::string::npos) url.resize(query);
        const auto urls = download_urls(url);
        json extra = json::array();
        for (const auto & item : input.value("extra_urls", json::array())) {
            if (!item.is_string() || extra.size() >= 2) throw std::runtime_error("A download can add at most two extra files.");
            const auto value = item.get<std::string>();
            if (value.size() > 2048 || !std::regex_match(value, resolve_pattern()) || value.find("..") != std::string::npos || value.find("-of-") != std::string::npos) {
                throw std::runtime_error("Paste a public Hugging Face GGUF download link ending in .gguf.");
            }
            extra.push_back(value);
        }
        for (auto job = state->jobs.begin(); job != state->jobs.end();) {
            if ((*job)["url"] != url) { ++job; continue; }
            if ((*job)["status"] != "completed") throw std::runtime_error("This download is already in the list.");
            const auto path = job->value("path", "");
            std::error_code error;
            // The window shows the model that is here instead of a second copy of it.
            if (!path.empty() && std::filesystem::is_regular_file(std::filesystem::u8path(path), error)) return {{"jobs", state->jobs}, {"directory", state->directory().u8string()}, {"here", path}};
            job = state->jobs.erase(job);
        }
        state->make_room();
        const auto id = "download-" + std::to_string(++state->sequence);
        state->jobs.push_back({{"id", id}, {"url", url}, {"filename", urls[0].substr(urls[0].rfind('/') + 1)}, {"quant", quant_label(urls[0])},
            {"extra_urls", extra}, {"folder", (state->directory() / id).u8string()}, {"status", "queued"}, {"downloaded_bytes", 0},
            {"total_bytes", 0}, {"verified_bytes", 0}, {"bytes_per_second", 0}, {"verify", ""}, {"error", ""}, {"error_code", ""}, {"path", ""},
            {"created_at", unix_now()}, {"completed_at", nullptr}});
        try { state->save(); } catch (...) { state->jobs.erase(state->jobs.end() - 1); throw; }
        state->changed.notify_all();
    } else if (action == "pause" || action == "resume") {
        auto & job = state->find(input.value("id", ""));
        if (job["status"] == "completed") throw std::runtime_error("This download is complete.");
        if (action == "pause") {
            if (state->active == job["id"]) state->paused = true;
            else job["status"] = "paused";
        } else {
            if (state->active == job["id"]) throw std::runtime_error("Wait for the download to pause before resuming.");
            job["status"] = "queued"; job["error"] = ""; job["error_code"] = "";
            state->changed.notify_all();
        }
        state->save();
    } else if (action == "remove") {
        // Stops a running download and deletes its unfinished files; a finished model stays in its folder and in the library.
        const auto id = input.value("id", "");
        const auto found = std::find_if(state->jobs.begin(), state->jobs.end(), [&](const json & job) { return job["id"] == id; });
        if (found == state->jobs.end()) throw std::runtime_error("Download not found.");
        const json copy = *found;
        const auto position = found - state->jobs.begin();
        state->jobs.erase(found);
        try { state->save(); } catch (...) { state->jobs.insert(state->jobs.begin() + position, copy); throw; }
        if (state->active == id) { state->removed.insert(id); state->paused = true; }
        else if (copy["status"] != "completed") state->remove_folder(copy);
    } else if (action != "list") throw std::runtime_error("Unknown download action.");
    return {{"jobs", state->jobs}, {"directory", state->directory().u8string()}};
}
}
