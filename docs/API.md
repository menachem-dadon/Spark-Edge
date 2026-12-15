# API

## C API

`llama_model_params` and `llama_context_params` contain `llama_moe_paging_params`.

```c
bool llama_model_moe_paging_capabilities(const llama_model *, llama_moe_paging_capabilities *);
bool llama_context_moe_paging_get_stats(const llama_context *, llama_moe_paging_stats *);
int32_t llama_context_moe_paging_get_experts(const llama_context *, int32_t * layer, uint8_t * states, int32_t n_states);
void llama_context_moe_paging_reset_stats(llama_context *);
bool llama_context_moe_paging_set_expert_pinned(llama_context *, int32_t layer, int32_t expert, bool pinned);
```

Stats are monotonic until reset and include cache hits/misses, bytes and count of reads, cumulative read latency, evictions, mutex waits, and duplicate IDs within a routing request.

`llama_context_moe_paging_get_experts` tells where the experts of the paged layer that ran last are: 0 = only on the drive, 1 = in memory, 2 = just read from the drive. It returns the expert count of the layer, or 0 before the first decode and without paging.

Pin requests can be registered before an expert is resident. When that expert is loaded, its slot is excluded from LRU victim selection until unpinned. The function returns false for unsupported layers, invalid IDs, or contexts without explicit paging.

## Server management endpoints

- `GET /sparkmoe/v1/status`
- `GET /sparkmoe/v1/paging`
- `POST /sparkmoe/v1/paging/reset-stats`
- `GET /sparkmoe/v1/config`

These routes use the server's normal API-key middleware. In Router mode add `?model=<id>` to GET requests and a `model` field to POST bodies. The Router forwards the request to that model process. Health and model-list routes retain upstream public-route behavior. Paging values come from the selected llama context; when explicit paging is off, `enabled` is false and counters are zero. `experts` in `/sparkmoe/v1/paging` is `{layer, count, states}` with one digit for each expert as in the C API, or null.

The normal OpenAI-compatible `/v1/chat/completions` and `/v1/responses` endpoints are unchanged.

`/sparkmoe/v1/config` also reports the effective total and per-slot context size, training context, logical and physical batch sizes, KV cache types, parallel slots, context-shift state, and active MTP draft parameters.

## Local manager API

The hidden manager exposes a loopback-only API on `127.0.0.1:18080`. `manager_port` in `/api/config` changes the port at the next `/api/restart`; `endpoint.json` in the data folder has the port in use. `SPARKMOE_MANAGER_PORT` in the environment wins over the saved port.

- `GET /api/status`, `/api/config`, `/api/recommendation`, `/api/diagnostics`
- `POST /api/config` to persist the manager port, the Router port (0, the default, takes a free one), models directory, automatic loading, `models-max`, `background_model`, `prompt_disk_cache` and `prompt_disk_cache_gib`, then restart the Router
- `GET /api/prompt-disk-cache` for the folder, the number and the size (`used_mib`) of the saved prompts on disk; `POST /api/prompt-disk-cache/clear` removes them
- `GET`, `POST`, and `DELETE /api/model-profile?model=<id>` for persistent per-model process profiles
- `POST /api/browse-model-directory`, `/api/start`, `/api/stop`, `/api/restart`, `/api/shutdown`
- `GET /api/log-sessions`, `/api/logs`, and `/api/logs/download` for complete persistent session logs
- `GET /api/diagnostics/bundle` for a ZIP file with the settings, the hardware, the live numbers, the list of requests and the last three session logs. It has no text of conversations and no keys, and the user folder is written as `%USERPROFILE%`
- `GET /api/requests?limit=<n>` for the newest generation requests, and `POST /api/activity/reset` to start the engine counters and the charts from zero
- `GET /api/access`, `POST /api/access/keys`, `/api/access/keys/remove`, and `/api/access/network` for the access keys
- `GET /api/connections` and `POST /api/connections/{preview,configure,launch,remove,test}` for agents. See [INTEGRATIONS.md](INTEGRATIONS.md)

The directory browser uses the native Windows folder picker, opens at the saved models directory, and uses the foreground browser as its owner so it stays in front. `/api/stop` keeps the manager alive; `/api/shutdown` exits the complete application after its response is sent. Requests with a browser `Origin` header are accepted only from the manager or the current/previous configured loopback Web UI port.

## Access keys and other computers

Without access keys, every program on this computer can use the API of the manager without a key. After the first key is made, a request must show a key as `Authorization: Bearer <key>` or `x-api-key: <key>`; another one gets 401 with `SE-AUTH-INVALID-KEY`. `GET /health` and `/v1/health` stay open.

- `POST /api/access/keys` with `{name}` returns `{key, id}`. No other answer has the key: the manager keeps its SHA-256 and its last characters. `POST /api/access/keys/remove` with `{id}` cancels a key at once.
- Each agent connection has a local credential of its own, which works only on this computer. A program that cannot send a key can have it in its address: `/connect/<credential>/v1/...`.
- The manager removes the key before it sends a request on to the engine.
- `POST /api/access/network` with `{enabled}` opens or closes a second listener for other computers, on the same port. It always asks for an access key and serves only `GET /v1/models`, `GET /v1/health` and these `POST` routes: `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages` (each also with its token counting route), `/v1/embeddings`, `/v1/rerank`, `/v1/reranking`, `/v1/audio/transcriptions` and `/v1/audio/speech`. The traffic is plain HTTP.

Limits: the keys do not protect against a program that runs as the same Windows user. Such a program can imitate the pages of Spark Edge, which need no key, and can reach the internal port of the engine, which has none.

## Requests

The manager keeps metadata of the generation requests, and never their text: the time, who sent it, the model, the protocol, how long it waited, loaded, read and wrote, token counts, bytes read from the drive, tool calls and the error code. The last 30 days, up to 1000 requests, are in `requests.jsonl` in the data folder. The sender is known from the credential of an agent connection or the name of an access key, and otherwise from the `User-Agent` header.

## Background requests

A generation request (`/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`) is a background request when it has the header `X-Spark-Priority: background` or the model ID `spark-edge-background`. Any client can send one; the built-in chat sends its title requests this way, and the Claude Code and OpenCode connectors use the model ID as their small model when a background model is set.

- With a background model (`background_model` in `/api/config`), the request goes to it when its files exist, it did not fail to load and the request body is at most twice its context size in bytes. Otherwise it stays on the model it asks for.
- With `spark-edge-background` and no background model, or a request too large for it, the request goes to the model that answered last and is still loaded, then to the default model.
- The background model does not count in `models-max`. Before another model loads, the manager unloads the idle model used least recently. A model with an active request is never unloaded; while all of them are busy a generation request waits, and a manual load or an agent launch returns `SE-BUSY-LIMIT`.
- `spark-edge-background` is not listed in `/v1/models`, and only generation requests are routed by it.

## Prompt disk cache

With `prompt_disk_cache` on (the default), each model keeps saved prompts on the SSD, in `prompt-cache` under the manager data folder:

- A saved prompt that the RAM limit of the prompt cache removes, or one that is larger than that limit, goes to disk. The writes run at low I/O priority, so expert reads from the same drive go first.
- A model that stops (unload, a switch to another model, or sleep) first writes its idle conversation and its RAM entries to disk. The router waits up to 30 seconds (`stop-timeout`). Before the manager stops the router (`/api/restart`, `/api/stop`, exit), it unloads the loaded models and waits for them up to 35 seconds, so their conversations are on disk after the restart. A crash or a forced stop keeps only the entries already on disk.
- A request reads an entry back when it gives more of the prompt than the slot and the RAM entries: at least 64 tokens more, and one token more for each 2 MiB of the file. A model that cannot cut its state (a recurrent or SWA model) uses the checkpoint at or before the shared prefix.
- Each model, build and KV layout has its own folder, so an entry never loads into a model it was not made with. All models share `prompt_disk_cache_gib` (1 to 1024, default 16); the least recently used entries go first, and 8 GiB of the drive always stay free.
- Prompts with images or audio, prompts made with a LoRA adapter, and prompts of fewer than 64 tokens are not kept.
- The engine flags are `--prompt-cache-disk <folder>` and `--prompt-cache-disk-mib <N>`.

## Keep-alive and wait status

When a generation request has no answer after `keepalive_seconds`, the manager sends status 200 and then, at once and every 5 seconds (or every `keepalive_seconds` when it is lower), a space for JSON or an SSE comment for streams. The comment tells the state of the wait:

```text
: spark-edge status=loading model=<id> progress=42
```

- `waiting`: the request waits for new settings to apply or for room for its model.
- `starting`: the router has not started to load the model.
- `loading`: the model loads; `progress` (0-100) is present when the model process reports it.
- `queued`: the model is loaded and the request waits for a free slot.

Clients ignore SSE comments, so they do not enter the conversation. While a model loads, the router includes the `progress` object that the model process reports (`stages`, `current`, `value`) in the model status of `GET /models`.

## OpenAI-compatible thinking control

The Router requires a `model` field and forwards generation fields unchanged. The saved profile controls process allocation; it does not lock request behavior. For supported thinking templates, a caller can disable thinking for one request with `reasoning_effort: "none"` and `chat_template_kwargs: {"enable_thinking": false}`. This does not reload the model.
