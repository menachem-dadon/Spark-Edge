// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The load bar: it grows, it is full only when the model is ready, and it learns from the earlier loads.
#include "load-progress.h"
#include <cstdio>
#include <filesystem>
#include <fstream>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

int main() {
    const auto file = std::filesystem::temp_directory_path() / "spark-edge-load-progress-test.json";
    std::filesystem::remove(file);
    {
        sparkmoe::load_progress progress(file);
        CHECK(!progress.active());
        double last = progress.loading("a", -1, 0);
        CHECK(last == 0);
        CHECK(progress.active());
        // Preparation of 1 s, weights of 1 s and a warm-up of 8 s.
        for (int64_t now = 250; now < 1000; now += 250) {
            const double value = progress.loading("a", -1, now);
            CHECK(value > last);
            last = value;
        }
        CHECK(progress.loading("a", 0.0, 1000) >= last);
        CHECK(progress.loading("a", 0.5, 1500) > last);
        last = progress.loading("a", 1.0, 2000);
        CHECK(last < 0.99);
        for (int64_t now = 3000; now < 10000; now += 1000) {
            const double value = progress.loading("a", 1.0, now);
            CHECK(value >= last && value < 1);
            last = value;
        }
        // The value never goes back.
        CHECK(progress.loading("a", 0.1, 9900) >= last);
        progress.loaded("a", 10000);
        CHECK(!progress.active());
    }
    {
        // The next load knows that the weights are a small part of this model, also after a restart.
        sparkmoe::load_progress progress(file);
        progress.loading("a", -1, 0);
        progress.loading("a", 0.0, 1000);
        const double weights_read = progress.loading("a", 1.0, 2000);
        CHECK(weights_read > 0.15 && weights_read < 0.25);
        const double middle = progress.loading("a", 1.0, 6000);
        CHECK(middle > 0.5 && middle < 0.7);
        progress.ended("a");
        CHECK(!progress.active());
        CHECK(progress.loading("a", -1, 20000) == 0);
        // Another model does not use these times.
        progress.loading("b", -1, 0);
        CHECK(progress.loading("b", 1.0, 100) > 0.8);
    }
    {
        // A load that is seen only from its middle does not change the times.
        sparkmoe::load_progress progress(file);
        progress.loading("a", 0.9, 0);
        progress.loaded("a", 10);
        progress.loading("a", -1, 100);
        progress.loading("a", 0.0, 1100);
        const double weights_read = progress.loading("a", 1.0, 2100);
        CHECK(weights_read > 0.15 && weights_read < 0.25);
    }
    {
        // The first load of a model, with a short preparation: the bar does not jump when the weights start.
        sparkmoe::load_progress progress("");
        progress.loading("c", -1, 0);
        const double start = progress.loading("c", 0.0, 200);
        CHECK(start > 0 && start < 0.05);
        const double tenth = progress.loading("c", 0.1, 400);
        CHECK(tenth > start && tenth < 0.2);
        const double half = progress.loading("c", 0.5, 2000);
        CHECK(half > 0.4 && half < 0.55);
        // The engine says 0 for a long time before it reads the first weights: the bar still moves.
        progress.loading("d", 0.0, 0);
        double last = 0;
        for (int64_t now = 500; now <= 8000; now += 500) {
            const double value = progress.loading("d", 0.0, now);
            CHECK(value > last && value < 0.5);
            last = value;
        }
    }
    {
        // The time that is left comes from the earlier loads, and then from the pace of this one.
        sparkmoe::load_progress progress("");
        CHECK(progress.times("e", 0).elapsed == -1);
        progress.loading("e", -1, 0);
        progress.loading("e", 0.0, 2000);
        CHECK(progress.times("e", 3000).elapsed == 3);
        CHECK(progress.times("e", 3000).left == -1);
        progress.loading("e", 0.01, 4000);
        progress.loading("e", 1.0, 14000);
        progress.loaded("e", 16000);
        CHECK(progress.times("e", 16000).left == -1);
        progress.loading("e", -1, 100000);
        CHECK(progress.times("e", 100000).left == 16);
        CHECK(progress.times("e", 102000).left == 14);
        progress.loading("e", 0.01, 104000);
        CHECK(progress.times("e", 104000).left == 12);
        // Twice as slow as before.
        progress.loading("e", 0.51, 114000);
        CHECK(progress.times("e", 114000).left == 12);
        progress.loading("e", 0.71, 118000);
        CHECK(progress.times("e", 118000).left == 8);
        progress.loading("e", 1.0, 124000);
        CHECK(progress.times("e", 125000).left == 1);
        CHECK(progress.times("e", 130000).left == 0);
        CHECK(progress.times("e", 130000).elapsed == 30);
        progress.ended("e");
        // A load that is seen only from its middle: its true start is not known.
        progress.loading("e", 0.5, 200000);
        CHECK(progress.times("e", 200000).elapsed == -1);
        CHECK(progress.times("e", 200000).left == 7);
    }
    {
        // The reason of a failed load. The engine says that its first error is normal, and a failed check ended it.
        const std::string normal = "0.02.563.653 E llama_init_from_model: failed to initialize the context: Gemma4Assistant requires ctx_other to be set (this warning is normal during memory fitting)";
        const std::string check = "C:\\Users\\some one\\src\\llama-graph.cpp:234: GGML_ASSERT(ubatch->embd_state && \"this graph requires a state embedding\") failed";
        auto reason = sparkmoe::load_failure({"0.00.025.845 I srv    load_model: loading model 'm.gguf'", normal, "0.12.449.117 W srv    load_model: cache_reuse is not supported by this context", check});
        CHECK(reason["code"] == "other");
        CHECK(reason["text"] == "llama-graph.cpp:234: GGML_ASSERT(ubatch->embd_state && \"this graph requires a state embedding\") failed");
        // An error with a known cause says more than the check that failed after it.
        reason = sparkmoe::load_failure({normal, "0.03.000.000 E ggml_aligned_malloc: failed to allocate 900 MB", check});
        CHECK(reason["code"] == "memory");
        CHECK(reason["text"] == "ggml_aligned_malloc: failed to allocate 900 MB");
        reason = sparkmoe::load_failure({normal, "0.03.000.000 E srv    load_model: failed to load model", "0.03.100.000 I srv    clean up"});
        CHECK(reason["text"] == "srv    load_model: failed to load model");
        reason = sparkmoe::load_failure({"0.00.168.377 E llama_model_load: error loading model: unknown model architecture: 'lalma'"});
        CHECK(reason["code"] == "architecture");
        CHECK(reason["detail"] == "lalma");
        CHECK(sparkmoe::load_failure({normal, "0.03.100.000 I the last line"})["text"] == "the last line");
        CHECK(sparkmoe::load_failure({})["text"] == "");
    }
    std::ofstream(file) << "not json";
    CHECK(sparkmoe::load_progress(file).loading("a", -1, 0) == 0);
    std::filesystem::remove(file);
    if (failures) std::fprintf(stderr, "%d failures\n", failures);
    return failures ? 1 : 0;
}
