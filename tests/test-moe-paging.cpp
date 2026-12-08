// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "ggml-backend.h"
#include "ggml-cpu.h"
#include "ggml-cpp.h"
#include "llama-mmap.h"
#include "llama.h"
#include "moe-paging/moe-cache.h"
#include "moe-paging/moe-model-index.h"
#include "moe-paging/moe-paging.h"
#include "moe-paging/moe-capabilities.h"
#include "moe-row-stream-check.h"

#include <cstdio>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <vector>
#include <algorithm>
#include <filesystem>
#include <future>
#include <limits>

class checked_reader : public llama_moe::file_reader {
public:
    std::vector<uint8_t> bytes;
    bool fail = false;
    explicit checked_reader(size_t size) : bytes(size) {
        for (size_t i = 0; i < size; ++i) { bytes[i] = static_cast<uint8_t>(i * 17 + i / 251); }
    }
    uint64_t size() const override { return bytes.size(); }
    size_t alignment() const override { return 4096; }
    llama_moe::io_result read_exact(uint64_t offset, void * out, size_t length, uint32_t) override {
        llama_moe::io_result result;
        if (fail || offset % 4096 || length % 4096 || reinterpret_cast<uintptr_t>(out) % 4096) {
            result.error = "injected failure or unaligned direct read";
            return result;
        }
        std::memcpy(out, bytes.data() + offset, length);
        result.ok = true;
        result.bytes = result.physical_bytes = length;
        return result;
    }
};

#define REQUIRE(expression) do { \
    if (!(expression)) { \
        std::fprintf(stderr, "requirement failed at line %d: %s\n", __LINE__, #expression); \
        return 1; \
    } \
} while (0)

static int io_regression() {
    const char * path = u8"test-moe-\u05de\u05d5\u05d3\u05dc.bin";
    auto checked = std::make_shared<checked_reader>(9 * 1024 * 1024 + 173);
    {
        llama_file output(path, "wb");
        output.write_raw(checked->bytes.data(), checked->bytes.size());
    }
    {
        llama_file input(path, "rb");
        auto buffered = llama_moe::make_file_reader(input.file_id(), input.size());
        auto direct = llama_moe::make_file_reader(input.file_id(), input.size(), true);
        auto simulated = llama_moe::make_aligned_reader(buffered, checked);
        REQUIRE(simulated->direct_enabled());
        std::vector<uint8_t> output(checked->bytes.size());
        for (auto reader : {direct, simulated}) {
            for (size_t offset : {size_t(0), size_t(3), size_t(4095), size_t(8193)}) {
                const size_t count = output.size() - offset;
                auto result = reader->read_exact(offset, output.data(), count, 30000);
                REQUIRE(result.ok && result.bytes == count);
                REQUIRE(!std::memcmp(output.data(), checked->bytes.data() + offset, count));
                REQUIRE(result.fallback_reads > 0); // The unaligned shard tail.
                if (reader->direct_enabled()) { REQUIRE(result.direct_bytes >= 8 * 1024 * 1024); }
            }
            REQUIRE(!reader->read_exact(UINT64_MAX, output.data(), 1, 1).ok);
            REQUIRE(!reader->read_exact(reader->size(), output.data(), 1, 1).ok);
        }
        checked->fail = true;
        auto fallback = simulated->read_exact(11, output.data(), 8192, 30000);
        REQUIRE(fallback.ok && fallback.fallback_reads && !simulated->direct_enabled());
        REQUIRE(!std::memcmp(output.data(), checked->bytes.data() + 11, 8192));
        REQUIRE(!llama_moe::make_aligned_reader(buffered, checked)->direct_enabled());
        std::printf("Direct I/O on this filesystem: %s\n", direct->direct_enabled() ? "validated" : "buffered fallback");
    }
    std::filesystem::remove(std::filesystem::u8path(path));
    {
        llama_moe::io_executor executor(1);
        std::promise<void> started, release;
        auto released = release.get_future().share();
        auto blocker = executor.submit([&] { started.set_value(); released.wait(); return llama_moe::io_result{}; });
        started.get_future().wait();
        std::vector<int> order;
        auto speculative = executor.submit([&] { order.push_back(2); return llama_moe::io_result{}; }, llama_moe::io_priority::prefetch, 22);
        auto cancelled = executor.submit([&] { order.push_back(3); return llama_moe::io_result{}; }, llama_moe::io_priority::prefetch, 33);
        auto demand = executor.submit([&] { order.push_back(1); return llama_moe::io_result{}; });
        REQUIRE(executor.promote(22));
        REQUIRE(executor.cancel(33));
        REQUIRE(!executor.cancel(33));
        release.set_value();
        blocker.get(); demand.get(); speculative.get();
        bool cancellation_reported = false;
        try { cancelled.get(); } catch (const std::future_error &) { cancellation_reported = true; }
        REQUIRE(cancellation_reported);
        REQUIRE((order == std::vector<int>{1, 2}));
    }
    {
        auto executor = std::make_shared<llama_moe::io_executor>(1);
        auto counters = std::make_shared<llama_moe::stats>();
        int calls = 0;
        llama_moe::read_ticket ticket(executor, counters, [&] {
            llama_moe::io_result result;
            result.ok = ++calls > 1;
            result.bytes = 16;
            return result;
        }, true);
        REQUIRE(!ticket.finish(false).ok);
        REQUIRE(ticket.finish(true).ok && ticket.finish(true).ok && calls == 2);
        REQUIRE(counters->snapshot().read_count == 1);
    }
    {
        auto executor = std::make_shared<llama_moe::io_executor>(2);
        auto counters = std::make_shared<llama_moe::stats>();
        auto table = std::make_shared<llama_moe::readiness_table>(2);
        auto batch = std::make_shared<llama_moe::read_batch>();
        std::promise<void> slow_started, release;
        auto released = release.get_future().share();
        table->reads[0] = std::make_shared<llama_moe::read_ticket>(executor, counters, [] {
            llama_moe::io_result result; result.ok = true; return result;
        }, false);
        table->reads[1] = std::make_shared<llama_moe::read_ticket>(executor, counters, [&] {
            slow_started.set_value(); released.wait();
            llama_moe::io_result result; result.ok = true; return result;
        }, false);
        for (const auto & read : table->reads) { batch->reads.push_back(read); read->set_batch(batch); }
        ggml_tensor identity{};
        llama_moe::register_readiness(&identity, table);
        slow_started.get_future().wait();
        auto compute = std::async(std::launch::async, [&] { return ggml_cpu_moe_wait(&identity, 0); });
        const bool fast_ready = compute.wait_for(std::chrono::seconds(1)) == std::future_status::ready;
        const auto pending = counters->snapshot().compute_with_io_pending;
        release.set_value();
        const bool completed = compute.get() && ggml_cpu_moe_wait(&identity, 1);
        llama_moe::unregister_readiness(&identity);
        REQUIRE(fast_ready && completed && pending == 1);
        REQUIRE(ggml_cpu_moe_wait(&identity, 99));
    }
    return 0;
}

int main() {
    check_bounded_rows();
    REQUIRE(llama_moe::capability_for("llama").full_logit_tested);
    REQUIRE(!llama_moe::capability_for("unlisted").full_logit_tested);
    REQUIRE(io_regression() == 0);
    REQUIRE(llama_moe::is_pageable_expert_weight("blk.0.ffn_up_exps.weight"));
    REQUIRE(llama_moe::is_pageable_expert_weight("blk.7.ffn_gate_up_exps.weight"));
    REQUIRE(llama_moe::is_pageable_expert_weight("blk.31.ffn_down_exps.weight"));
    REQUIRE(llama_moe::expert_tensor_layer("blk.31.ffn_down_exps.weight") == 31);
    REQUIRE(!llama_moe::is_pageable_expert_weight("blk.0.ffn_up_exps.scale"));
    REQUIRE(!llama_moe::is_pageable_expert_weight("blk.0.ffn_up.weight"));
    REQUIRE(!llama_moe::is_pageable_expert_weight("blk.0x.ffn_up_exps.weight"));
    REQUIRE(!llama_moe::is_pageable_expert_weight("blk.0.backup_ffn_up_exps.weight"));
    REQUIRE(!llama_moe::is_pageable_expert_weight("output.weight"));

    const char * path = "test-moe-paging-fixture.bin";
    const char * shard_path = "test-moe-paging-fixture-shard-1.bin";

    ggml_init_params metadata_params{};
    metadata_params.mem_size = ggml_tensor_overhead() * 4;
    metadata_params.no_alloc = true;
    ggml_context_ptr metadata(ggml_init(metadata_params));
    REQUIRE(metadata);

    auto * original = ggml_new_tensor_3d(metadata.get(), GGML_TYPE_F32, 2, 2, 4);
    ggml_set_name(original, "blk.0.ffn_up_exps.weight");
    REQUIRE(original->nb[2] == 4 * sizeof(float));

    auto * sharded = ggml_new_tensor_3d(metadata.get(), GGML_TYPE_F32, 2, 2, 4);
    ggml_set_name(sharded, "blk.1.ffn_down_exps.weight");
    REQUIRE(sharded->nb[2] == original->nb[2]);

    std::vector<uint8_t> file_bytes(64 + ggml_nbytes(original), 0);
    for (int expert = 0; expert < 4; ++expert) {
        float values[4];
        for (int i = 0; i < 4; ++i) {
            values[i] = static_cast<float>(expert * 10 + i);
        }
        std::memcpy(file_bytes.data() + 64 + expert * original->nb[2], values, sizeof(values));
    }
    {
        llama_file output(path, "wb");
        output.write_raw(file_bytes.data(), file_bytes.size());
    }

    std::vector<uint8_t> shard_bytes(32 + ggml_nbytes(sharded), 0);
    for (int expert = 0; expert < 4; ++expert) {
        float values[4];
        for (int i = 0; i < 4; ++i) {
            values[i] = static_cast<float>(100 + expert * 10 + i);
        }
        std::memcpy(shard_bytes.data() + 32 + expert * sharded->nb[2], values, sizeof(values));
    }
    {
        llama_file output(shard_path, "wb");
        output.write_raw(shard_bytes.data(), shard_bytes.size());
    }

    llama_moe::model_index index;
    index.add_tensor(original->name, 0, 64, original);
    index.add_tensor(sharded->name, 1, 32, sharded);
    std::vector<std::unique_ptr<llama_file>> files;
    files.push_back(std::make_unique<llama_file>(path, "rb"));
    files.push_back(std::make_unique<llama_file>(shard_path, "rb"));
    index.open_files(files);
    REQUIRE(index.tensor_count() == 2);
    REQUIRE(index.layer_count() == 2);

    llama_backend_init();
    ggml_backend_ptr backend(ggml_backend_init_by_type(GGML_BACKEND_DEVICE_TYPE_CPU, nullptr));
    REQUIRE(backend);

    {
    llama_moe::layer_cache cache(0, 4, 2, 2, 30000, index, backend.get());
    auto * pool = cache.bind_tensor(original, *index.find(original->name));
    REQUIRE(pool && pool->data);

    const int32_t first_ids[] = {2, 3};
    int32_t first_slots[2] = {-1, -1};
    cache.resolve(first_ids, 2, first_slots);
    REQUIRE(first_slots[0] != first_slots[1]);
    for (int request = 0; request < 2; ++request) {
        const auto * values = reinterpret_cast<const float *>(
            static_cast<const uint8_t *>(pool->data) + first_slots[request] * pool->nb[2]);
        const auto * resident_values = reinterpret_cast<const float *>(
            file_bytes.data() + 64 + first_ids[request] * original->nb[2]);
        const float input[] = {0.5f, -1.0f, 2.0f, 0.25f};
        float resident_output = 0.0f;
        float paged_output = 0.0f;
        for (int i = 0; i < 4; ++i) {
            REQUIRE(values[i] == static_cast<float>(first_ids[request] * 10 + i));
            resident_output += resident_values[i] * input[i];
            paged_output += values[i] * input[i];
        }
        REQUIRE(paged_output == resident_output);
    }

    int32_t hit_slot = -1;
    cache.resolve(first_ids, 1, &hit_slot);
    REQUIRE(hit_slot == first_slots[0]);

    const int32_t second_ids[] = {0, 1};
    int32_t second_slots[2] = {-1, -1};
    cache.resolve(second_ids, 2, second_slots);
    REQUIRE(second_slots[0] != second_slots[1]);

    bool rejected = false;
    try {
        const int32_t oversized_ids[] = {0, 1, 2};
        int32_t oversized_slots[3];
        cache.resolve(oversized_ids, 3, oversized_slots);
    } catch (const std::runtime_error &) {
        rejected = true;
    }
    REQUIRE(rejected);

    const auto stats = cache.get_stats().snapshot();
    REQUIRE(stats.cache_hits >= 1);
    REQUIRE(stats.cache_misses == 4);
    REQUIRE(stats.read_count == 4);
    REQUIRE(stats.bytes_read == 4 * original->nb[2]);
    REQUIRE(stats.evictions == 2);

    const int32_t duplicate_ids[] = {0, 0};
    int32_t duplicate_slots[2] = {-1, -1};
    cache.resolve(duplicate_ids, 2, duplicate_slots);
    REQUIRE(duplicate_slots[0] == duplicate_slots[1]);
    REQUIRE(cache.get_stats().snapshot().duplicate_requests == 1);

    REQUIRE(cache.set_pinned(0, true));
    const int32_t new_id = 2;
    int32_t new_slot = -1;
    cache.resolve(&new_id, 1, &new_slot);
    int32_t pinned_slot = -1;
    const int32_t pinned_id = 0;
    cache.resolve(&pinned_id, 1, &pinned_slot);
    REQUIRE(pinned_slot == duplicate_slots[0]);
    REQUIRE(cache.set_pinned(0, false));
    REQUIRE(!cache.set_pinned(99, true));

    bool invalid_id_rejected = false;
    try {
        const int32_t invalid_id = -1;
        int32_t invalid_slot = -1;
        cache.resolve(&invalid_id, 1, &invalid_slot);
    } catch (const std::runtime_error &) {
        invalid_id_rejected = true;
    }
    REQUIRE(invalid_id_rejected);
    }

    {
    llama_moe::layer_cache shard_cache(1, 4, 2, 2, 30000, index, backend.get());
    auto * shard_pool = shard_cache.bind_tensor(sharded, *index.find(sharded->name));
    REQUIRE(shard_pool && shard_pool->data);
    const int32_t shard_expert = 3;
    int32_t shard_slot = -1;
    shard_cache.resolve(&shard_expert, 1, &shard_slot);
    const auto * values = reinterpret_cast<const float *>(
        static_cast<const uint8_t *>(shard_pool->data) + shard_slot * shard_pool->nb[2]);
    for (int i = 0; i < 4; ++i) {
        REQUIRE(values[i] == static_cast<float>(130 + i));
    }
    REQUIRE(shard_cache.get_stats().snapshot().bytes_read == sharded->nb[2]);
    }

    {
        const uint64_t page = llama_moe::memory_page_size();
        auto budget = std::make_shared<llama_moe::cache_budget>(5 * page, 2 * page, 1);
        llama_moe::layer_cache a(0, 4, 2, 2, 30000, index, backend.get(), nullptr, budget);
        llama_moe::layer_cache b(1, 4, 2, 2, 30000, index, backend.get(), nullptr, budget);
        auto * pa = a.bind_tensor(original, *index.find(original->name));
        auto * pb = b.bind_tensor(sharded, *index.find(sharded->name));
        const int32_t ids[] = {0, 1, 2, 3};
        int32_t slots[4]{};
        a.resolve(ids, 4, slots);
        REQUIRE(a.resident_count() == 4 && budget->committed == 4 * page);
        REQUIRE(a.set_pinned(0, true));
        b.resolve(ids, 3, slots);
        REQUIRE(a.resident_count() == 2 && b.resident_count() == 3);
        REQUIRE(budget->committed == 5 * page);
        for (int i = 0; i < 3; ++i) {
            const auto * row = reinterpret_cast<const float *>(static_cast<const uint8_t *>(pb->data) + slots[i] * pb->nb[2]);
            REQUIRE(row[0] == float(100 + i * 10));
        }
        REQUIRE(!budget->resize(page));
        REQUIRE(budget->limit == 5 * page);
        REQUIRE(budget->resize(2 * page));
        REQUIRE(a.resident_count() == 1 && b.resident_count() == 1 && budget->committed == 2 * page);
        a.resolve(ids, 1, slots);
        REQUIRE(*reinterpret_cast<const float *>(static_cast<const uint8_t *>(pa->data) + slots[0] * pa->nb[2]) == 0);
        REQUIRE(budget->resize(5 * page));
        a.resolve(ids, 3, slots, true);
        REQUIRE(!budget->resize(2 * page));
        REQUIRE(budget->limit == 5 * page);
        budget->release_active();
        REQUIRE(a.set_pinned(1, true) && a.set_pinned(2, true));
        REQUIRE(!budget->resize(2 * page));
        REQUIRE(a.set_pinned(1, false) && a.set_pinned(2, false));
        REQUIRE(budget->resize(2 * page));
        REQUIRE(budget->resize(3 * page));
        b.resolve(ids, 2, slots);
        a.prefetch_previous(1);
        a.resolve(ids, 2, slots);
        REQUIRE(a.get_stats().snapshot().prefetch_hits == 1);
        REQUIRE(a.get_stats().snapshot().prefetch_reads == 1);
        REQUIRE(budget->committed <= budget->limit);
    }

    {
        // a full hybrid budget of 4 experts: each of the 2 layers has a share of 2
        const uint64_t page = llama_moe::memory_page_size();
        auto budget = std::make_shared<llama_moe::cache_budget>(4 * page, 2 * page, 1);
        llama_moe::layer_cache a(0, 4, 4, 2, 30000, index, backend.get(), nullptr, budget);
        llama_moe::layer_cache b(1, 4, 4, 2, 30000, index, backend.get(), nullptr, budget);
        auto * pa = a.bind_tensor(original, *index.find(original->name));
        auto * pb = b.bind_tensor(sharded, *index.find(sharded->name));
        const auto value = [](const ggml_tensor * pool, int32_t slot) {
            return *reinterpret_cast<const float *>(static_cast<const uint8_t *>(pool->data) + slot * pool->nb[2]);
        };
        const int32_t first[] = {0, 1};
        int32_t slots[3]{};
        a.resolve(first, 2, slots);
        b.resolve(first, 2, slots);
        REQUIRE(budget->committed == 4 * page);

        // a layer at its share loads into the slot of its own oldest expert, and the other layer keeps its experts
        const int32_t third = 2;
        a.resolve(&third, 1, slots);
        REQUIRE(value(pa, slots[0]) == 20.0f);
        REQUIRE(a.resident_count() == 2 && b.resident_count() == 2 && budget->committed == 4 * page);
        const auto evictions = b.get_stats().snapshot().evictions;

        // a microbatch that needs more than the share takes memory from the other layer
        const int32_t wide[] = {0, 2, 3};
        a.resolve(wide, 3, slots);
        REQUIRE(value(pa, slots[0]) == 0.0f && value(pa, slots[2]) == 30.0f);
        REQUIRE(a.resident_count() == 3 && b.resident_count() == 1 && budget->committed == 4 * page);
        REQUIRE(b.get_stats().snapshot().evictions == evictions + 1);

        // a layer below its share takes memory first from the layer above its share
        b.resolve(first, 2, slots);
        REQUIRE(value(pb, slots[0]) == 100.0f && value(pb, slots[1]) == 110.0f);
        REQUIRE(a.resident_count() == 2 && b.resident_count() == 2 && budget->committed == 4 * page);
    }

    {
        auto executor = std::make_shared<llama_moe::io_executor>(1);
        std::promise<void> started, release;
        auto released = release.get_future().share();
        auto blocker = executor->submit([&] { started.set_value(); released.wait(); return llama_moe::io_result{}; });
        started.get_future().wait();
        llama_moe::layer_cache async_cache(0, 4, 2, 1, 30000, index, backend.get(), executor, nullptr, true);
        auto * pool = async_cache.bind_tensor(original, *index.find(original->name));
        const int32_t ids[] = {1, 3};
        int32_t slots[2]{};
        auto routed = std::async(std::launch::async, [&] { async_cache.resolve(ids, 2, slots, true); });
        const bool returned = routed.wait_for(std::chrono::seconds(1)) == std::future_status::ready;
        if (!returned) { release.set_value(); }
        REQUIRE(returned);
        routed.get();
        auto compute = std::async(std::launch::async, [&] { return ggml_cpu_moe_wait(pool, slots[0]); });
        const bool waited = compute.wait_for(std::chrono::milliseconds(20)) == std::future_status::timeout;
        release.set_value();
        REQUIRE(waited && compute.get());
        REQUIRE(ggml_cpu_moe_wait(pool, slots[1]));
        for (int i = 0; i < 2; ++i) {
            const auto * row = reinterpret_cast<const float *>(static_cast<const uint8_t *>(pool->data) + slots[i] * pool->nb[2]);
            REQUIRE(row[0] == float(ids[i] * 10));
        }
        REQUIRE(async_cache.get_stats().snapshot().async_experts == 2);
        REQUIRE(async_cache.get_stats().snapshot().compute_wait_us > 0);
        blocker.get();
    }

    bool small_budget_rejected = false;
    try {
        llama_moe_paging_params params{};
        params.mode = LLAMA_MOE_PAGING_MODE_EXPLICIT;
        params.io_mode = LLAMA_MOE_IO_MODE_BUFFERED;
        params.cache_bytes = 1;
        params.io_threads = 1;
        params.io_timeout_ms = 30000;
        llama_moe::paging_manager manager(backend.get(), params, index, 2);
        manager.bind_pool(0, original);
    } catch (const std::runtime_error &) {
        small_budget_rejected = true;
    }
    REQUIRE(small_budget_rejected);

    bool bad_range_rejected = false;
    try {
        llama_moe::model_index bad_index;
        bad_index.add_tensor(original->name, 0, file_bytes.size(), original);
        bad_index.open_files(files);
    } catch (const std::runtime_error &) {
        bad_range_rejected = true;
    }
    REQUIRE(bad_range_rejected);

    llama_moe_paging_params safe_params{};
    safe_params.mode = LLAMA_MOE_PAGING_MODE_EXPLICIT;
    safe_params.io_mode = LLAMA_MOE_IO_MODE_BUFFERED;
    safe_params.n_slots = 4;
    safe_params.io_threads = 1;
    safe_params.io_timeout_ms = 30000;
    const uint32_t no_limit = std::numeric_limits<uint32_t>::max();
    {
        // each layer holds all of its experts, so the microbatch has no limit
        llama_moe::paging_manager safe_manager(backend.get(), safe_params, index, 2);
        REQUIRE(safe_manager.max_safe_ubatch() == no_limit);

        llama_moe::paging_manager draft_manager(backend.get(), safe_params, index, 2);
        auto * target_pool = safe_manager.bind_pool(0, original);
        auto * draft_pool = draft_manager.bind_pool(0, original);
        REQUIRE(target_pool && draft_pool);
        REQUIRE(target_pool != draft_pool && target_pool->data != draft_pool->data);
    }
    {
        // 3 of 4 slots fit one token of 2 experts
        safe_params.n_slots = 3;
        llama_moe::paging_manager small_manager(backend.get(), safe_params, index, 2);
        REQUIRE(small_manager.max_safe_ubatch() == 1);
        safe_params.n_slots = 4;
    }
    {
        const uint64_t page = llama_moe::memory_page_size();
        safe_params.cache_policy = LLAMA_MOE_CACHE_HYBRID;
        safe_params.cache_bytes = 3 * page;
        llama_moe::paging_manager small_manager(backend.get(), safe_params, index, 2);
        REQUIRE(small_manager.max_safe_ubatch() == 1);

        safe_params.cache_bytes = 6 * page;
        llama_moe::paging_manager rollback_manager(backend.get(), safe_params, index, 2, 2);
        REQUIRE(rollback_manager.max_safe_ubatch() == no_limit);
        REQUIRE(!rollback_manager.request_resize(3 * page));
        REQUIRE(rollback_manager.request_resize(4 * page));
        rollback_manager.apply_pending_resize();
        REQUIRE(rollback_manager.max_safe_ubatch() == no_limit);
        REQUIRE(rollback_manager.request_resize(6 * page));
    }

    backend.reset();
    llama_backend_free();
    files.clear();
    std::remove(path);
    std::remove(shard_path);
    return 0;
}
