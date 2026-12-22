// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <filesystem>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// The releases of Spark Edge on GitHub, newest first: [{tag, name, url, published}].
// Pre-releases count only when prerelease is true. SPARKMOE_RELEASES_URL replaces the address, for tests.
nlohmann::ordered_json app_releases(bool prerelease);

// The speculative decoding types that an engine build knows, such as "draft-eagle3". They are found by their names in
// the engine program and in llama-common.dll next to it. The result is kept until the files change. An engine whose
// files cannot be read or show no type names gives an empty list: the caller does not know, and hides nothing.
std::vector<std::string> speculative_types_of(const std::filesystem::path & executable);

// The engine knows --moe-cache-fixed. An engine package from before this option does not start with it.
bool engine_has_fixed_cache(const std::filesystem::path & executable);

class engine_packages {
public:
    explicit engine_packages(std::filesystem::path root);
    nlohmann::ordered_json catalog() const;
    nlohmann::ordered_json installed() const;
    void download(const std::string & id) const;
    bool supports_worker_fallback(const std::string & id) const;
    std::filesystem::path executable(const std::string & id) const;

private:
    const std::filesystem::path root;
};
}
