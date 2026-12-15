// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Access keys, the network switch that depends on them, and the diagnostics archive.
#include "access-keys.h"
#include "zip-store.h"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

template <typename F> static bool refuses(F && call) {
    try { call(); }
    catch (const std::exception &) { return true; }
    return false;
}

static std::string read_file(const std::filesystem::path & path) {
    std::ifstream input(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(input), {}};
}

static void test_keys(const std::filesystem::path & folder) {
    const auto file = folder / "access.json";
    std::string secret, id, token;
    {
        sparkmoe::access_keys access(file);
        CHECK(!access.required());
        CHECK(!access.network());
        CHECK(access.list()["keys"].empty());
        CHECK(refuses([&] { access.set_network(true); }));
        CHECK(refuses([&] { access.create("  "); }));
        CHECK(refuses([&] { access.create("bad\nname"); }));
        CHECK(refuses([&] { access.create(std::string(61, 'x')); }));
        const auto made = access.create("  \xd7\x9e\xd7\x97\xd7\xa9\xd7\x91 \xd7\xa0\xd7\x99\xd7\x99\xd7\x93  ");
        secret = made["key"].get<std::string>();
        id = made["id"].get<std::string>();
        CHECK(secret.rfind("sk-spark-", 0) == 0);
        CHECK(secret.size() == 49);
        CHECK(access.required());
        const auto row = access.list()["keys"][0];
        CHECK(row["name"] == "\xd7\x9e\xd7\x97\xd7\xa9\xd7\x91 \xd7\xa0\xd7\x99\xd7\x99\xd7\x93");
        CHECK(row["last_used_ms"].is_null());
        CHECK(access.list().dump().find(secret) == std::string::npos);
        CHECK(!access.check("sk-spark-wrong"));
        CHECK(!access.check(""));
        CHECK(!access.check(secret.substr(0, 48)));
        const auto grant = access.check(secret);
        CHECK(grant && !grant->connector && grant->id == id);
        CHECK(access.list()["keys"][0]["last_used_ms"].is_number());
        access.set_network(true);
#if defined(_WIN32)
        token = access.connector_token("codex");
        CHECK(token == access.connector_token("codex"));
        CHECK(token != access.connector_token("claude-code"));
        const auto local = access.check(token);
        CHECK(local && local->connector && local->id == "codex");
#endif
    }
    CHECK(read_file(file).find(secret) == std::string::npos);
    if (!token.empty()) CHECK(read_file(file).find(token) == std::string::npos);
    {
        sparkmoe::access_keys access(file);
        CHECK(access.network());
        CHECK(access.check(secret).has_value());
        if (!token.empty()) CHECK(access.check(token).has_value());
        CHECK(!access.remove("missing"));
        CHECK(access.remove(id));
        CHECK(!access.check(secret));
        // Without a key nobody can use the network access, so it turns off.
        CHECK(!access.network());
        CHECK(!access.required());
    }
    { std::ofstream(file, std::ios::binary | std::ios::trunc) << "{broken"; }
    sparkmoe::access_keys access(file);
    CHECK(!access.network());
    CHECK(access.list()["keys"].empty());
    CHECK(std::filesystem::exists(folder / "access.json.unreadable"));
}

static void test_archive() {
    const auto archive = sparkmoe::zip_store({{"version.txt", "0.2.0"}, {"session.log", ""}});
    CHECK(archive.substr(0, 4) == std::string("PK\x03\x04", 4));
    CHECK(archive.find("version.txt") != std::string::npos);
    CHECK(archive.substr(archive.size() - 22, 4) == std::string("PK\x05\x06", 4));
    CHECK(sparkmoe::hide_folder("a C:\\Users\\Me\\x and C:/users/me/y", "C:\\Users\\Me", "%USERPROFILE%") == "a %USERPROFILE%\\x and %USERPROFILE%/y");
    CHECK(sparkmoe::hide_folder("{\"path\":\"C:\\\\Users\\\\Me\\\\x\"}", "C:\\Users\\Me", "%USERPROFILE%") == "{\"path\":\"%USERPROFILE%\\\\x\"}");
    CHECK(sparkmoe::hide_folder("nothing here", "C:\\Users\\Me", "%USERPROFILE%") == "nothing here");
    CHECK(sparkmoe::hide_folder("text", "", "%USERPROFILE%") == "text");
}

int main() {
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-access";
    std::filesystem::remove_all(folder);
    std::filesystem::create_directories(folder);
    test_keys(folder);
    test_archive();
    std::filesystem::remove_all(folder);
    if (failures) std::fprintf(stderr, "%d checks failed\n", failures);
    else std::puts("Access key checks passed");
    return failures ? 1 : 0;
}
