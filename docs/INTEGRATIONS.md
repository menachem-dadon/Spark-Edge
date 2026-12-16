<!-- SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 -->
<!-- Required Notice: Copyright (c) 2026 SparkMoE contributors. -->

# Agent connections

Spark Edge exposes a stable local API at `http://127.0.0.1:7272/v1` by default. The port is a saved setting (`manager_port`). When the port changes, Spark Edge writes the new address into the settings it wrote for SmartiAI, OpenClaw and Continue; a program that is open at that moment keeps the old address, and its connection shows as one to save again. A connection selects the model's stable API ID and, for agents that work on a project, a project directory. Launch starts loading the model and opens the external agent at once; its first request waits for the load. The manager must be running while the agent uses the API.

## Supported connections

| Application | Configuration | Launch | Model selection |
| --- | --- | --- | --- |
| Claude Code | Process-local Anthropic endpoint and explicit custom model ID | Experimental | Original local model ID with its custom picker label. Up to two favourites with a context at least as long fill the other picker entries. Titles and summaries go to the background model when there is one |
| Codex CLI | Process-local `--config` provider overrides, Responses API | Yes | Selected stable model ID with `--model`; known context window passed explicitly |
| SmartiAI | Three values in `smarti_settings.json` | No, the user opens it | Selected model |
| Continue | Separate YAML export using an OpenAI-compatible provider | Import manually | Selected model and optional favourites in the imported configuration |
| OpenCode 1 | `OPENCODE_CONFIG_CONTENT` runtime override, OpenAI-compatible provider | Yes | Selected model and optional favourites in OpenCode's provider catalogue; `small_model` uses the background model, or the selected one |
| OpenCode 2 | Separate JSON export using the v2 provider schema | Manual | Selected model and optional favourites in the exported provider catalogue |
| OpenClaw | A provider and the default model in `openclaw.json`, Responses API | Experimental | Selected model and optional favourites |
| Codex Desktop | Informational guidance | Manual | Depends on the installed desktop version; Spark Edge does not change its current model picker |

A program is found through `PATH`, and through the usual install folders of SmartiAI and of the Continue extension (VS Code, VS Code Insiders, Cursor). An npm launcher (`.cmd`) is not run through `cmd.exe`, because that changes special characters in arguments. Spark Edge reads which file it starts, and starts the native program or `node` with the script itself. A launcher of another form is detected but has no automatic launch. Other operating systems can use configuration exports, but the manager does not automatically open a terminal there.

OpenCode 2 is detected by the `opencode2` executable or a major-version-2 version string. Its isolated configuration loading has not been validated, so Spark Edge exports its configuration without enabling automatic launch.

Codex CLI 0.153.4 was inspected during development. The implementation preserves its normal agent instructions, account configuration, sandbox and approval settings. A Codex startup catalogue requires agent instructions as well as model metadata. Spark Edge therefore exports the selected models to `models.json` without overriding the Codex startup catalogue or replacing its instructions. This export is a model inventory, not a Codex catalogue import file.

Claude Code support is experimental because Anthropic does not support non-Claude models. Its connector uses the local model's real ID and the documented custom-model setting. It does not rename that model to a Claude model. Compatibility with tool calls, compaction and other model-specific behaviour must be tested separately. Creating this connection requires explicit experimental opt-in.

## Files and rollback

Preview is read-only. Configure writes a bundle under the Spark Edge data directory at `connections/<connection-id>/`: the provider configuration, the model inventory, `launch.cmd`, the launch arguments and a Spark Edge record. The bundle contains no credential. No application is installed, and nothing is written to the project directory.

Updating a connection stages all files before replacing the bundle. The old bundle moves to `connections/.backups/`. Removing a connection moves its bundle to the same archive directory.

SmartiAI and OpenClaw keep their model in one settings file of their own, so each has one connection, and configure changes that file:

- Only the needed values change. The record of the connection keeps the previous values, and removal restores them. A value that the user changed after the connection stays.
- The first connection copies the whole file to `<name>.before-spark-edge.json` next to it.
- The write is atomic. A file that cannot be parsed as JSON (for example `openclaw.json` with comments) is never changed.
- SmartiAI writes its settings when it closes, so the change is refused while it runs.
- After a change of the port the connection is marked `outdated`, and saving it again writes the new address.

## Credentials

Every connector has a credential of its own (`sk-spark-local-...`). It is made on first use, kept encrypted for the Windows user (`secrets.cpp`, DPAPI) and never returned by the management API or shown in a preview. With it the request list knows which agent sends a request. It works only on this computer.

- An automatic launch passes it in the environment of the new process: `SPARKMOE_API_KEY`, and `ANTHROPIC_AUTH_TOKEN` for Claude Code. Existing cloud credentials are never copied into the local provider configuration.
- OpenClaw gets it as the `apiKey` of its provider. SmartiAI sends no key to a local server, so its address has the credential in it: `http://127.0.0.1:7272/connect/<credential>/v1`.
- `launch.cmd` and the files of Continue hold a placeholder. When access keys exist, the user puts a key there.

Access keys (`/api/access/keys`) are for programs that the user connects by hand. A key is shown once; the manager keeps its SHA-256 and its last characters. While at least one key exists, every request to the API of the manager must show a key or a connector credential. The screens of Spark Edge do not need one. Without keys, programs on this computer connect without a key, as before.

Access from the local network (`/api/access/network`) is a second listener on the same port. It serves only the `/v1/*` routes of the API, always asks for an access key, and refuses connector credentials. It cannot be turned on without a key, and removing the last key turns it off. The traffic is not encrypted.

The engine processes listen on an internal port of `127.0.0.1` without a key. Access keys do not protect that port from other programs of the same computer.

## Manager interface

The module exports `sparkmoe::connections_dispatch(action, input, context)` from `tools/sparkmoe/connections.h`. The manager authenticates HTTP requests and supplies a `connection_context`: the data directory, the current model inventory, the local API address, the background model, `credential` (returns the credential of one connector, called only when an agent needs it) and `start_model` (starts loading a model without waiting).

| Action | Input | Result |
| --- | --- | --- |
| `list` | `{}` | `connectors`, saved `connections` (each with `outdated`), warnings and API base URL |
| `preview` | `connector`, `model_id`, optional `project_dir`, `launch_arguments`, `include_favorites`, `experimental` | Generated `files`, argument array, non-secret environment, `notes` (codes), `warnings` (their text), `settings_file` and launch capability |
| `configure` | Same as preview; optional existing connection `id` | Preview plus saved `connection`; updating also returns `backup_path` |
| `launch` | Saved connection `id` | Process ID after process creation; does not claim agent-turn success |
| `remove` | Saved connection `id` | Removal confirmation and `backup_path` |

A refusal that the user can fix has a `code` next to its `error` text, and the new UI explains it in the user's language: `arguments-invalid`, `folder-missing`, `launch-failed`, `model-missing`, `no-launch`, `program-running`, `settings-missing`, `settings-unreadable`.

`POST /api/connections/test` with `{connector, model_id}` is a route of the manager and not of the module. It sends one short real question with a small example tool through the API, with the protocol and the credential of the connector. The answer is `{ok, ms, tool_called}` or `{ok: false, error: {code, message}}`. Closing the request stops the model.

## Validation

`scripts/test-sparkmoe-connections.cpp` is a standalone harness, built as the target `test-sparkmoe-connections` and run by `ctest`. Without CMake, compile it together with `tools/sparkmoe/model-library.cpp` as C++17, with `vendor/`, `common/` and `tools/sparkmoe/` on the include path; link `llama-common`, and `shell32` on Windows. It covers dotted model IDs, JSON/YAML generation, unknown capabilities, project validation, Windows argument round trips, npm launchers, experimental opt-in, configuration updates, removal archives, path traversal rejection, the settings of SmartiAI and OpenClaw (change, second save, removal, a file that cannot be parsed) and the absence of secrets from generated files. It uses a temporary home folder, does not launch an agent and does not execute a model.

`tools/sparkmoe/tests/test_connections.py` checks the HTTP routes of a running manager, including the connection test with a small fixture model. `test_access.py` and `test_requests.py` cover the access keys, the network listener and the list of requests.

These tests provide configuration and integration evidence, not end-to-end agent compatibility evidence. A successful configuration does not establish that a model can complete an agent's tool loop.

## Official references

- [Codex advanced configuration](https://learn.chatgpt.com/docs/config-file/config-advanced)
- [Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
- [OpenCode providers](https://opencode.ai/docs/providers)
- [OpenCode configuration precedence and runtime overrides](https://opencode.ai/docs/config/)
- [OpenCode 2 provider schema](https://opencode.ai/v2/docs/providers)
- [OpenClaw](https://docs.openclaw.ai)
- [Continue configuration reference](https://docs.continue.dev/reference)
- [Continue OpenAI-compatible providers](https://docs.continue.dev/customize/model-providers/top-level/openai)
- [Claude Code custom model configuration](https://code.claude.com/docs/en/model-config)
