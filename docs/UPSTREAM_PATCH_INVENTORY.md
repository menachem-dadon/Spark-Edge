# Maintained upstream patch inventory

Base: `7258196bf3df9cd7d78e8a00111f5412cf8c55da`. Generated from the manifest and working-tree diff.

54 patched upstream files; 14 integration groups. Spark Edge-owned additions are excluded.

| Upstream file | Added lines | Removed lines |
| --- | ---: | ---: |
| `.gitignore` | 21 | 0 |
| `CMakeLists.txt` | 3 | 0 |
| `CONTRIBUTING.md` | 11 | 186 |
| `README.md` | 99 | 79 |
| `SECURITY.md` | 13 | 100 |
| `common/CMakeLists.txt` | 1 | 0 |
| `common/arg.cpp` | 4 | 0 |
| `common/chat.cpp` | 8 | 0 |
| `common/common.cpp` | 17 | 0 |
| `common/common.h` | 15 | 0 |
| `common/jinja/caps.cpp` | 39 | 9 |
| `common/jinja/caps.h` | 5 | 0 |
| `common/jinja/runtime.h` | 2 | 0 |
| `common/jinja/value.cpp` | 3 | 0 |
| `common/log.cpp` | 1 | 1 |
| `common/preset.cpp` | 94 | 57 |
| `common/speculative.cpp` | 25 | 0 |
| `ggml/include/ggml-cpu.h` | 4 | 0 |
| `ggml/src/CMakeLists.txt` | 4 | 0 |
| `ggml/src/ggml-cpu/arch/x86/repack.cpp` | 18 | 28 |
| `ggml/src/ggml-cpu/ggml-cpu.c` | 1 | 0 |
| `ggml/src/ggml-cpu/ggml-cpu.cpp` | 12 | 0 |
| `ggml/src/ggml-vulkan/vulkan-shaders/vulkan-shaders-gen.cpp` | 14 | 2 |
| `include/llama.h` | 114 | 0 |
| `src/CMakeLists.txt` | 3 | 1 |
| `src/llama-context.cpp` | 42 | 1 |
| `src/llama-context.h` | 9 | 0 |
| `src/llama-cparams.h` | 2 | 0 |
| `src/llama-graph.cpp` | 56 | 6 |
| `src/llama-graph.h` | 13 | 1 |
| `src/llama-model-loader.cpp` | 9 | 0 |
| `src/llama-model-loader.h` | 9 | 0 |
| `src/llama-model.cpp` | 15 | 2 |
| `src/llama-model.h` | 8 | 0 |
| `src/models/qwen4exp.cpp` | 37 | 14 |
| `tests/CMakeLists.txt` | 18 | 0 |
| `tests/test-chat-template.cpp` | 12 | 1 |
| `tests/test-chat.cpp` | 16 | 0 |
| `tests/test-model-resolution.cpp` | 49 | 0 |
| `tests/test-mtmd-model.cpp` | 3 | 3 |
| `tools/CMakeLists.txt` | 3 | 0 |
| `tools/llama-bench/llama-bench.cpp` | 160 | 3 |
| `tools/server/CMakeLists.txt` | 5 | 1 |
| `tools/server/README.md` | 1 | 1 |
| `tools/server/server-common.cpp` | 2 | 1 |
| `tools/server/server-context.cpp` | 55 | 14 |
| `tools/server/server-context.h` | 8 | 0 |
| `tools/server/server-models.cpp` | 79 | 7 |
| `tools/server/server-models.h` | 8 | 1 |
| `tools/server/server-slot-sched.cpp` | 30 | 4 |
| `tools/server/server-slot-sched.h` | 33 | 0 |
| `tools/server/server-tools.cpp` | 30 | 4 |
| `tools/server/server.cpp` | 12 | 0 |
| `tools/server/tests/unit/test_tools_builtin.py` | 24 | 5 |

Branding, documentation and package-lock changes are included. Line counts are
a maintenance signal, not a correctness or complexity score. Use the updater
check/drift commands for the current file inventory.
