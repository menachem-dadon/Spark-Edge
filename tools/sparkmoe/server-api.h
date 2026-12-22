// SPDX-License-Identifier: MIT
// SparkMoE integration extracted from MIT-licensed upstream patches.

#pragma once
#include "common.h"
#include "json.h"

const char * sparkmoe_paging_mode_name(llama_moe_paging_mode mode);
common_json sparkmoe_paging_stats_json(const llama_context * context);
common_json sparkmoe_config_json(const common_params & params, const llama_context * context, int slot_n_ctx);
// With the hybrid expert cache, lend the prompt cache its memory from the expert budget while it holds saved prompts.
// A fixed cache (--moe-cache-fixed) lends nothing and stays at its size.
void sparkmoe_share_prompt_cache(llama_context * context, const common_params & params, size_t prompt_cache_bytes);

struct server_prompt_cache;
struct common_speculative;
// Add the disk tier to the prompt cache when --prompt-cache-disk is set.
// needs_checkpoints: the model cannot cut its state at any token (recurrent or SWA), a cut needs a checkpoint.
void sparkmoe_attach_prompt_disk(server_prompt_cache & cache, const common_params & params, llama_context * ctx_tgt, llama_context * ctx_dft,
        common_speculative * spec, bool has_mtmd, bool needs_checkpoints, int32_t n_ctx_slot);
// Remove the speculative methods that need a draft context and the draft model, keep the n-gram methods.
void sparkmoe_drop_draft_methods(common_params_speculative & speculative);
