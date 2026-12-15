// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <cstdint>
#include <filesystem>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace sparkmoe {
// Who a token belongs to.
struct access_grant {
    bool connector = false; // the credential of a connector that Spark Edge opens, and not a key that the user made
    std::string id;         // the key ID or the connector ID
    std::string name;       // the name that the user gave the key
};

// The keys of programs that use the API, and whether other computers on the network may use it.
// A key is shown once, when it is made. The file keeps only its SHA-256 and its last characters.
class access_keys {
public:
    explicit access_keys(std::filesystem::path file);
    // {keys: [{id, name, hint, created_ms, last_used_ms}], network}
    nlohmann::ordered_json list() const;
    // The only place that returns a key: {key, id}.
    nlohmann::ordered_json create(const std::string & name);
    // Without keys the network access turns off too. Returns false when there is no such key.
    bool remove(const std::string & id);
    // True when at least one key exists, so programs must show one.
    bool required() const;
    bool network() const;
    // Throws when there is no key.
    void set_network(bool enabled);
    std::optional<access_grant> check(const std::string & token);
    // The keys with their SHA-256, for a settings export that the user asked to include keys in. Never the keys themselves.
    nlohmann::ordered_json export_keys() const;
    // Adds the keys of a settings export that are not here yet. Returns how many were added.
    size_t import_keys(const nlohmann::ordered_json & rows);
    // The credential of a connector. It is made on first use and kept encrypted for this Windows user.
    std::string connector_token(const std::string & connector);

private:
    struct key {
        std::string id, name, hint, hash;
        int64_t created_ms = 0, last_used_ms = 0, saved_used_ms = 0;
    };
    void load(const nlohmann::ordered_json & saved);
    void save_locked();
    mutable std::mutex mutex;
    std::filesystem::path file;
    std::vector<key> keys;
    std::map<std::string, std::string> connectors; // connector ID -> sealed credential
    std::map<std::string, std::string> hashes;     // connector ID -> SHA-256 of its credential
    bool network_enabled = false;
};
}
