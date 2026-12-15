// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "access-keys.h"
#include "model-library.h"
#include "secrets.h"
#include "hash/hash.h"
#include <algorithm>
#include <cctype>
#include <array>
#include <chrono>
#include <fstream>
#include <random>
#include <stdexcept>

namespace sparkmoe {
using json = nlohmann::ordered_json;

namespace {
constexpr size_t max_keys = 50;
constexpr size_t max_name = 60;
// The time of the last use is written at most this often.
constexpr int64_t used_step_ms = 60 * 1000;

int64_t wall_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string digest(const std::string & value) { return hash_sha256_hex(value.data(), value.size()); }

// Random letters and digits from the random source of the system.
std::string random_text(size_t size) {
    static constexpr char letters[] = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    std::random_device source;
    std::uniform_int_distribution<size_t> pick(0, sizeof(letters) - 2);
    std::string text;
    while (text.size() < size) text.push_back(letters[pick(source)]);
    return text;
}

// Takes the same time wherever the first difference is.
bool same(const std::string & a, const std::string & b) {
    unsigned char difference = a.size() == b.size() ? 0 : 1;
    for (size_t i = 0; i < std::min(a.size(), b.size()); ++i) difference |= static_cast<unsigned char>(a[i] ^ b[i]);
    return difference == 0;
}

std::string trim(const std::string & value) {
    const auto first = value.find_first_not_of(" \t");
    return first == std::string::npos ? std::string() : value.substr(first, value.find_last_not_of(" \t") - first + 1);
}

size_t characters(const std::string & text) {
    return static_cast<size_t>(std::count_if(text.begin(), text.end(), [](unsigned char c) { return (c & 0xc0) != 0x80; }));
}
}

access_keys::access_keys(std::filesystem::path path) : file(std::move(path)) {
    std::error_code error;
    if (!std::filesystem::exists(file, error)) return;
    try {
        std::ifstream input(file, std::ios::binary);
        load(json::parse(input));
    } catch (const json::exception &) {
        // The network stays closed, and the unreadable file is kept.
        keys.clear();
        network_enabled = false;
        std::filesystem::rename(file, std::filesystem::path(file.native() + std::filesystem::path(".unreadable").native()), error);
    }
}

void access_keys::load(const json & saved) {
    for (const auto & row : saved.value("keys", json::array())) {
        key item;
        item.id = row.value("id", std::string());
        item.name = row.value("name", std::string());
        item.hint = row.value("hint", std::string());
        item.hash = row.value("sha256", std::string());
        item.created_ms = row.value("created_ms", int64_t(0));
        item.last_used_ms = item.saved_used_ms = row.value("last_used_ms", int64_t(0));
        if (!item.id.empty() && item.hash.size() == 64) keys.push_back(std::move(item));
    }
    const json stored = saved.value("connectors", json::object());
    for (const auto & row : stored.items()) {
        if (!row.value().is_string()) continue;
        try {
            hashes[row.key()] = digest(open_secret(row.value().get<std::string>()));
            connectors[row.key()] = row.value().get<std::string>();
        } catch (const std::exception &) {} // made for another Windows user: a new one is made on the next use
    }
    network_enabled = saved.value("network", false) && !keys.empty();
}

void access_keys::save_locked() {
    json rows = json::array();
    for (const auto & item : keys) {
        rows.push_back({{"id", item.id}, {"name", item.name}, {"hint", item.hint}, {"sha256", item.hash}, {"created_ms", item.created_ms}, {"last_used_ms", item.last_used_ms}});
    }
    atomic_write(file, json{{"version", 1}, {"network", network_enabled}, {"keys", rows}, {"connectors", connectors}}.dump(2) + '\n', false);
    for (auto & item : keys) item.saved_used_ms = item.last_used_ms;
}

json access_keys::list() const {
    std::lock_guard<std::mutex> lock(mutex);
    json rows = json::array();
    for (const auto & item : keys) {
        rows.push_back({{"id", item.id}, {"name", item.name}, {"hint", item.hint}, {"created_ms", item.created_ms},
            {"last_used_ms", item.last_used_ms ? json(item.last_used_ms) : json(nullptr)}});
    }
    return {{"keys", rows}, {"network", network_enabled}};
}

json access_keys::export_keys() const {
    std::lock_guard<std::mutex> lock(mutex);
    json rows = json::array();
    for (const auto & item : keys) rows.push_back({{"id", item.id}, {"name", item.name}, {"hint", item.hint}, {"sha256", item.hash}, {"created_ms", item.created_ms}});
    return rows;
}

size_t access_keys::import_keys(const json & rows) {
    if (!rows.is_array()) throw std::runtime_error("The keys of the settings file have an unknown format.");
    std::lock_guard<std::mutex> lock(mutex);
    size_t added = 0;
    for (const auto & row : rows) {
        if (!row.is_object() || keys.size() >= max_keys) continue;
        key item;
        item.id = row.value("id", std::string());
        item.name = trim(row.value("name", std::string()));
        item.hint = row.value("hint", std::string());
        item.hash = row.value("sha256", std::string());
        item.created_ms = row.value("created_ms", int64_t(0));
        const bool hex = std::all_of(item.hash.begin(), item.hash.end(), [](unsigned char c) { return std::isdigit(c) || (c >= 'a' && c <= 'f'); });
        if (item.id.empty() || item.id.size() > 64 || item.hash.size() != 64 || !hex || item.name.empty() || characters(item.name) > max_name) continue;
        const bool exists = std::any_of(keys.begin(), keys.end(), [&](const key & other) { return other.id == item.id || other.hash == item.hash; });
        if (exists) continue;
        keys.push_back(std::move(item));
        ++added;
    }
    if (added) save_locked();
    return added;
}

json access_keys::create(const std::string & value) {
    const auto name = trim(value);
    if (name.empty() || characters(name) > max_name || std::any_of(name.begin(), name.end(), [](unsigned char c) { return c < 0x20 || c == 0x7f; })) {
        throw std::runtime_error("Give the key a name of up to 60 characters.");
    }
    std::lock_guard<std::mutex> lock(mutex);
    if (keys.size() >= max_keys) throw std::runtime_error("There are already 50 keys. Cancel one that is not in use.");
    const auto secret = "sk-spark-" + random_text(40);
    key item;
    item.id = random_text(12);
    item.name = name;
    item.hint = "sk-spark-\xE2\x80\xA6" + secret.substr(secret.size() - 4);
    item.hash = digest(secret);
    item.created_ms = wall_ms();
    const auto id = item.id;
    keys.push_back(std::move(item));
    try { save_locked(); }
    catch (...) { keys.pop_back(); throw; }
    return {{"key", secret}, {"id", id}};
}

bool access_keys::remove(const std::string & id) {
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = std::find_if(keys.begin(), keys.end(), [&](const key & item) { return item.id == id; });
    if (found == keys.end()) return false;
    keys.erase(found);
    if (keys.empty()) network_enabled = false;
    // Also when the file cannot be written the key stops working now.
    save_locked();
    return true;
}

bool access_keys::required() const {
    std::lock_guard<std::mutex> lock(mutex);
    return !keys.empty();
}

bool access_keys::network() const {
    std::lock_guard<std::mutex> lock(mutex);
    return network_enabled;
}

void access_keys::set_network(bool enabled) {
    std::lock_guard<std::mutex> lock(mutex);
    if (enabled && keys.empty()) throw std::runtime_error("Make an access key first. Other computers always need one.");
    const bool previous = network_enabled;
    network_enabled = enabled;
    try { save_locked(); }
    catch (...) { network_enabled = previous && enabled; throw; }
}

std::optional<access_grant> access_keys::check(const std::string & token) {
    if (token.empty() || token.size() > 256) return std::nullopt;
    const auto hash = digest(token);
    std::lock_guard<std::mutex> lock(mutex);
    std::optional<access_grant> grant;
    for (auto & item : keys) {
        if (!same(item.hash, hash)) continue;
        item.last_used_ms = wall_ms();
        grant = access_grant{false, item.id, item.name};
        if (item.last_used_ms - item.saved_used_ms >= used_step_ms) {
            try { save_locked(); } catch (const std::exception &) {} // the time is only information
        }
    }
    for (const auto & [connector, known] : hashes) if (same(known, hash)) grant = access_grant{true, connector, ""};
    return grant;
}

std::string access_keys::connector_token(const std::string & connector) {
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = connectors.find(connector);
    if (found != connectors.end()) return open_secret(found->second);
    const auto secret = "sk-spark-local-" + random_text(40);
    connectors[connector] = seal_secret(secret);
    hashes[connector] = digest(secret);
    try { save_locked(); }
    catch (...) { connectors.erase(connector); hashes.erase(connector); throw; }
    return secret;
}
}
