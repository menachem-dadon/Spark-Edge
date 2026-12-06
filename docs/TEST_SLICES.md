# Test slices of large models

A test slice is a small GGUF cut from a published GGUF: the same architecture, tensor names and quantization, but fewer layers and experts. `scripts/slice-gguf-remote.py` reads the header of each shard with HTTP range requests and downloads only the bytes it keeps. It does not convert or requantize anything.

A slice tests loading, expert paging, PLE streaming, checkpoints and MTP plumbing. Its text output is not meaningful, and a sliced MTP head does not match a sliced trunk, so MTP drafts are rejected. Slices do not replace full-model validation.

## Slices used for the December 2026 refresh

They are stored outside the repository, for example in `C:\models\Spark-Edge-Tiny`. Each GGUF has a `.slice.json` with its sources, layers and expert count.

| File | Source | Kept | Size |
| --- | --- | --- | --- |
| `Qwen4-35B-A3B-tiny-Q4_K_M.gguf` | `ggml-org/Qwen4-35B-A3B-GGUF` Q4_K_M, 3 shards | layers 0-3 (3 Gated DeltaNet, 1 QSA, PLE on layer 1), 16 of 256 experts, 16 n-gram heads of about 65,500 rows (72 MiB IQ4_NL) | 1.5 GB |
| `mtp-Qwen4-35B-A3B-tiny-Q4_0.gguf` | same repo, `mtp-Qwen4-35B-A3B-Q4_0.gguf` | MTP block renumbered as layer 4, 16 experts | 0.66 GB |
| `MiniCPM5-15B-A2.5B-tiny-Q4_K_M.gguf` | `openbmb/MiniCPM5-15B-A2.5B-GGUF` Q4_K_M | layers 0-3 (1 dense, 3 MoE), 32 of 160 experts | 0.66 GB |
| `Inkling-2-Mini-tiny-IQ4_NL.gguf` | `ggml-org/Inkling-2-Mini-GGUF` IQ4_NL | all 24 layers (the loop needs them), 16 of 128 experts | 3.8 GB |

```powershell
$q = 'https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/resolve/main'
python scripts/slice-gguf-remote.py --src "$q/Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf" --src "$q/Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf" --src "$q/Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf" --layers 0-3 --experts 16 --ple-rows 65536 --out C:\models\Spark-Edge-Tiny\Qwen4-35B-A3B-tiny-Q4_K_M.gguf
python scripts/slice-gguf-remote.py --src "$q/mtp-Qwen4-35B-A3B-Q4_0.gguf" --layers 0-3,40 --experts 16 --out C:\models\Spark-Edge-Tiny\mtp-Qwen4-35B-A3B-tiny-Q4_0.gguf
python scripts/slice-gguf-remote.py --src https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-GGUF/resolve/main/MiniCPM5-15B-A2.5B-Q4_K_M.gguf --layers 0-3 --experts 32 --out C:\models\Spark-Edge-Tiny\MiniCPM5-15B-A2.5B-tiny-Q4_K_M.gguf
python scripts/slice-gguf-remote.py --src https://huggingface.co/ggml-org/Inkling-2-Mini-GGUF/resolve/main/Inkling-2-Mini-IQ4_NL.gguf --layers 0-23 --experts 16 --out C:\models\Spark-Edge-Tiny\Inkling-2-Mini-tiny-IQ4_NL.gguf
```

The MTP slice keeps the trunk entries 0-3 of every per-layer array and renames block 40 to block 4, so it matches the 4-layer target. For a looped model the tool refuses to drop layers.

## Checks

Full-logit parity between resident experts and every paging mode (buffered, direct, hybrid, overlap, overlap with prefetch). The last argument is the expert cache in MiB; choose it below the total expert size so the cache evicts:

```powershell
build\bin\test-moe-regression.exe --model C:\models\Spark-Edge-Tiny\Qwen4-35B-A3B-tiny-Q4_K_M.gguf 80
build\bin\test-moe-regression.exe --model C:\models\Spark-Edge-Tiny\MiniCPM5-15B-A2.5B-tiny-Q4_K_M.gguf 120
build\bin\test-moe-regression.exe --model C:\models\Spark-Edge-Tiny\Inkling-2-Mini-tiny-IQ4_NL.gguf 1600
```

The per-layer cache divides the budget equally between the paged layers. Some Inkling layers store their experts in Q8_0, about twice the IQ4_NL size, and each layer needs room for its 8 active experts. That sets the Inkling minimum at about 1550 MiB, although the 24 layers hold only 1883 MiB of experts. The Inkling run checks the looped layers 6-17, which the graph visits three times per token under different layer ids.

HTTP generation with paging, and for Qwen4 the MTP sidecar with greedy output equality:

```powershell
python scripts/smoke-real-server.py --bin build\bin\llama-server.exe --model C:\models\Spark-Edge-Tiny\Qwen4-35B-A3B-tiny-Q4_K_M.gguf --draft-model C:\models\Spark-Edge-Tiny\mtp-Qwen4-35B-A3B-tiny-Q4_0.gguf --cache-mib 80 --mtp --output artifacts\validation\qwen4-tiny.json
```
