# Licensing map

Spark Edge is a multi-license repository. The repository-level `LICENSE` is the upstream llama.cpp MIT license. It remains in force for upstream code and for modifications made directly inside upstream-derived files.

The original Spark Edge components listed below are offered under the PolyForm Noncommercial License 1.0.0 in `LICENSE-SPARKMOE-NONCOMMERCIAL.md`:

- `assets/branding/`
- `config/presets/`
- `src/moe-paging/`
- `tools/sparkmoe/`
- `tools/sparkmoe-iobench/`
- `tools/spark-ui/`, except `tools/spark-ui/embed.cpp`, which is based on the upstream `tools/ui/embed.cpp` and stays MIT
- `packaging/`
- `scripts/build-installer.ps1`
- `scripts/build-linux.sh`
- `scripts/build-windows.ps1`
- `scripts/diagnostics.ps1`
- `scripts/package-windows.ps1`
- `scripts/update-upstream.ps1`
- `scripts/update-upstream.sh`
- `scripts/validate-real-model.ps1`
- `.github/workflows/sparkmoe-ci.yml`
- `.github/workflows/sparkmoe-release.yml`
- `tests/test-moe-paging.cpp`
- `tests/test-moe-regression.cpp`
- `scripts/test-sparkmoe-server.py`
- `scripts/sparkmoe-upstream.py`
- `scripts/benchmark-paging.py`
- `tests/test-upstream-updater.py`
- `config/upstream-integration.json`
- `tools/ui/src/lib/services/sparkmoe.service.ts`
- `tools/ui/src/routes/sparkmoe/+page.svelte`
- Spark Edge documentation created in this fork, except text copied from upstream.

The following remain MIT even when they contain Spark Edge integration hooks, because they are upstream-derived files and separating a patch-level license inside them would be ambiguous:

- `src/moe-paging/moe-integration.h` and `src/moe-paging/moe-integration.cpp`
- `tools/sparkmoe/server-api.h` and `tools/sparkmoe/server-api.cpp`

- `include/llama.h`
- `common/`
- upstream files under `src/` outside `src/moe-paging/`
- upstream files under `tools/server/`, `tools/ui/`, and `tools/llama-bench/`
- upstream CMake files, tests, examples, conversion tools, and GGML code

Third-party components keep their own licenses as documented in `THIRD_PARTY_NOTICES.md`. Model files are not distributed and have separate terms described in `docs/MODEL_LICENSES.md`.

Commercial use of the PolyForm-covered components requires a separate license from the Spark Edge copyright holders. This file is an engineering ownership map, not legal advice. Before public release, replace the generic required notice with the legal name or entity that actually owns the original work and have counsel review the boundary.
