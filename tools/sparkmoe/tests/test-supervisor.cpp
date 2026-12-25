// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "supervisor.h"
#include <cstdio>
#include <cstdlib>

using json = nlohmann::ordered_json;
using namespace sparkmoe;

static void check(bool value, const char * text, int line) {
    if (value) return;
    std::fprintf(stderr, "line %d: %s\n", line, text);
    std::exit(1);
}
#define CHECK(value) check(value, #value, __LINE__)

static void test_crashes() {
    crash_guard guard;
    const int64_t start = 1000000;
    CHECK(guard.count("a", start) == 0 && !guard.safe_mode("a"));
    // The wait doubles, and the third crash in ten minutes ends the automatic starts.
    CHECK(guard.crashed("a", -1, start) == 1000);
    CHECK(guard.crashed("a", -1, start + 5000) == 2000);
    CHECK(guard.count("a", start + 5000) == 2 && !guard.safe_mode("a"));
    CHECK(!guard.crashed("a", 7, start + 9000));
    CHECK(guard.safe_mode("a") && guard.records().at("a").exit_code == 7);
    // Safe mode stays until the user starts it, also after the window.
    CHECK(guard.count("a", start + 10 * crash_guard::window_ms) == 3 && guard.safe_mode("a"));
    CHECK(!guard.crashed("a", 7, start + 10 * crash_guard::window_ms));
    // Another model and the server count for themselves.
    CHECK(!guard.safe_mode("b") && !guard.safe_mode(crash_guard::server));
    CHECK(guard.crashed("b", 1, start) == 1000 && guard.crashed(crash_guard::server, 1, start) == 1000);
    guard.forgive("a");
    CHECK(!guard.safe_mode("a") && guard.count("a", start) == 0);
    CHECK(guard.crashed("a", 1, start + 20000) == 1000);
}

static void test_old_crashes_leave() {
    crash_guard guard;
    for (int i = 0; i < 20; ++i) CHECK(guard.crashed("a", 1, i * (crash_guard::window_ms / 2 + 1)).has_value());
    CHECK(!guard.safe_mode("a") && guard.records().at("a").times.size() == 2);
    CHECK(guard.count("a", 100 * crash_guard::window_ms) == 0);
}

static void test_health() {
    health_watch watch;
    int64_t now = 100000;
    CHECK(watch.due(now));
    CHECK(!watch.checked(true, false, now) && !watch.due(now + 4999) && watch.due(now + 5000));
    const auto tick = [&](bool answered, bool busy) { now += health_watch::pause_ms; return watch.checked(answered, busy, now); };
    CHECK(!tick(false, false) && !tick(false, false) && tick(false, false));
    // An answer, and work that is still running, start the count again.
    CHECK(!tick(false, false) && !tick(false, false) && !tick(true, false));
    CHECK(!tick(false, false) && !tick(false, false) && !tick(false, true) && !tick(false, false) && !tick(false, false) && tick(false, false));
    // So does a computer that slept.
    CHECK(!tick(false, false) && !tick(false, false));
    now += 3600 * 1000;
    CHECK(!watch.checked(false, false, now) && !tick(false, false) && !tick(false, false) && tick(false, false));
    // A clock that went back does not stop the checks.
    CHECK(watch.due(now - 1000000));
}

static void test_known_good() {
    known_good good(60000);
    good.load(json{{"old", {{"ctx_size", 1}}}, {"broken", 5}});
    CHECK(good.settings("old") == json({{"ctx_size", 1}}) && good.settings("broken").is_null() && good.settings("a").is_null());
    good.loaded("a", {{"ctx_size", 2048}}, 1000);
    CHECK(!good.settle(100000));
    good.answered("a");
    CHECK(!good.settle(60999) && good.settle(61000) && good.settings("a")["ctx_size"] == 2048);
    // The same settings again are no change.
    CHECK(!good.settle(200000));
    // A model that ended too early proves nothing, also when it answered.
    good.ended("a");
    good.loaded("a", {{"ctx_size", 8192}}, 300000);
    good.answered("a");
    good.ended("a");
    CHECK(!good.settle(900000) && good.settings("a")["ctx_size"] == 2048);
    // An answer of an earlier load does not count for the next one.
    good.loaded("a", {{"ctx_size", 8192}}, 1000000);
    CHECK(!good.settle(1100000));
    // The start of the load is the first report of it, not the last.
    good.loaded("a", {{"ctx_size", 4096}}, 1050000);
    good.answered("a");
    CHECK(good.settle(1100000) && good.settings("a")["ctx_size"] == 8192);
    CHECK(good.to_json().contains("old") && !good.to_json().contains("broken"));
}

int main() {
    test_crashes();
    test_old_crashes_leave();
    test_health();
    test_known_good();
    std::puts("supervisor: OK");
}
