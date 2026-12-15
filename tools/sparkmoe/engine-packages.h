// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <filesystem>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// The releases of Spark Edge on GitHub, newest first: [{tag, name, url, published}].
// Pre-releases count only when prerelease is true. SPARKMOE_RELEASES_URL replaces the address, for tests.
nlohmann::ordered_json app_releases(bool prerelease);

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
