# API

## C API

`llama_model_params` and `llama_context_params` contain `llama_moe_paging_params`.

```c
bool llama_model_moe_paging_capabilities(const llama_model *, llama_moe_paging_capabilities *);
bool llama_context_moe_paging_get_stats(const llama_context *, llama_moe_paging_stats *);
void llama_context_moe_paging_reset_stats(llama_context *);
bool llama_context_moe_paging_set_expert_pinned(llama_context *, int32_t layer, int32_t expert, bool pinned);
```

Stats are monotonic until reset and include cache hits/misses, bytes and count of reads, cumulative read latency, evictions, mutex waits, and duplicate IDs within a routing request.

Pin requests can be registered before an expert is resident. When that expert is loaded, its slot is excluded from LRU victim selection until unpinned. The function returns false for unsupported layers, invalid IDs, or contexts without explicit paging.

## Server management endpoints

- `GET /sparkmoe/v1/status`
- `GET /sparkmoe/v1/paging`
- `POST /sparkmoe/v1/paging/reset-stats`
- `GET /sparkmoe/v1/config`

These routes use the server's normal API-key middleware. In Router mode add `?model=<id>` to GET requests and a `model` field to POST bodies. The Router forwards the request to that model process. Health and model-list routes retain upstream public-route behavior. Paging values come from the selected llama context; when explicit paging is off, `enabled` is false and counters are zero.

The normal OpenAI-compatible `/v1/chat/completions` and `/v1/responses` endpoints are unchanged.

`/sparkmoe/v1/config` also reports the effective total and per-slot context size, training context, logical and physical batch sizes, KV cache types, parallel slots, context-shift state, and active MTP draft parameters.

## Local manager API

The hidden manager exposes a loopback-only API on `127.0.0.1:18080`:

- `GET /api/status`, `/api/config`, `/api/recommendation`, `/api/diagnostics`
- `POST /api/config` to persist Router port, models directory, automatic loading, `models-max` and `background_model`, then restart the Router
- `GET`, `POST`, and `DELETE /api/model-profile?model=<id>` for persistent per-model process profiles
- `POST /api/browse-model-directory`, `/api/start`, `/api/stop`, `/api/restart`, `/api/shutdown`
- `GET /api/log-sessions`, `/api/logs`, and `/api/logs/download` for complete persistent session logs

The directory browser uses the native Windows folder picker, opens at the saved models directory, and uses the foreground browser as its owner so it stays in front. `/api/stop` keeps the manager alive; `/api/shutdown` exits the complete application after its response is sent. Requests with a browser `Origin` header are accepted only from the manager or the current/previous configured loopback Web UI port.

## Background requests

A generation request (`/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`) is a background request when it has the header `X-Spark-Priority: background` or the model ID `spark-edge-background`. Any client can send one; the built-in chat sends its title requests this way, and the Claude Code and OpenCode connectors use the model ID as their small model when a background model is set.

- With a background model (`background_model` in `/api/config`), the request goes to it when its files exist, it did not fail to load and the request body is at most twice its context size in bytes. Otherwise it stays on the model it asks for.
- With `spark-edge-background` and no background model, or a request too large for it, the request goes to the model that answered last and is still loaded, then to the default model.
- The background model does not count in `models-max`. Before another model loads, the manager unloads the idle model used least recently. A model with an active request is never unloaded; while all of them are busy a generation request waits, and a manual load or an agent launch returns `SE-BUSY-LIMIT`.
- `spark-edge-background` is not listed in `/v1/models`, and only generation requests are routed by it.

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
