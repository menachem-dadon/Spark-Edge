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
- `POST /sparkmoe/v1/cpu-share`

These routes use the server's normal API-key middleware. In Router mode add `?model=<id>` to GET requests and a `model` field to POST bodies. The Router forwards the request to that model process. Health and model-list routes retain upstream public-route behavior. Paging values come from the selected llama context; when explicit paging is off, `enabled` is false and counters are zero. `experts` in `/sparkmoe/v1/paging` is `{layer, count, states}` with one digit for each expert as in the C API, or null.

`/sparkmoe/v1/cpu-share` divides the processor between models that write at the same time. `models` in the body (1 to 8) is how many of them write now: the model goes on with its threads divided by that number, and 1 gives it all of them again. The answer is `{"threads": <n>}`. The manager calls it for a comparison.

The normal OpenAI-compatible `/v1/chat/completions` and `/v1/responses` endpoints are unchanged.

`/sparkmoe/v1/config` also reports the effective total and per-slot context size, training context, logical and physical batch sizes, KV cache types, parallel slots, context-shift state, and active MTP draft parameters.

## Local manager API

The manager serves the interface (`tools/spark-ui`) at `/`, so a GET for a path that is not one of its files goes on to the routes below and to the Router. `/next/<path>` and `/legacy/<path>`, the addresses of a preview and of the old llama.cpp UI, answer 308 to `/<path>`. `/sw.js` and `/legacy/sw.js` are a service worker that removes the copies the old UI kept, and then itself.

The hidden manager exposes a loopback-only API on `127.0.0.1:7272` (18080 in earlier builds: a saved 18080 moves to 7272 once, and a port that the user chose stays). `manager_port` in `/api/config` changes the port at the next `/api/restart`; `endpoint.json` in the data folder has the port in use. `SPARKMOE_MANAGER_PORT` in the environment wins over the saved port.

- `GET /api/status`, `/api/config`, `/api/recommendation`, `/api/diagnostics`
- `POST /api/config` to persist the manager port, the Router port (0, the default, takes a free one), models directory, automatic loading, `models-max`, `background_model`, `prompt_disk_cache` and `prompt_disk_cache_gib`, then restart the Router
- `GET /api/prompt-disk-cache` for the folder, the number and the size (`used_mib`) of the saved prompts on disk; `POST /api/prompt-disk-cache/clear` removes them
- `GET`, `POST`, and `DELETE /api/model-profile?model=<id>` for persistent per-model process profiles
- `POST /api/browse-model-directory`, `/api/start`, `/api/stop`, `/api/restart`, `/api/shutdown`, `/api/drain`, `/api/models/recover`. See [Crashes and an orderly stop](#crashes-and-an-orderly-stop)
- `GET /api/log-sessions`, `/api/logs`, and `/api/logs/download` for complete persistent session logs, and `/api/logs/events` for the events. See [The log of events](#the-log-of-events)
- `GET /api/diagnostics/bundle` for a ZIP file with the settings, the hardware, the live numbers, the list of requests and the last three session logs. It has no text of conversations and no keys, and the user folder is written as `%USERPROFILE%`
- `GET /api/requests?limit=<n>` for the newest generation requests, and `POST /api/activity/reset` to start the engine counters and the charts from zero
- `GET /api/access`, `POST /api/access/keys`, `/api/access/keys/remove`, and `/api/access/network` for the access keys
- `GET /api/connections` and `POST /api/connections/{preview,configure,launch,remove,test}` for agents. See [INTEGRATIONS.md](INTEGRATIONS.md)
- `POST /api/legacy-ui/backup[?part=<n>]` with a JSON list in the export format of the old UI (`[{conv, messages}]`) writes it as `backups/legacy-ui-conversations-<date>[-<n>].json` in the data folder and returns `{path, folder, name, conversations, bytes}`. The UI calls it before it moves the conversations of the old UI (wave UI-9). Only JSON lists, at most 64 MiB a request; a larger database comes in numbered parts. `POST /api/reveal` can show that folder.
- `/api/sampling-profiles` for the sampling profiles of the chat. See [Sampling profiles](#sampling-profiles)
- `POST /api/library/parts` with `{}` searches Hugging Face for what models of the library miss (sight and hearing, and the sampling values of the maker) and returns `{searching}`. The search also runs by itself after the start and after a new model, and what it found stays in `model-parts.json`. With `{model}` it forgets what is known about that model and searches again; with the connection to Hugging Face off the answer is 400.
- `GET /api/application` and `POST /api/application` for the application settings, `GET /api/hardware` and `POST /api/hardware/measure`, `POST /api/updates/check`, `GET /api/about`, `POST /api/conversations/delete-all`, and `POST /api/settings/{export,import,import/apply,reset}`. See [Settings, hardware and backups](#settings-hardware-and-backups)

The directory browser uses the native Windows folder picker, opens at the saved models directory, and uses the foreground browser as its owner so it stays in front. With `{"purpose":"backup"}` it asks for the folder of the conversation backups instead. `/api/stop` keeps the manager alive; `/api/shutdown` exits the complete application after its response is sent. Requests with a browser `Origin` header are accepted only from the manager or the current/previous configured loopback Web UI port.

## Settings, hardware and backups

`POST /api/application` changes one or more fields and returns all of them. Send `revision` from the last answer: when another window changed the settings first, the answer is 409 and nothing changes. A value that is not valid gets 400 with the reason.

| Field | Values |
| --- | --- |
| `locale` | `he` or `en` |
| `background_mode`, `launch_at_login`, `power_saving_on_battery` | true or false |
| `default_model` | a model ID of the library, or empty |
| `keepalive_seconds` | 0 to 600 |
| `process_priority` | `normal` or `high`: the Windows priority of the engine process, from the next start of the model server |
| `memory_reserve_mib` | 0 (automatic) or 512 MiB up to the memory of the computer less 2 GiB: memory that the automatic settings of a model keep free for Windows |
| `backup_enabled`, `backup_directory` | a daily backup of all conversations to a folder that exists. The folder is necessary before the backup is on |
| `log_retention_days` | 3, 7 or 30 |
| `log_content` | true writes the text of messages in the session log too. The default is false |
| `update_check` | true checks once a day for a new version of Spark Edge |

The answer also has `memory_reserve_auto_mib` (the automatic value for this computer), `backup_status` (`last_ms`, `file`, `error`, `running`) and `update_status` (`checked_ms`, `current`, `latest`, `available`, `url`, `error`). Each day, a background job deletes session logs older than `log_retention_days`, writes the backup when it is on (`spark-edge-backup-<time>.jsonl`, the newest seven stay), and checks for a new version when `update_check` is on. `SPARKMOE_NO_UPDATE_CHECK` in the environment stops the automatic check, for tests.

- `GET /api/hardware`: the processor (name, cores, threads, performance and efficiency cores, instruction sets), memory, graphics cards with their memory, the Windows version, the drive of the models folder (`root`, `kind`, `bus`, `model`, size, free space and `folder`) and its last measured read speed (`speed`: `bytes_per_second`, `measured_ms`, `source`, `bytes`, `elapsed_ms`, or null), and the backend of the engine in use.
- `POST /api/hardware/measure` reads the drive of the models folder for two seconds, past the file cache of Windows, and returns the same object as `GET /api/hardware`. It reads a model file of that drive, or writes a test file of 256 MiB and deletes it after (`source` is `model` or `test-file`). A second request while one runs gets 409. A drive with less than 4 GiB free after the test file gets 400.
- `POST /api/updates/check` asks GitHub for the releases of Spark Edge and returns `update_status`. It sends nothing about the computer or the user. When GitHub does not answer, the answer is 502 with `error`.
- `GET /api/about`: `version`, `engine_commit` (the llama.cpp commit of the built-in engine), `variant` and the folder of the licenses.
- `PUT /api/conversations/<id>` moves `updated_at` only when `messages` changed. Another shown version (`current`), or the settings of the conversation, are saved without moving it up the list.
- `POST /api/conversations/delete-all` with `{"confirm":"delete-all"}` deletes all conversations, the bin and their files.
- `POST /api/settings/export` with `{include_secrets}` writes `spark-edge-settings-<date>.json` to the Downloads folder and returns `{path, name, folder}`. The file has the settings that move to another computer: application, model server, the default and per-model profiles, UI preferences, downloads and MCP servers. Folders, ports, engines and other facts of this computer are not in it. Keys and passwords (the Hugging Face token, access keys, MCP secrets) are in it only with `include_secrets`; the manager writes the file itself, so they never pass through the window.
- `POST /api/settings/import` with `{path}`, or `{}` to open the Windows file picker, reads a settings file and changes nothing. It returns `changes` (`group`, `key`, `from`, `to`; values of keys and passwords are never returned), `skipped` (with the reason), `secrets`, `restart`, the file `name`, `created` and a `token`. A cancelled picker returns `{"cancelled":true}`.
- `POST /api/settings/import/apply` with `{token}` applies that file. The token is good for 10 minutes and once; after that the answer is 409. Settings of models that are not in the library and MCP servers whose name is already in the list are skipped.
- `POST /api/settings/reset` with `{"confirm":"reset"}` puts back the settings of a new installation. Conversations, model files and folders, ports, MCP servers, agents, access keys, the Hugging Face account, the language and the engine stay. It returns `restart` when the model server settings changed.

Engines: `GET /api/engines` also has `choice`: `auto` (the newest installed engine that fits this computer, also after the next download) or `manual`, and `automatic`, the engine that `auto` runs now. `POST /api/engines/apply` with `{"id":"auto"}` turns the automatic choice on. Its 409 answers have `code`: `requests-active` while requests run, or `engine-rolled-back` with `active` when the new engine did not start and the previous one runs again.

## Crashes and an orderly stop

The manager checks the Router every half second and starts it again after an exit that nobody asked for, with the models that were loaded. It waits 1, 2, 4 and up to 60 seconds between tries. After three crashes in ten minutes it stops trying (`safe_mode`) until `POST /api/start`. Each model has a count of its own, so one broken model does not stop the others. A Router that answers no health check three times in a row, while no request runs and no model works, counts as crashed too.

- `GET /api/status` has `phase`: `ready`, `starting`, `stopped`, `exited`, `backoff` (waits before the next try, until `retry_at_ms`), `safe_mode` or `draining`, and `crash_count`, `last_crash_at`, `last_exit_code`, `crashed_models` and `draining` (`{action, deadline_ms}`).
- A request that arrives during `backoff` waits, with keepalive. In `safe_mode` it gets 503 `SE-ENGINE-SAFE-MODE`, and for a model in safe mode `SE-LOAD-SAFE-MODE`.
- `POST /api/stop`, `/api/restart` and `/api/shutdown` with `{"wait_seconds": N}` wait for the running answers and refuse new requests with 503 `SE-ENGINE-DRAINING` and `Retry-After`. With `{"now": true}` they end the answers. `/api/stop` and `/api/restart` with neither answer 409 `active-requests` while requests run. Other 409 codes: `already-stopping`, `cancelled` and `port-in-use`.
- `POST /api/drain` with `{"now": true}` ends the wait at once, and with `{"cancel": true}` takes the stop back.
- A model row of `GET /models` has `sparkmoe.crashes` (`{count, safe_mode, at_ms, exit_code, known_good}`) after a crash. `POST /api/models/recover` with `{"model": "<id>", "how": "careful"}` loads it without expert streaming, MTP and the graphics card and with a context of 4096, and `"how": "known-good"` goes back to the last settings that worked: 60 seconds loaded and one good answer.

## The log of events

The manager writes its events as JSON lines to `spark-edge-<date>.jsonl` in the log folder, at most 20 MB a file. `log_total_mib` and `log_level` (`error`, `warn`, `info`, `debug`, `trace`) in `/api/application` change the size of all the files and what is written, without a restart. The events have no text of conversations and no keys. They can have paths of this computer, for example the file of a backup.

- `GET /api/logs/events?level=<l>&component=<c>&model=<id>&rid=<id>&text=<t>&limit=<n>` returns `{revision, events, complete}`. An event has `ts`, `lvl`, `cmp` (the part), `evt` (the name), `msg`, and `rid` and `model` when they are known.
- Every generation request has an id: `X-Request-Id` of the client when it is valid, else a new one. The manager sends it to the engine, returns it in the answer, also with an error, and keeps it in the list of requests and in the events.
- `log_content_until_ms` is the time at which the engine stops writing the text of requests to its own log. The switch in **Settings > Privacy and data** sets it to 24 hours.

## Access keys and other computers

Without access keys, every program on this computer can use the API of the manager without a key. After the first key is made, a request must show a key as `Authorization: Bearer <key>` or `x-api-key: <key>`; another one gets 401 with `SE-AUTH-INVALID-KEY`. `GET /health` and `/v1/health` stay open.

- `POST /api/access/keys` with `{name}` returns `{key, id}`. No other answer has the key: the manager keeps its SHA-256 and its last characters. `POST /api/access/keys/remove` with `{id}` cancels a key at once.
- Each agent connection has a local credential of its own, which works only on this computer. A program that cannot send a key can have it in its address: `/connect/<credential>/v1/...`.
- The manager removes the key before it sends a request on to the engine.
- `POST /api/access/network` with `{enabled}` opens or closes a second listener for other computers, on the same port. It always asks for an access key and serves only `GET /v1/models`, `GET /v1/health` and these `POST` routes: `/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages` (each also with its token counting route), `/v1/embeddings`, `/v1/rerank`, `/v1/reranking`, `/v1/audio/transcriptions` and `/v1/audio/speech`. The traffic is plain HTTP.

Limits: the keys do not protect against a program that runs as the same Windows user. Such a program can imitate the pages of Spark Edge, which need no key, and can reach the internal port of the engine, which has none.

## Requests

The manager keeps metadata of the generation requests, and never their text: the time, who sent it, the model, the protocol, how long it waited, loaded, read and wrote, token counts, bytes read from the drive, tool calls and the error code. The last 30 days, up to 1000 requests, are in `requests.jsonl` in the data folder. The sender is known from the credential of an agent connection or the name of an access key, and otherwise from the `User-Agent` header.

## Model names, speed and speculative decoding

- Each entry of `GET /api/library` has `auto_name`, a clean name made from the GGUF metadata (`general.basename`, `size_label`, `finetune`, `version`), then from the file name, then from the Hugging Face repository (the folder names, or `.spark-edge-source.json` that a download writes next to the file). `display_name` is the shown name and `name_custom` is true when the user gave it; a given name stays when the library is scanned again. The `metadata` has `quant` (from the file name or `general.file_type`), `organization`, `repo_owner`, `vocab_type` and `vocab_size` when known.
- `speed` (when there is one) is `{tokens_per_second, samples, updated_ms}`: an average of the writing speed of the model (EWMA, a weight of 0.2 after the first requests), from finished answers of 32 output tokens or more. It is kept with the library in the settings, so it stays when the request list is cleaned.
- `last_used` and `last_loaded` are times in Unix milliseconds: when a request last used the model, and when it was last loaded because someone asked for it. They stay after a restart (`model-times.json` in the data folder). A load of the background model, of the second model of a comparison, or after a restart does not count. `added_ms` is when the model came to this computer, from the times of its files. 0 = not known.
- `need` is what a model takes in memory: `resident_bytes` (what always stays in memory), `expert_bytes` (the experts of a mixture of experts), `context_bytes` (a conversation of 8000 tokens), `work_bytes`, `cache_bytes` (the smallest cache for experts that come from the drive), `table_bytes`, `measured` (true when the engine measured the conversation on this computer) and `drive_bytes_per_second` when the drive was measured. It does not depend on the memory that is free now. A model that streamed its experts here has `memory` too: `{bytes, cache_bytes}`, what it really held.
- The expert cache of a model: `cache_mode` in `/api/model-profile` is `"auto"` (planned at each load) or `"fixed"` (exactly `cache` MiB; saved prompts do not borrow from it). Empty, as in profiles from before this setting, means fixed with `memory_mode: "manual"` and planned otherwise. `recommendation` has the sizes to choose from, which do not depend on the free memory (`cache_min_mib`, `cache_max_mib`), the size planned now (`cache_recommended_mib`) and the memory that is free for experts now (`cache_room_mib`).
- `POST /api/model-cache` with `{"model": "<id>", "cache_mib": 5120}` changes the cache of a running model before its next token and answers with its profile. It answers 400 when the model did not load with a fixed hybrid cache. It does not save the size. A size that is saved with `/api/model-profile` reaches such a running model by itself, without this call.
- `GET /api/model-profile` has `speculation`: `engine_types` (the speculative types that the engine next to the model knows; empty when unknown), `mtp_builtin` (the model has MTP layers), and `drafts`, the files that suit the model, each with `path`, `name`, `file`, `size_bytes` and `kind` (`draft-mtp`, `draft-simple`, `draft-eagle3`, `draft-dflash`, `draft-dflash2`, `draft-dspark` or `draft-lilicorr`). A `draft-simple` file is a library model of at most half the size whose vocabulary passes the same check as the engine.
- `/api/model-profile` says what a running model still waits for. `pending` is true when the engine got other settings at its load than the saved ones, `pending_changes` has the values that take this back, and `reload_keys` the settings that a running model takes only when it loads again. The others work at once (`reasoning`, `chat_reasoning`, `knowledge_cutoff`, `chat_context`, `cache_reuse`, and the size of a fixed expert cache), or nothing uses them now, such as the numbers of a speculative method that is off.
- `thinking` in the same answer is what the chat template of the model can do, with the fields of `chat_template_caps` in `/props`. It is read from the model file (or from `chat_template_file`), so it is there before the model loads. null when it cannot be read.
- `speculative_types` holds one method. A profile from an older version with several of them gives the main one: the method that works from a draft, or else the first.
- `POST /api/model-profile` answers 400 when the draft file (`mtp_model`) does not suit the chosen type: MTP needs a file of the same architecture and width with MTP layers (for Gemma 4 a `gemma4-assistant` file whose output has the width of the model), EAGLE-3 an EAGLE-3 file, a draft model the same vocabulary and layers of its own (an MTP file is refused), and the DFlash types a file of their variant (`draft-dflash` runs any of them). With MTP on, a model without MTP layers uses the `mtp-*.gguf` file that the folder scan paired with it.
- A download from Hugging Face writes the maker of the model to `.spark-edge-source.json` (the owner of `base_model` on the model card, else the owner of the repository) and saves the avatar of the maker next to the model (`.spark-edge-maker.png`, `.jpg` or `.webp`, up to 512 KB, only from `cdn-avatars.huggingface.co`). A library entry then has `metadata.maker` and `maker_image: true`, and `GET /api/model-maker-image?model=<id>` returns the image (404 when there is none).
- `GET /api/downloads/catalog` has `mtp_files` (files with `mtp` or `nextn` as a word of the name), a `quant` for each projector, `supports_reasoning` and `supports_audio`. A download with an MTP file in `extra_urls` saves it as `mtp-<name>.gguf`, so the folder scan pairs it with the model.
- `GET /api/downloads/catalog` has `base_model`: the model that the files are a quantized version of (`owner/name`), from the tags of Hugging Face, or an empty text. A download keeps it with the repository in `.spark-edge-source.json`, and the library gives both in `metadata.source_repo` and `metadata.source_base`, when they are known.
- The preference `savedModels` (`/api/ui-preferences`) holds the models of Discover that were saved for later: a list of at most 100, each with the `repo`, the time of the mark (`at`, Unix milliseconds), the chosen files and what the card shows. Discover removes a model from it after its download ended.

## Background requests

A generation request (`/v1/chat/completions`, `/v1/completions`, `/v1/responses`, `/v1/messages`) is a background request when it has the header `X-Spark-Priority: background` or the model ID `spark-edge-background`. Any client can send one; the built-in chat sends its title requests this way, and the Claude Code and OpenCode connectors use the model ID as their small model when a background model is set.

- With a background model (`background_model` in `/api/config`), the request goes to it when its files exist, it did not fail to load and the request body is at most twice its context size in bytes. Otherwise it stays on the model it asks for.
- With `spark-edge-background` and no background model, or a request too large for it, the request goes to the model that answered last and is still loaded, then to the default model.
- The background model does not count in `models-max`. The Router itself starts with one place more, and the manager keeps the limit of the user. Before another model loads, the manager unloads the idle model used least recently. A model with an active request is never unloaded; while all of them are busy a generation request waits, and a manual load or an agent launch returns `SE-BUSY-LIMIT`.
- `spark-edge-background` is not listed in `/v1/models`, and only generation requests are routed by it.
- A background request with `X-Spark-Work: prepare` stays on the model it asks for. The built-in chat sends it after an answer, so the model reads its own answer into the cache. In `/api/requests` its `source.kind` is `prepare`, and it does not count in the requests of the day.

## Two models side by side

The comparison of the chat asks two models the same question. They answer in turns, and these routes let both stay in memory above `models-max`. They answer only on this computer.

- `GET /api/compare?first=<id>&second=<id>` says whether `second` has room next to `first`: `fit` is `fits` (the memory that Windows keeps stays free too), `tight` (it loads, but the computer may slow down) or `none`, with `size_mib`, `free_mib` (what stays free), `missing_mib`, `estimate` (the size was not measured yet), `loaded` and `pair` (both run for a comparison now).
- `POST /api/compare` with `{"first": "<id>", "second": "<id>"}` loads the second model next to the first one, which goes on with its answer. The second model gets a smaller plan: a context up to 16384 tokens and no saved prompts in memory. Without room the answer is 409 `SE-LOAD-NO-ROOM` with `missing_mib`, and the first model is not affected.
- `DELETE /api/compare` ends it: the model that was loaded for the comparison leaves, and `unloaded` in the answer has its ID. This also happens after 5 minutes without a request, and when another model loads.

While both write, each one gets half of the processor. A model that was loaded for a comparison does not load again after a restart.

## Speech to text

Speech becomes text on this computer, in a small program of its own (`spark-edge-voice.exe`, with sherpa-onnx). Nothing of a recording is kept. These routes answer only on this computer. A refused request has an `error` in English and a `code`.

- `GET /api/voice` has `available` (this build has the program), `loaded` (the ID of the model in memory, or empty) and `models`: `id`, `name`, `languages` (empty: many), `size_bytes`, `installed`, `downloading`, `downloaded_bytes`, `error` (the code of the last failed download), `credit`, `license` and `page`. The same object comes in the live event `voice`.
- `POST /api/voice/prepare` with `{"model": "<id>"}` loads a speech model, so the first recording does not wait for it. Without enough free memory the answer is 409 `voice-memory`.
- `POST /api/voice/transcribe?model=<id>&language=<two letters>` gets a WAV file as its body (one channel of 16 bits at 16000 Hz, up to 10 minutes) and returns `text`, `language`, `model` and `ms`. Without `language` a Whisper model finds it by itself.
- `POST /api/voice/models/download`, `cancel` and `remove`, each with `{"model": "<id>"}`. Every file has a fixed revision and SHA-256, and a download goes on from where it stopped. With downloads from Hugging Face off the answer is 403 `voice-offline`.

The model leaves the memory after 5 minutes without a recording. A failure in the program does not hurt the manager: the next recording starts it again.

A model that is here without an mmproj, alone in its folder, can have `part` in `/api/library`: `{"size_bytes": 557368096, "vision": true, "audio": true}`. It is a file on Hugging Face that lets the model see, hear or both. `POST /api/downloads/part` with `{"model": "<id>"}` downloads it into the folder of the model and checks its SHA-256. The job in `/api/downloads` has the path of the model in `part_of`, and `adds` with `vision` and `audio`. A model with an mmproj has `projector`: `{"vision": true, "audio": true}`, as its file says.

`POST /api/library/parts` starts the search for these files in the background and returns `{"searching": 3}`, the number of models that it looks for. The answers come in the library one by one. The search sends the name of a model to Hugging Face, with the account token when one is saved. A file is offered only when its repository has the same model (name, architecture and number of weights), the repository is open to all, the engine knows the type of the projector, and the width in the header of the file is the width of the model. A file that was found is asked about again after 30 days, and a model without one after 7 days or after an update of Spark Edge. With Hugging Face off nothing is sent and the answer is 0.

## Deleting a model from the drive

- `GET /api/library/delete?model=<id>` says what a deletion removes, and removes nothing: `{files: [{path, size_bytes}], size_bytes, kept}`. The files are all the parts of the model, and its vision file and MTP file when no other model uses them. `kept` has the ones that another model uses.
- `POST /api/library/delete` with `{"model": "<id>"}` deletes these files for good, not to the recycle bin. A loaded model leaves the memory first. The answer is the library, with `deleted_bytes`. While a request uses the model the error is 409 `SE-BUSY-DELETE` (`model`), and when another program holds one of the files it is 409 `SE-BUSY-FILE` (`file`). Then every file stays.
- The name, the star, the speed and the settings of a deleted model stay without a time limit, by the name and the size of its file. When the file comes back it gets them again. The same goes for a file that was deleted outside Spark Edge.
- `POST /api/downloads` with a file that is here already starts nothing. The answer has its path in `here`, and a model that was taken off the library is in it again.

## Loading and unloading models

A generation request loads the model that it names when the model does not run, unless `models_autoload` is off.

- With the header `X-Spark-Autoload: never`, a request goes only to a model that runs or loads now. Otherwise the answer is 409 `SE-REQ-MODEL-NOT-LOADED` (`model`), and nothing loads. The built-in chat sends it with every answer, title and reading ahead, so a model loads there only when the user chose it, or as the default model of the settings. A background request that goes to the background model still loads it.
- `POST /models/load` with `{"model"}` loads a model. When the only slot belongs to a model that answers, the error is `SE-BUSY-SWAP` (`busy_model`, `kind`, `name`, `requests`), and `"replace": true` stops those answers and loads.
- `POST /models/unload` with `{"model"}` answers when the model is out of memory. While a request uses the model the error is `SE-BUSY-ACTIVE-REQUESTS`.
  - `"wait": true` gives requests that end now, such as an answer that its window just stopped, up to 5 seconds. When something else still uses the model the error is `SE-BUSY-UNLOAD` with `busy_model`, `kind` (`chat`, `agent` or `api`), `name` and `requests`: at once for an agent or a program, after the 5 seconds for another window. Background work does not hold the unload longer than that.
  - `"stop": true` ends every request of the model and unloads it.

- A model that compares texts (`purpose` in `GET /api/library` is `embedding` or `rerank`) does not load for a chat: `/models/load`, `/api/compare` and a generation request that names it answer 400 `SE-REQ-MODEL-NOT-CHAT`. It loads by itself for `/v1/embeddings` or `/v1/rerank`, with a batch of at least 2048 tokens so that a whole text fits.

## Sampling profiles

A sampling profile holds the values that decide how the next word is chosen. A window sends them with each request of the chat, and requests of other programs do not get them. A model in `GET /api/library` has `sampling`: the values that its maker recommends as `{source, repo, values}`, or null. `source` is `file` (`general.sampling.*` in the GGUF file), `list` (a model card that Spark Edge knows) or `hub` (`generation_config.json` of the original model on Hugging Face).

The names of the values are the ones of a chat request: `temperature`, `top_k`, `top_p`, `min_p`, `repeat_penalty`, `repeat_last_n`, `presence_penalty`, `frequency_penalty`, the DRY and XTC values, `typ_p`, `dynatemp_range`, `dynatemp_exponent`, `samplers` and `seed`. A value that is not valid gets 400.

- `GET /api/sampling-profiles` returns `{profiles, models, revision}`: the profiles of the user, and by model ID what the user saved for a model.
- `POST /api/sampling-profiles` with `{name, values}` makes a profile. With the `id` of a deleted one it comes back. A name that another profile has gets 422.
- `PUT /api/sampling-profiles/<id>` with `{name, values, revision}`, and `DELETE /api/sampling-profiles/<id>`. When another window saved first, the answer is 409 and nothing changes.
- `PUT /api/sampling-profiles/model` with `{model, profile, revision}` saves the profile of one model and returns `{profile}`. `profile` is `{own, name, values}`: with `own` false the values stand over the ones of the maker, and with `own` true the profile stands alone and has a name. Null brings the values of the maker back. A backup names the model by its file, with `key` in place of `model`. `revision` is 0 when nothing is saved for the model.

The profiles are in `sampling-profiles.json` in the data folder and in the daily backup, as lines of the types `sampling-profile` and `model-sampling`. The topic `sampling` of `/api/events` has the revision.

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

A depth that is saved for the model (`reasoning` in its profile) goes with each request of a program that says nothing about thinking, in the fields of its protocol: `reasoning_effort` for a template with levels of its own, and otherwise `enable_thinking` with the token budget of the level (`chat_reasoning.tokens` of the model, or the general budgets of the chat). A request that chooses by itself is not changed, and without a saved depth nothing is added. In the same way `n_cache_reuse` has the saved length when the model loaded with another one.
