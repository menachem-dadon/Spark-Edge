// SPDX-License-Identifier: MIT
// SparkMoE integration extracted from MIT-licensed upstream patches.

#include "sparkmoe.h"
#include "log.h"
#include <stdexcept>

std::vector<common_arg> sparkmoe_options() {
    std::vector<common_arg> options;
    auto add_opt = [&](common_arg option) { options.push_back(std::move(option)); };
    add_opt(common_arg(
        {"--moe-paging"}, "off|explicit|os|auto",
        "MoE expert paging mode (default: off)",
        [](common_params & params, const std::string & value) {
            if (value == "off") {
                params.moe_paging.mode = LLAMA_MOE_PAGING_MODE_OFF;
            } else if (value == "explicit") {
                params.moe_paging.mode = LLAMA_MOE_PAGING_MODE_EXPLICIT;
            } else if (value == "os") {
                params.moe_paging.mode = LLAMA_MOE_PAGING_MODE_OS;
            } else if (value == "auto") {
                params.moe_paging.mode = LLAMA_MOE_PAGING_MODE_AUTO;
            } else {
                throw std::invalid_argument("invalid MoE paging mode");
            }
        }
    ).set_env("LLAMA_ARG_MOE_PAGING"));
    add_opt(common_arg(
        {"--moe-paging-cache-mib"}, "N",
        "total explicit MoE expert cache budget in MiB",
        [](common_params & params, const std::string & value) {
            const uint64_t mib = std::stoull(value);
            if (mib == 0 || mib > UINT64_MAX / (1024ull * 1024ull)) {
                throw std::invalid_argument("invalid MoE cache size");
            }
            params.moe_paging.cache_bytes = mib * 1024ull * 1024ull;
        }
    ).set_env("LLAMA_ARG_MOE_PAGING_CACHE_MIB"));
    add_opt(common_arg(
        {"--moe-slots"}, "N",
        "expert slots per MoE layer; must cover all active experts",
        [](common_params & params, int value) {
            if (value <= 0) {
                throw std::invalid_argument("MoE slot count must be positive");
            }
            params.moe_paging.n_slots = value;
        }
    ).set_env("LLAMA_ARG_MOE_SLOTS"));
    add_opt(common_arg(
        {"--moe-io-threads"}, "N",
        "worker threads used for expert reads",
        [](common_params & params, int value) {
            if (value <= 0 || value > 128) {
                throw std::invalid_argument("MoE I/O thread count must be between 1 and 128");
            }
            params.moe_paging.io_threads = value;
        }
    ).set_env("LLAMA_ARG_MOE_IO_THREADS"));
    add_opt(common_arg(
        {"--moe-io-mode"}, "buffered|direct",
        "expert read mode; aligned direct I/O validates bytes and falls back to buffered reads when needed",
        [](common_params & params, const std::string & value) {
            if (value == "buffered") {
                params.moe_paging.io_mode = LLAMA_MOE_IO_MODE_BUFFERED;
            } else if (value == "direct") {
                params.moe_paging.io_mode = LLAMA_MOE_IO_MODE_DIRECT;
            } else {
                throw std::invalid_argument("invalid MoE I/O mode");
            }
        }
    ).set_env("LLAMA_ARG_MOE_IO_MODE"));
    add_opt(common_arg(
        {"--moe-cache-policy"}, "lru|hybrid",
        "per-layer LRU (default), or a shared budget with per-layer floors and runtime resize",
        [](common_params & params, const std::string & value) {
            if (value == "lru") { params.moe_paging.cache_policy = LLAMA_MOE_CACHE_PER_LAYER; }
            else if (value == "hybrid") { params.moe_paging.cache_policy = LLAMA_MOE_CACHE_HYBRID; }
            else { throw std::invalid_argument("invalid MoE cache policy"); }
        }
    ).set_env("LLAMA_ARG_MOE_CACHE_POLICY"));
    add_opt(common_arg(
        {"--moe-cache-fixed"}, "on|off",
        "keep the hybrid expert cache at its budget; off lends its memory to saved prompts (default: off)",
        [](common_params & params, const std::string & value) {
            if (value != "on" && value != "off") { throw std::invalid_argument("invalid fixed MoE cache mode"); }
            params.moe_cache_fixed = value == "on";
        }
    ).set_env("LLAMA_ARG_MOE_CACHE_FIXED"));
    add_opt(common_arg(
        {"--moe-overlap"}, "on|off",
        "CPU compute/I/O overlap with per-expert readiness (default: off)",
        [](common_params & params, const std::string & value) {
            if (value != "on" && value != "off") { throw std::invalid_argument("invalid MoE overlap mode"); }
            params.moe_paging.overlap = value == "on";
        }
    ).set_env("LLAMA_ARG_MOE_OVERLAP"));
    add_opt(common_arg(
        {"--moe-prefetch"}, "off|temporal",
        "bounded, demand-priority next-layer temporal prefetch (default: off)",
        [](common_params & params, const std::string & value) {
            if (value != "off" && value != "temporal") { throw std::invalid_argument("invalid MoE prefetch mode"); }
            params.moe_paging.temporal_prefetch = value == "temporal";
        }
    ).set_env("LLAMA_ARG_MOE_PREFETCH"));
    add_opt(common_arg(
        {"--moe-paged-layers"}, "N",
        "page routed experts in the first N model layers (0 = all)",
        [](common_params & params, int value) {
            if (value < 0) { throw std::invalid_argument("invalid paged layer count"); }
            params.moe_paging.n_layers = value;
        }
    ).set_env("LLAMA_ARG_MOE_PAGED_LAYERS"));
    add_opt(common_arg(
        {"--moe-dense-residency"}, "auto|mmap|resident|locked",
        "upstream loader policy for dense/shared weights; locked requests OS RAM locking",
        [](common_params & params, const std::string & value) {
            if (value == "auto") { params.load_mode = LLAMA_LOAD_MODE_AUTO; }
            else if (value == "mmap") { params.load_mode = LLAMA_LOAD_MODE_MMAP; }
            else if (value == "resident") { params.load_mode = LLAMA_LOAD_MODE_NONE; }
            else if (value == "locked") { params.load_mode = LLAMA_LOAD_MODE_MLOCK; }
            else { throw std::invalid_argument("invalid dense/shared residency policy"); }
        }
    ).set_env("LLAMA_ARG_MOE_DENSE_RESIDENCY"));
    add_opt(common_arg(
        {"--moe-ple-cache-mib"}, "MiB",
        "bounded PLE page cache, separate from expert cache (default: 64 MiB)",
        [](common_params & params, int value) {
            if (value < 1 || value > 4096) { throw std::invalid_argument("PLE cache must be 1..4096 MiB"); }
            params.moe_paging.ple_cache_bytes = uint64_t(value) * 1024 * 1024;
        }
    ).set_env("LLAMA_ARG_MOE_PLE_CACHE_MIB"));
    add_opt(common_arg(
        {"--moe-draft-cache-mib"}, "MiB",
        "expert cache for a separate Qwen Flash-Next MTP head (default: 256 MiB)",
        [](common_params & params, int value) {
            if (value < 1 || value > 65536) { throw std::invalid_argument("invalid draft cache budget"); }
            params.moe_draft_cache_bytes = uint64_t(value) * 1024 * 1024;
        }
    ).set_env("LLAMA_ARG_MOE_DRAFT_CACHE_MIB"));
    add_opt(common_arg(
        {"--prompt-cache-disk"}, "PATH",
        "folder for the disk tier of the prompt cache: prompts that leave RAM stay there across restarts (default: off)",
        [](common_params & params, const std::string & value) {
            params.prompt_cache_disk_path = value;
        }
    ).set_examples({LLAMA_EXAMPLE_SERVER}).set_env("LLAMA_ARG_PROMPT_CACHE_DISK"));
    add_opt(common_arg(
        {"--prompt-cache-disk-mib"}, "N",
        "disk space for the disk tier of the prompt cache, shared by all models in the folder (default: 16384 MiB)",
        [](common_params & params, int value) {
            if (value < 1) {
                throw std::invalid_argument("the prompt disk cache needs at least 1 MiB");
            }
            params.prompt_cache_disk_bytes = uint64_t(value) * 1024 * 1024;
        }
    ).set_examples({LLAMA_EXAMPLE_SERVER}).set_env("LLAMA_ARG_PROMPT_CACHE_DISK_MIB"));
    options.push_back(common_arg(
        {"--spark-edge-engine"}, "PATH",
        "Spark Edge managed model-worker executable",
        [](common_params &, const std::string &) {}
    ).set_examples({LLAMA_EXAMPLE_SERVER}).set_env("SPARK_EDGE_ENGINE"));
    options.push_back(common_arg(
        {"--spark-edge-engine-fallback"}, "PATHS",
        "Spark Edge managed model-worker fallback executables",
        [](common_params &, const std::string &) {}
    ).set_examples({LLAMA_EXAMPLE_SERVER}).set_env("SPARK_EDGE_ENGINE_FALLBACK"));
    return options;
}

void sparkmoe_normalize_params(common_params & params) {
    if (params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_AUTO) {
        params.moe_paging.mode = params.moe_paging.n_slots > 0 || params.moe_paging.cache_bytes > 0 ?
            LLAMA_MOE_PAGING_MODE_EXPLICIT : LLAMA_MOE_PAGING_MODE_OS;
        LOG_INF("MoE paging auto selected %s mode because %s\n",
            params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_EXPLICIT ? "explicit" : "os",
            params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_EXPLICIT ? "a cache limit was provided" : "no explicit cache limit was provided");
    }
    if (params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_EXPLICIT &&
            params.moe_paging.n_slots <= 0 && params.moe_paging.cache_bytes == 0) {
        params.moe_paging.n_slots = 8;
        LOG_INF("MoE paging: using 8 slots per layer; the active expert count can raise this minimum\n");
    }
    if (params.moe_paging.mode == LLAMA_MOE_PAGING_MODE_OS && params.load_mode == LLAMA_LOAD_MODE_AUTO) {
        params.load_mode = LLAMA_LOAD_MODE_MMAP;
    }

}
