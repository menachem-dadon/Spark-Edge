// SPDX-License-Identifier: MIT
// SparkMoE integration extracted from MIT-licensed upstream patches.

#include "server-api.h"
#include "process-memory.h"
#include "../server/server-context.h"
#include "../server/server-common.h"
#include <algorithm>
#include <atomic>
#include <string>
#include <vector>

using json = common_json;

const char * sparkmoe_paging_mode_name(enum llama_moe_paging_mode mode) {
    switch (mode) {
        case LLAMA_MOE_PAGING_MODE_OFF:      return "off";
        case LLAMA_MOE_PAGING_MODE_EXPLICIT: return "explicit";
        case LLAMA_MOE_PAGING_MODE_OS:       return "os";
        case LLAMA_MOE_PAGING_MODE_AUTO:     return "auto";
    }
    return "unknown";
}

static const char * sparkmoe_io_mode_name(enum llama_moe_io_mode mode) {
    switch (mode) {
        case LLAMA_MOE_IO_MODE_BUFFERED: return "buffered";
        case LLAMA_MOE_IO_MODE_DIRECT:   return "direct";
    }
    return "unknown";
}

// The experts of the layer that ran last, one digit each: 0 = only on the drive, 1 = in memory, 2 = just read. Null when paging does not run.
static json sparkmoe_experts_json(const llama_context * ctx) {
    int32_t layer = -1;
    std::vector<uint8_t> states(4096);
    const int32_t count = llama_context_moe_paging_get_experts(ctx, &layer, states.data(), static_cast<int32_t>(states.size()));
    if (count <= 0) {
        return nullptr;
    }
    states.resize(std::min<size_t>(states.size(), count));
    std::string text;
    for (const auto state : states) {
        text += static_cast<char>('0' + state);
    }
    return {{"layer", layer}, {"count", count}, {"states", text}};
}

json sparkmoe_paging_stats_json(const llama_context * ctx) {
    llama_moe_paging_stats stats{};
    const bool enabled = llama_context_moe_paging_get_stats(ctx, &stats);
    const uint64_t accesses = stats.cache_hits + stats.cache_misses;
    const auto memory = sparkmoe_memory_snapshot();

    return {
        {"enabled", enabled},
        {"process_rss_bytes", memory.rss},
        {"process_peak_rss_bytes", memory.peak_rss},
        {"process_private_bytes", memory.private_bytes},
        {"cache_hits", stats.cache_hits},
        {"cache_misses", stats.cache_misses},
        {"cache_hit_rate", accesses == 0 ? 0.0 : (double) stats.cache_hits / (double) accesses},
        {"bytes_read", stats.bytes_read},
        {"read_count", stats.read_count},
        {"read_latency_us", stats.read_latency_us},
        {"average_read_latency_us", stats.read_count == 0 ? 0.0 : (double) stats.read_latency_us / (double) stats.read_count},
        {"evictions", stats.evictions},
        {"waits", stats.waits},
        {"duplicate_requests", stats.duplicate_requests},
        {"physical_bytes", stats.physical_bytes},
        {"direct_bytes", stats.direct_bytes},
        {"fallback_reads", stats.fallback_reads},
        {"cache_committed_bytes", stats.cache_committed_bytes},
        {"cache_limit_bytes", stats.cache_limit_bytes},
        {"device_committed_bytes", stats.device_committed_bytes},
        {"device_cache_hits", stats.device_cache_hits},
        {"device_upload_bytes", stats.device_upload_bytes},
        {"resident_experts", stats.resident_experts},
        {"pinned_experts", stats.pinned_experts},
        {"resize_pending_bytes", stats.resize_pending_bytes},
        {"resize_failures", stats.resize_failures},
        {"io_queue_us", stats.io_queue_us},
        {"remap_wait_us", stats.remap_wait_us},
        {"compute_wait_us", stats.compute_wait_us},
        {"async_experts", stats.async_experts},
        {"compute_with_io_pending", stats.compute_with_io_pending},
        {"prefetch_reads", stats.prefetch_reads},
        {"prefetch_hits", stats.prefetch_hits},
        {"prefetch_wasted", stats.prefetch_wasted},
        {"prefetch_promoted", stats.prefetch_promoted},
        {"prefetch_skipped", stats.prefetch_skipped},
        {"ple_cache_bytes", stats.ple_cache_bytes},
        {"ple_cache_hits", stats.ple_cache_hits},
        {"ple_pages_read", stats.ple_pages_read},
        {"ple_bytes_read", stats.ple_bytes_read},
        {"ple_evictions", stats.ple_evictions},
        {"experts", sparkmoe_experts_json(ctx)},
    };
}

json sparkmoe_config_json(const common_params & params, const llama_context * context, int slot_n_ctx) {
        char architecture[128]{};
        llama_model_meta_val_str(llama_get_model(context), "general.architecture", architecture, sizeof(architecture));
        llama_moe_paging_capabilities capabilities{};
        llama_model_moe_paging_capabilities(llama_get_model(context), &capabilities);
        const bool mtp_enabled = std::find(
            params.speculative.types.begin(),
            params.speculative.types.end(),
            COMMON_SPECULATIVE_TYPE_DRAFT_MTP) != params.speculative.types.end();
        return {
            {"mode", sparkmoe_paging_mode_name(params.moe_paging.mode)},
            {"model_architecture", architecture},
            {"expert_count", capabilities.expert_count},
            {"active_expert_count", capabilities.active_expert_count},
            {"indexed_expert_tensors", capabilities.indexed_tensor_count},
            {"dense_load_mode", llama_load_mode_name(params.load_mode)},
            {"io_mode", sparkmoe_io_mode_name(params.moe_paging.io_mode)},
            {"cache_bytes", params.moe_paging.cache_bytes},
            {"ple_cache_bytes", params.moe_paging.ple_cache_bytes ? params.moe_paging.ple_cache_bytes : 64ull * 1024 * 1024},
            {"cache_policy", params.moe_paging.cache_policy == LLAMA_MOE_CACHE_HYBRID ? "hybrid" : "lru"},
            {"cache_fixed", params.moe_cache_fixed},
            {"slots_per_layer", params.moe_paging.n_slots},
            {"io_threads", params.moe_paging.io_threads},
            {"overlap", params.moe_paging.overlap},
            {"prefetch", params.moe_paging.temporal_prefetch ? "temporal" : "off"},
            {"paged_layers", params.moe_paging.n_layers},
            {"io_timeout_ms", params.moe_paging.io_timeout_ms},
            {"context_size", llama_n_ctx(context)},
            {"context_size_per_slot", slot_n_ctx},
            {"model_context_train", llama_model_n_ctx_train(llama_get_model(context))},
            {"batch_size", llama_n_batch(context)},
            {"effective_ubatch_size", llama_n_ubatch(context)},
            {"parallel", params.n_parallel},
            {"context_shift", params.ctx_shift},
            {"ctx_checkpoints", params.n_ctx_checkpoints},
            {"checkpoint_min_step", params.checkpoint_min_step},
            {"cache_ram_mib", params.cache_ram_mib},
            {"cache_reuse", params.n_cache_reuse},
            {"cache_type_k", ggml_type_name(params.cache_type_k)},
            {"cache_type_v", ggml_type_name(params.cache_type_v)},
            {"mtp_enabled", mtp_enabled},
            {"mtp_separate_model", !params.speculative.draft.mparams.path.empty()},
            {"mtp_cache_bytes", params.moe_draft_cache_bytes},
            {"mtp_draft_tokens", params.speculative.draft.n_max},
            {"mtp_min_tokens", params.speculative.draft.n_min},
            {"mtp_p_min", params.speculative.draft.p_min},
        };
}

// The expert cache size that a client set while the model runs, 0 = the size the model loaded with.
static std::atomic<uint64_t> live_cache_bytes{0};

void sparkmoe_share_prompt_cache(llama_context * context, const common_params & params, size_t prompt_cache_bytes) {
    const auto & paging = params.moe_paging;
    llama_moe_paging_stats stats{};
    if (!context || paging.cache_policy != LLAMA_MOE_CACHE_HYBRID || paging.cache_bytes == 0 ||
            !llama_context_moe_paging_get_stats(context, &stats)) {
        return;
    }
    const uint64_t live = live_cache_bytes.load(std::memory_order_relaxed);
    const uint64_t budget = live ? live : paging.cache_bytes;
    // whole 32 MiB steps, so small prompts do not resize the expert cache on every request
    const uint64_t step = 32ull << 20;
    const uint64_t lent = params.moe_cache_fixed ? 0 : std::min<uint64_t>(budget, (prompt_cache_bytes + step - 1) / step * step);
    const uint64_t target = budget - lent;
    if (stats.cache_limit_bytes == target) {
        return;
    }
    if (!llama_context_moe_paging_request_cache_resize(context, target) || !llama_context_moe_paging_apply_cache_resize(context)) {
        SRV_WRN("the expert cache cannot shrink to %.0f MiB for the prompt cache\n", target / (1024.0 * 1024.0));
        return;
    }
    SRV_INF("expert cache limit %.0f MiB, %.0f MiB lent to the prompt cache\n", target / (1024.0 * 1024.0), lent / (1024.0 * 1024.0));
}

void server_routes::init_sparkmoe_routes(std::function<server_http_res_ptr()> make_response) {
    this->post_sparkmoe_cache = [this, make_response](const server_http_req & req) {
        auto res = make_response();
        const auto body = json::parse(req.body);
        const int64_t mib = body.value("cache_mib", int64_t(0));
        if (mib <= 0 || static_cast<uint64_t>(mib) > UINT64_MAX / (1024 * 1024) ||
                !llama_context_moe_paging_request_cache_resize(ctx_server_api.get_llama_context(), static_cast<uint64_t>(mib) * 1024 * 1024)) {
            res->status = 400;
            res->data = safe_json_to_str({{"error", "resize requires hybrid mode and a budget covering every layer floor"}});
        } else {
            live_cache_bytes.store(static_cast<uint64_t>(mib) * 1024 * 1024, std::memory_order_relaxed);
            res->status = 202;
            res->data = safe_json_to_str({{"accepted", true}, {"apply", "before next decode"}});
        }
        return res;
    };
    // Two models that write at the same time: each one uses its part of the threads that it loaded with. 1 = all of them again.
    this->post_sparkmoe_cpu_share = [this, make_response](const server_http_req & req) {
        auto res = make_response();
        const int models = json::parse(req.body).value("models", 0);
        if (models < 1 || models > 8) {
            res->status = 400;
            res->data = safe_json_to_str({{"error", "models must be a number from 1 to 8"}});
            return res;
        }
        const int threads = std::max(1, params.cpuparams.n_threads / models);
        llama_set_n_threads(ctx_server_api.get_llama_context(), threads, std::max(1, params.cpuparams_batch.n_threads / models));
        res->data = safe_json_to_str({{"threads", threads}});
        return res;
    };
    this->get_sparkmoe_status = [this, make_response](const server_http_req &) {
        auto res = make_response();
        res->data = safe_json_to_str({
            {"status", "ok"},
            {"paging", {
                {"enabled", params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_EXPLICIT},
                {"mode", sparkmoe_paging_mode_name(params.moe_paging.mode)},
            }},
        });
        return res;
    };

    this->get_sparkmoe_paging = [this, make_response](const server_http_req &) {
        auto res = make_response();
        res->data = safe_json_to_str(sparkmoe_paging_stats_json(ctx_server_api.get_llama_context()));
        return res;
    };

    this->post_sparkmoe_reset_stats = [this, make_response](const server_http_req &) {
        auto res = make_response();
        llama_context_moe_paging_reset_stats(ctx_server_api.get_llama_context());
        res->data = safe_json_to_str({
            {"ok", true},
            {"paging", sparkmoe_paging_stats_json(ctx_server_api.get_llama_context())},
        });
        return res;
    };

    this->get_sparkmoe_config = [this, make_response](const server_http_req &) {
        auto res = make_response();
        res->data = safe_json_to_str(sparkmoe_config_json(params, ctx_server_api.get_llama_context(), meta->slot_n_ctx));
        return res;
    };

}

void sparkmoe_drop_draft_methods(common_params_speculative & speculative) {
    auto & types = speculative.types;
    types.erase(std::remove_if(types.begin(), types.end(), [](common_speculative_type type) {
        return type == COMMON_SPECULATIVE_TYPE_DRAFT_SIMPLE || type == COMMON_SPECULATIVE_TYPE_DRAFT_EAGLE3 ||
               type == COMMON_SPECULATIVE_TYPE_DRAFT_MTP    || type == COMMON_SPECULATIVE_TYPE_DRAFT_DFLASH ||
               type == COMMON_SPECULATIVE_TYPE_DRAFT_DSPARK || type == COMMON_SPECULATIVE_TYPE_DRAFT_DFLASH2 ||
               type == COMMON_SPECULATIVE_TYPE_DRAFT_LILICORR;
    }), types.end());
    if (types.empty()) {
        types.push_back(COMMON_SPECULATIVE_TYPE_NONE);
    }
    speculative.draft.mparams = common_params_model();
    speculative.draft.ctx_tgt = nullptr;
    speculative.draft.ctx_dft = nullptr;
}
