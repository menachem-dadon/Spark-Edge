// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "moe-capabilities.h"
#include <cstring>

namespace llama_moe {
const architecture_capability & capability_for(const char * architecture) {
    static const architecture_capability registry[] = {
        {"llama", "synthetic F32 MoE full-logit and multi-shard regression", true},
        {"bailingmoe3", "Ling-3.0-tiny Q4_K_M full-logit regression, matching CPU kernels", true},
        {"qwen35moe", "Qwen3.6 IQ4_NL load/generation evidence; full-logit matrix pending", false},
        {"qwen4exp", "Qwen4-35B-A3B Q4_K_M slice full-logit parity with PLE streaming and MTP sidecar; full-model validation pending", false},
        {"minicpm5_moe", "MiniCPM5-15B-A2.5B Q4_K_M slice full-logit parity; full-model validation pending", false},
        {"inkling2_loop", "Inkling-2-Mini IQ4_NL expert slice full-logit parity; full-model validation pending", false},
        {"gemma4", "Gemma 4 Q4_0 load/generation evidence; full-logit matrix pending", false},
    };
    static const architecture_capability fallback{
        "unregistered", "experimental standard routed layout; requires model-specific validation", false};
    for (const auto & entry : registry) {
        if (architecture && std::strcmp(architecture, entry.architecture) == 0) { return entry; }
    }
    return fallback;
}
}
