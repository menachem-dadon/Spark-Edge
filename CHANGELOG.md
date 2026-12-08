# Changelog

## Unreleased

- Prompt disk cache: each model keeps saved prompts on the SSD, in `prompt-cache` under the data folder. A saved prompt that leaves the RAM prompt cache, or that is larger than its limit, is written at low I/O priority; a model that stops (unload, a switch to another model, sleep) writes its idle conversation and its RAM entries first. Before a restart, a stop or an exit, the manager unloads the loaded models so their conversations are saved, and a request after the restart reads them back instead of computing the prompt again. Entries are kept per model file, build and KV layout, with the checkpoints and the draft state. The new router settings `prompt_disk_cache` (on by default) and `prompt_disk_cache_gib` (1 to 1024, default 16) are under "Keep conversations on disk" in the advanced server settings, with the space in use and a button that clears them. New routes: `GET /api/prompt-disk-cache` and `POST /api/prompt-disk-cache/clear`. Engine flags: `--prompt-cache-disk` and `--prompt-cache-disk-mib`.
- When the context checkpoints of a conversation are full, the first one stays: it ends the system prompt and the tools, so a new session of the same agent on a hybrid model starts from it instead of computing the whole prompt again.
- Sessions of different agents on the one slot of expert paging each return to their own saved state, chosen by the prompt prefix, from RAM or from disk.

- Background model: the new router setting `background_model` ("Model for background requests" in the advanced server settings, off by default) names a small library model for titles and summaries. A generation request with the header `X-Spark-Priority: background`, or with the model ID `spark-edge-background`, goes to it when its files exist, it did not fail to load and the request body is at most twice its context in bytes. Otherwise the request stays on the model it asks for; `spark-edge-background` without a background model goes to the model that answered last and is still loaded. The background model does not count in `models-max`: before another model loads, the manager unloads the idle model used least recently, never a model with an active request. Its memory plan uses a context of at most 16K and no prompt cache, and the plans of the other models keep its memory free while it is not loaded (`background_reserve_mib`). The built-in chat sends title requests as background requests, Claude Code gets it as `ANTHROPIC_SMALL_FAST_MODEL` and OpenCode as `small_model`.
- Keep-alive comments in streams now carry the state of the wait: `: spark-edge status=<waiting|starting|loading|queued> model=<id>`, with `progress=<0-100>` while the model loads, every 5 seconds after the first. The router reports load progress in `GET /models` while a model loads.
- Launching an agent starts loading its model and opens the agent at once, instead of waiting up to 120 seconds; the first request waits for the load.
- Claude Code connector, checked against Claude Code 2.1.335: the attribution header is off (`CLAUDE_CODE_ATTRIBUTION_HEADER=0`), so a new conversation reads the system prompt and tools from the prompt cache; the local key goes only in `ANTHROPIC_AUTH_TOKEN` with an empty `ANTHROPIC_API_KEY`; provider settings in Claude Code settings files cannot redirect the process; nonessential traffic, error reporting and the claude.ai MCP servers are off; the context window, auto-compact window and output limit follow the loaded context; streams may stay quiet for 30 minutes. A warning shows when the context is below 32K tokens.
- Codex connector: `stream_idle_timeout_ms` is 30 minutes, so Codex waits while a large model loads.

- One default for chat and agents, as upstream: context shift is off (a full context returns an error instead of silently dropping messages), 32 context checkpoints, an 8 GiB prompt cache (`cache-ram`) and `cache-reuse` 256. Settings saved by an earlier version that still hold the old defaults (context shift on, 4 checkpoints, no prompt cache) move to the new ones; values changed by the user stay. The KV cache stays f16 by default.
- The manager measures how much memory a model needs for its context with `llama-fit-params`, which now ships with Spark Edge, without loading the model. It measures each model once per file and settings, in the background while no request runs and before the first load, and keeps the results in `memory-measurements.json`. When the measurement fails, it falls back to the metadata estimate.
- Automatic settings plan the context (32K to 64K, up to 128K when the model fits in memory), the expert cache, the prompt cache and the number of checkpoints from the measurement. `GET /api/model-profile` reports the plan, including `memory_source`, `prompt_cache_mib`, `checkpoint_mib` and `agent_ready`. Agent connections get the context the model loads with.
- With the hybrid expert cache, the prompt cache borrows its memory from the expert cache while it holds saved prompts, in 32 MiB steps, and gives it back when they are removed. With the default lru cache the prompt cache gets a fixed share of one full context.
- Spark Edge and its model processes opt out of Windows power throttling (EcoQoS), so a model keeps full speed while another window is in front. The new application setting "Save power on battery" (`power_saving_on_battery`, off by default) allows throttling on battery. `GET /api/status` reports the power state.
- Added `scripts/measure-speed.py`: prompt processing, generation, a repeated prompt and an agent turn after a background request, through the running API, with median and interquartile range and the version, engine and settings in the JSON output.
- Model settings: a new field for `cache-reuse`, and the prompt cache field is labeled as such (-1 means no limit).

- The manager no longer holds one lock for the whole length of a generation request. It prepares the model under the lock, counts the request, and releases the lock before forwarding. A long non-streaming request no longer blocks requests to other models, loads, unloads or management calls. Requests for a model that is not loaded wait in the router queue instead of failing, and a model whose settings are applied can be loaded by hand while another model answers. Settings that need a router reload still wait until no request is active; the waiting request gets keep-alive.
- Unloading a model is refused (409) only while that model serves a request. Restart, stop and engine switches still wait for all requests.
- Generation requests have no 10-minute limit. The manager and the router (`--timeout`) use 24 hours as a backstop, and a request still stops when its client disconnects.
- Keep-alive: when a generation request has no answer after `keepalive_seconds` (application setting, default 30, 0 turns it off), the manager sends status 200 and then, at once and every few seconds after, a space for JSON or an SSE comment for streams. An error that arrives later goes into the body in the shape of the protocol.
- Errors on the API port follow `tools/sparkmoe/errors.json`: each code has an HTTP status, OpenAI and Anthropic types, and English and Hebrew messages. `/v1/messages` returns the Anthropic envelope. An unknown model returns 404 `model_not_found`, a busy or starting server returns 503 with `Retry-After` (529 `overloaded_error` for Anthropic), and a prompt over the context returns `context_length_exceeded` with the message `prompt is too long: N tokens > M maximum`. Error events in a stream are rewritten for the protocol, and a stream cut by an engine failure ends with an error event.

## 0.5.1-alpha - 2026-12-06

- Synchronized llama.cpp to master `7258196bf` (396 upstream commits). This adds Qwen4-35B-A3B (the `qwen4` tokenizer, chat template and parser, and the MTP hidden-norm fix), MiniCPM5 MoE, Inkling 2 updates and the new FP8/NVFP4 weight and input scales.
- Explicit paging applies per-expert weight scales by the original expert ids. Expert input scales fail with an explicit error, because a paged slot cannot select them.
- Looped models page their experts by the layer that owns them. Inkling 2 visits layers 6-17 three times per token under other graph layer ids; before this fix the second and third passes read unpaged expert memory and produced non-finite logits.
- MTP with a microbatch smaller than the rollback window now uses sequence checkpoints instead of aborting, also without paging.
- The Qwen PLE, checkpoint and MTP regression runs in ctest. It now trims the full-attention cells after a partial restore, as the server does.
- Added `scripts/slice-gguf-remote.py` and `docs/TEST_SLICES.md`. Slices of Qwen4-35B-A3B, MiniCPM5-15B-A2.5B and Inkling 2 Mini pass full-logit paging parity.
- `tests/test-mtmd-model.cpp` from upstream did not compile with MSVC (implicit lambda captures). Three constants are now `static constexpr`, which a lambda without captures can read.

## 0.2.0-alpha - 2026-07-13

- Added launcher and chat settings for MTP, context size, batching, KV cache precision, prompt cache, context shift, and controlled server restart.
- Added a redesigned local control center with startup state, effective configuration, paging metrics, log tail, recommendations, and clearer explanations.
- Enabled exact expert paging for standard routed MoE tensor layouts, including Gemma 4 26B-A4B, while retaining explicit load-time validation.
- Allowed MTP draft contexts to use their own bounded expert paging manager.
- Added a public project map and supported-model policy.
- Automatically clamp the physical microbatch to the exact MoE slot capacity instead of aborting during prompt processing.
- Report the effective microbatch through the SparkMoE server configuration endpoint.

## 0.1.0-alpha - 2026-07-12

- Based the fork on llama.cpp commit recorded in `UPSTREAM_BASE.txt`.
- Added exact CPU MoE expert paging for Qwen3.5/Qwen3.6 MoE GGUF models.
- Added single/split GGUF indexing, Windows overlapped I/O, POSIX positional I/O, per-layer LRU slot caches, statistics, CLI flags, server endpoints, launcher, benchmarks, tests, and release tooling.
- Full 35B-A3B real-model validation remains a stable-release gate.
