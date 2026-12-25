# Spark Edge: start here in a new conversation

Updated 2026-12-25. This document replaces the need to reload the long research
and implementation conversation. Verify `git status` before doing new work.

For a separate Qwen3.8 Flash-Next research conversation, use the advisory
[QWEN38_FLASH_NEXT_HANDOFF.md](QWEN38_FLASH_NEXT_HANDOFF.md). It carries forward
earlier findings and open questions without prescribing the new design.

## December 2026: where to start

- Update 2026-12-25: the UI track (waves UI-1 to UI-13), waves 4 and 5 of 0.6 ([WAVES_4_5_PLAN_HE.md](WAVES_4_5_PLAN_HE.md)) and the removal of the old llama.cpp UI are done. The user postponed gate 0.6: do not start it unasked. The checks in the real window that wait for the user are in [UI_WINDOW_CHECKS_HE.md](UI_WINDOW_CHECKS_HE.md). The next version in the master plan is 0.7. The lines below are history.
- Update 2026-12-23: the December fix plan (waves A to K) and wave UI-10 (Windows integration, [UI10_PLAN_HE.md](UI10_PLAN_HE.md)) are done. Next is UI-11 (advanced chat), then waves 4 and 5 of 0.6. The line below is the history before it.
- Update 2026-12-22: before the UI track continues (UI-10), finish the December fix plan [FIXES_PLAN_DEC2026_HE.md](FIXES_PLAN_DEC2026_HE.md). Codex executed waves B, C, E, F, G and H while Claude was away. Waves C and I (audit fixes) passed the full gate and are on `main`, and the installed app was replaced with that build; wave A, planned again by Claude Code, passed the full gate, is on `main` (branch `plan/fixes-wave-a-model-control`) and is installed; wave D (expert cache size, first-run models) passed the full gate, is on `main` (branch `plan/fixes-wave-d-cache-picks`) and is installed; the UI track (UI-10) is next. Status in [UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md).
- Spark Edge 0.5.1-alpha runs on llama.cpp master `7258196bf` (2026-12-05), recorded in `UPSTREAM_BASE.txt`. Updater refs: backup `sparkmoe-backup/20261206-030942-31467e`, candidate branch `codex/upstream-20261206-030942-31467e`.
- New upstream models: Qwen4-35B-A3B (PLE streaming, MTP sidecar), MiniCPM5-15B-A2.5B and Inkling 2 Mini. Only test slices are validated, see [TEST_SLICES.md](TEST_SLICES.md). The slices are in `C:\models\Spark-Edge-Tiny`. Qwen4-35B-A3B UD-IQ4_NL loads with automatic settings on this 16 GB machine and runs at about 15 tokens per second for prompts and 3 for generation (see the wave 3.1 follow-up in [UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md)). MTP makes its generation slower on this machine, and the main file already has the MTP head, so the separate `mtp-` file is not needed (findings 32 and 33). The other full models are not validated here.
- Next work: the master plan [UPGRADE_MASTER_PLAN_HE.md](UPGRADE_MASTER_PLAN_HE.md), roadmap 0.6 (section 15.2), done in waves. Read [UPGRADE_PROGRESS.md](UPGRADE_PROGRESS.md) first: it holds the wave order, the status of each backlog item and what was measured. Wave 0 added API contract tests in `tools/sparkmoe/tests`; strict `xfail` tests name the backlog item that makes them pass. Wave 1 (R-01, A-05, E-01, E-02) is merged: a narrow manager lock, keep-alive, and error codes from `tools/sparkmoe/errors.json`. The developer checked the management screen during a long answer; the router queue and Claude Code compaction were checked by reading the code. Wave 2 (A-01, A-02, A-03, P-03, basic P-01) is merged: one default for chat and agents, memory plans from `llama-fit-params`, the prompt cache sharing the hybrid expert cache, EcoQoS opt-out and `scripts/measure-speed.py`. Wave 3 (A-10, A-04, A-06) is merged: a Claude Code connector checked against Claude Code 2.1.335 (attribution header off, one credential, the loaded context window), an optional background model for titles and summaries for every client (header `X-Spark-Priority: background` or model ID `spark-edge-background`), load progress in the keep-alive SSE comments, and agents that open at once while their model loads. Set `SPARK_EDGE_CLAUDE_CODE` to a `claude.exe` path to run `test_claude_code_connector.py` against a mock server. Wave 3.1 (A-07, A-08) is merged: a disk tier below the RAM prompt cache in `tools/sparkmoe/prompt-disk.cpp` (engine flags `--prompt-cache-disk` and `--prompt-cache-disk-mib`, manager settings `prompt_disk_cache` and `prompt_disk_cache_gib`). Saved prompts that leave RAM, states over the RAM limit and the conversations of a model that stops go to the SSD at low I/O priority; the manager unloads the models before it stops the router, so conversations survive a restart. The first checkpoint of a conversation (the end of the system prompt and tools) is kept when checkpoints are trimmed. A-07 needed no routing code, because expert paging uses one slot. After wave 3.1, the real Qwen4-35B-A3B check fixed its memory plan (the streamed PLE table), made the hybrid expert cache the default, gave paged models a microbatch of 512 and made hybrid generation as fast as lru. Checks that need a large model wait in [REAL_MODEL_CHECKS_HE.md](REAL_MODEL_CHECKS_HE.md). Wave 3.2 came from real use with Smarti and the chat: it fixed the abort of vision models with the prompt disk cache (`get_tokens()` asserts on the tokens of a model with an mmproj, at every stop and when a prompt left RAM), made 512 the default microbatch (defaults revision 4), and added the model settings `vision` (load the mmproj or not) and `image_max_tokens`. An image request in the chat that never reached the model was not reproduced; the manager now logs a request that waits more than 30 seconds before it is forwarded. Set `SPARK_EDGE_VISION_MODEL_DIR` to a folder with a small vision model and its mmproj to run `test_vision_model.py`. The next wave is wave 4 (R-02 supervisor, R-03 orderly shutdown).
- Findings from this refresh for the plan:
  - The per-layer cache divides the budget equally between layers. Layers with larger experts (Inkling's Q8_0 layers) raise the minimum for every layer. Sizing each layer by its expert bytes belongs in plan sections 8.3 and 8.6.
  - A looped graph visits one layer under several graph layer ids. Paging now keys on the layer that owns the experts. ctest has no looped fixture yet; only the Inkling slice covers it.
  - Upstream tests can stop compiling with MSVC between syncs (`test-mtmd-model.cpp` this time). The full Windows gate catches it.

## Decisions that must persist

- Spark Edge remains the product and the only paging engine. BigMoeOnEdge is a
  source of measured ideas, not a dependency, alternate backend or copied engine.
- Default inference is lossless relative to the selected quantized weights:
  no dropped/substituted experts, changed routing or reduced top-k.
- Preserve per-layer caches, partial-layer paging, manual pinning, Hebrew Windows
  paths, full llama-server/OpenAI APIs, chat/control UI, settings, MTP and context UX.
- `qwen4exp` (Qwen3.8-Flash-Next, Qwen4-35B-A3B) PLE streaming and MTP are
  implemented; see `QWEN38_IMPLEMENTATION.md`.
- Predictive prefetch is not shipped. A transition-predictor experiment was slower;
  its archived patch is not BMoE's hidden-state gate predictor.
- Push, merge to main and replacing the installed version happen only when the
  user asks, for each action. The December 2026 refresh was pushed at the user's
  request. No PR or public release has been authorized.

## Current foundation

llama.cpp moved from `6b4dc2116a92c5c8f2782bfe51fabe5ee66fb5ef` to stable
`c1d0e7a004015f23bc0233470b747b596f29b264` (+644 upstream commits).
Recovery branch and tag: `sparkmoe-pre-upstream-refresh`, commit `c77dd6800`.
Implementation branch: `codex/upstream-refresh-v0.3.0`; local main receives its
history without rewriting it. Product release: 0.4.1-alpha, Windows x64 AVX2.

Read only what the new task needs:

| Need | Starting document/code |
| --- | --- |
| Cumulative changes, test limits, packaging | `docs/REFRESH_REPORT.md` |
| Actual performance observations and algorithms | `docs/ENGINE_UPGRADES.md` |
| User's minute-long wait and live settings | `docs/LATENCY_INVESTIGATION.md` |
| Upstream hooks and exact patched-file inventory | `docs/UPSTREAM_INTEGRATION.md`, `docs/UPSTREAM_PATCH_INVENTORY.md` |
| Update/rollback workflow | `docs/UPDATING_LLAMA_CPP.md` |
| Algorithm work | `src/moe-paging/`, especially paging/cache/I/O/readiness/row-stream |
| CLI/loader/graph integration | `common/sparkmoe.*`, `src/moe-paging/moe-integration.*` |
| Desktop and API | `tools/sparkmoe/` |

The original BMoE research is locally archived at
`C:/codex-output/sparkmoe-bmoe-research-20260831/DECISION_REPORT.md`.
Its alternate-backend recommendation was rejected by the user. Do not restart
that architecture discussion. The mechanism findings remain useful.

## Earlier task: request latency tuning (now part of the master plan)

The user reports correct working inference but slow visible prefill. The installed
0.4.0-alpha server was left running, with no settings changed. It used direct I/O,
hybrid 5120 MiB, 3 I/O workers, auto CPU threads, context 4096, batch 1024,
effective microbatch 32, MTP 3, overlap off, prefetch off. Its cumulative metrics
showed 334 prompt tokens in 89.876 seconds and 67 generation tokens in 19.8314
seconds. These do not isolate the reported request or prove a regression.

Follow-up: the user confirmed an enabled browser tool. The supplied chat template
adds a long system block for nonempty `tools`, even without a system prompt in
the UI. Inspect the rendered request and actual token count in future benchmarks;
do not assume the typed two-token message was the entire model input. This does
not establish the exact duration or cause of every part of the reported delay.

Version 0.4.1-alpha repairs Unicode log creation/reading and enables timestamps.
Ask the user to use it at their next convenient restart; do not kill an active
installed server. Separate initial SSE, first progress update, first generated
token, target/draft prefill and decode. Do not confuse logical batch progress
with per-token execution. Follow the one-variable A/B order in
`LATENCY_INVESTIGATION.md`; do not label suggested settings as proven faster.

The local host has 16 GB RAM and was down to about 1.4 GiB free. Never start another
large model alongside the user's running Qwen server. No giant downloads are
needed. Existing models are under `C:/models`: Ling-3.0-tiny Q4_K_M (~4.8 GB),
Qwen3.6 35B-A3B IQ4_NL (~18.5 GB), and small dense fixtures/models.

## Other bounded tasks suitable for separate conversations

1. Performance: instrument request-level timings and compare buffered/direct,
   overlap, cache policies and MTP on this hardware. Keep token output/correctness
   checks separate from timing observations; use repeated paired runs.
2. Portability: execute Linux/generic CI and direct-I/O tests. They are configured
   but were not run on this Windows host. Do not count workflow files as a hosted
   CI pass. GPU paging is not newly validated.
3. Release QA: visual Hebrew/English chat and control-panel checks, installer
   upgrade/uninstall, signing, HTTPS/OpenSSL packaging. The current native build
   supports local HTTP; OpenSSL was unavailable. Do not publish automatically.
4. Future model work: a separately authorized Qwen3.8 capability/loader/graph and
   bounded PLE row integration, with explicit RAM/read budgets and equivalence
   tests. Existing generic row infrastructure is preparation, not model support.
5. Predictive prefetch research: only in an experimental branch, only after a
   representative workload and positive repeated benchmarks justify shipping.

Each task can start in a fresh chat using this file and the relevant linked
document. There is no requirement to retain the previous conversation context.

## Useful commands

```powershell
git status --short
python scripts/sparkmoe-upstream.py check
python scripts/sparkmoe-upstream.py drift --fetch
.\scripts\update-upstream.ps1
```

The updater creates an isolated candidate and backup refs, builds/tests, and
reports GREEN/YELLOW/RED. It never commits, promotes or pushes automatically.
Use its resume mode for conflicts; do not rewrite the stable branch.

```powershell
.\scripts\build-windows.ps1 -Variant avx2 -RunTests
```

This full gate does not touch a running Spark Edge (the default port is 7272).
For isolated HTTP regression while the user's Desktop is open:

```powershell
python scripts/test-sparkmoe-server.py --bin-dir build-upstream-refresh/bin --log-dir build-upstream-refresh/http-smoke --skip-manager
```

Native regressions generate tiny dense/MoE/sharded GGUF files. Real-model
equivalence: `scripts/validate-real-model.ps1`; engine observations:
`scripts/benchmark-paging.py`; HTTP/MTP smoke: `scripts/smoke-real-server.py`.
Check each script's help before choosing options. Preserve matching kernels and
microbatch for strict logit comparisons: changing resident microbatch alone
produced numerical differences in Ling, unrelated to paging correctness.

Generated builds and research logs are not tracked. Release installers/ZIPs and
SHA256 manifests are in `artifacts/release/`. Worktree validation logs and saved
patches are retained under `artifacts/validation/`; source and recovery branches
remain in Git. No model files or private request contents belong in commits.
