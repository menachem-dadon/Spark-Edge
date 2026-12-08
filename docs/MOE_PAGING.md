# MoE expert paging

## Configuration

`--moe-paging explicit` enables the subsystem. Set `--moe-paging-cache-mib N`, `--moe-slots N`, or both. If both are present, both limits apply. The cache rejects a byte budget too small to hold at least the model's active-expert count per paged layer.

Additional options:

- `--moe-io-threads N`: file-read worker count.
- `--moe-io-mode buffered`: the implemented I/O path.
- `--moe-cache-policy lru|hybrid`: `lru` gives each paged layer a fixed share of the budget. `hybrid` shares one budget between the layers. While tokens are generated, each layer keeps about an equal share and replaces its own oldest expert. A large microbatch lets the active layer take memory from the other layers, first from the layers above their share, and the active layer always keeps the experts of one token. The Spark Edge manager uses `hybrid` by default.

Direct I/O is rejected because correct cross-platform alignment and tail handling are not implemented.

Explicit mode discovers standard routed expert weights by tensor role and layout instead of a model-name allowlist. Qwen3.5/Qwen3.6 MoE and Gemma 4 26B-A4B use this layout. Unknown or incompatible layouts fail during model loading. See [supported models](SUPPORTED_MODELS.md).

MTP draft contexts can use explicit paging. The target and draft contexts own separate bounded cache managers so their slot lifetimes cannot overwrite each other.

## Memory accounting

Each indexed layer allocates compact three-dimensional tensor pools whose third dimension is the slot count. The byte budget is divided across indexed layer positions and converted using the exact tensor strides reported by GGML. Metadata, fixed weights, compute buffers, KV cache, and OS/runtime overhead are separate from this budget.

## Large microbatches

If the configured physical microbatch could request more active experts than the available slots, Spark Edge reduces the effective microbatch before graph allocation. A single routing operation that still exceeds capacity fails with the requested and available counts.

A layer whose slots can hold all of its experts does not limit the microbatch, because the tokens of one microbatch share the experts of that layer. The hybrid policy gives the active layer the shared budget, so a budget of one full layer lets the microbatch keep its configured size.

## Split GGUF

Descriptors retain the upstream shard index and a duplicated read handle for each opened GGUF. Bounds are checked against each shard before inference begins.
