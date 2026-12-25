# User guide

Run `SparkMoE.exe` for the normal local workflow. On Windows it is a GUI subsystem process, so no command window remains open. Desktop builds open the chat in a Spark Edge window using Microsoft WebView2, with automatic browser fallback if the Runtime is unavailable. The manager serves the application at `http://127.0.0.1:7272/`, so the interface remains available when inference stops. The management API remains loopback-only.

The window, the notification-area icon and a browser all open the Spark Edge interface at `/`. Its sidebar leads to **Chats**, **Models**, **Agents**, **Tools**, **Server**, **Activity** and **Settings**; with no models it starts with the setup wizard. Saved addresses from the preview time under `/next/` go to the same page under `/`. The previous interface (the llama.cpp chat UI) was removed, and its address `/legacy/` leads to `/` too.

Add a model file or folder to the library. For a persistent discovery folder, the selected path remains a draft until **Save folder** is pressed; background status refreshes do not replace that draft. **Rescan saved folder** refreshes the model list without restarting the Router. The scan is recursive. A split GGUF appears once through its `00001` shard, and a vision `mmproj` or MTP/draft sidecar in the same directory is attached to its model instead of appearing as a separate model. The normal llama.cpp model picker can then load and unload those models. `models-max` controls simultaneous model processes: `1` is conservative for large models, higher values are useful for small models, and `0` is unlimited. When the limit is reached, the Router evicts the least recently used idle process.

Each model has a persistent Spark Edge profile. It controls startup-time values such as paging mode, expert cache, context, batches, KV cache types, MTP, threads, and the default reasoning mode. Saving preserves the profile without interrupting current requests. Apply saved changes explicitly to reload that model; startup settings also take effect on its next load.

Keep `auto` mode for the normal workflow. It attempts bounded expert streaming when the selected GGUF has a compatible routed MoE layout, and retries with standard mmap loading when the model is dense or incompatible. The hardware-derived defaults are starting values, not a promise that a particular model fits.

The selected model's settings contain context length, context shift, parallel slots, batches, prompt-cache RAM, checkpoints, and K/V precision. Advanced controls include speculative decoding, the model's default reasoning effort (`Default`, `Off`, `Low`, `Medium`, `High`, or `Max`), and optional MTP sidecar, draft, cache, thread, and sampling controls. Enable MTP only when the GGUF includes a compatible MTP head or when a matching sidecar GGUF is configured.

The **Logs** tab of **Activity** has two views. **Events** is a list that can be filtered by level, part, model and request, and each request in the **Requests** tab leads to its own events. **Full text** is the full output of the engine, with previous sessions and the privacy-filtered diagnostic export. The full combined Router and child-model output is stored under the user's local Spark Edge data directory and can be downloaded without truncation from the UI. Spark Edge does not write prompts or generations into its own management records.

**Stop** stops the Router and loaded models while the application remains available. **Exit Spark Edge** stops the Router, every model process, and the manager itself. While answers are being written, **Stop** and **Restart** wait for them up to 30 seconds, with a count, **Stop now** and **Cancel**.

When the model server or a model crashes, Spark Edge starts it again by itself, with the models that were loaded. After three crashes in ten minutes it stops trying and says so on the screen. A model that keeps crashing then has buttons to load it as usual, to load it carefully (a small context, without expert streaming, MTP and the graphics card), or to go back to the last settings that worked.

Closing the desktop window exits by default; enabling background operation keeps the notification-area controls available. Closing with an active proxied generation asks for confirmation. Select the notification-area icon to reopen the interface, or use its menu to start, stop, and exit. Launching the same shortcut again activates the existing window. Browser fallback retains the same manager controls.

The desktop browser profile, settings, and logs are stored under `%LOCALAPPDATA%\SparkMoE` by default and survive upgrades and uninstall. Conversations are kept by the manager, so the window and a browser see the same ones. The first time the interface opens in a window or browser that has conversations of the previous interface, it first saves a copy of them to `%LOCALAPPDATA%\SparkMoE\backups\legacy-ui-conversations-<date>.json`, then moves them, adds messages written there since an earlier move, and shows how many conversations and messages are now here. The originals stay in place, and **Settings > Privacy and data > Import** reads the backup file back. See `PORTABLE.txt` in the Windows package for browser recovery and an explicit custom data-folder option.

The Models tab offers explicit Hugging Face GGUF downloads with progress and pause/resume controls. Downloaded models are added to the library after validation. Upstream CLI/server Hugging Face options remain available. Choose downloads deliberately and review the model license before use.

## Windows integration

- **Quick question**: `Ctrl+Shift+Space` opens a small window over every program. The question and the answer are saved as a normal conversation, and **Go on in the main window** moves there, also during an answer. Choose another shortcut or turn it off in **Settings > General**. While Spark Edge runs, the shortcut does not reach other programs.
- **Notifications**: Windows tells when a model that you loaded is ready, when a download ends and when an agent finishes, while another window is in front. A click opens the screen it speaks of. One switch in **Settings > General** turns them off.
- **Taskbar button**: it shows the progress of a load or a download. A right click lists the recent models, **New chat** and **Quick question**.
- **Model files**: opening a `.gguf` file shows its details and offers to add it to the library. The installer leaves the file type with another program that already opens it, and adds Spark Edge to **Open with**. **Add to the Spark Edge library** is in the menu of the file in Explorer, on Windows 11 under **Show more options**.
- **Links**: `spark-edge://models`, `spark-edge://settings` and the other screens. A link only opens a screen. It cannot load, download or send anything.

The file type, the menu, the links and the name in the notifications come from the installer. The portable package has the rest.

## External API behavior

Use the local OpenAI-compatible URL shown in Connections, normally `http://127.0.0.1:7272/v1/chat/completions`. Every routed request must name the model. With automatic loading enabled, an unloaded model starts with its saved Spark Edge profile before the request is forwarded. With automatic loading disabled, load it first from the Web UI or `POST /models/load`.

Generation options do not come from the loading profile. The caller still controls messages, tools, sampling, output length, and thinking for each request. To disable thinking for one SmartiAI request, send both:

```json
{
  "model": "your-model-id",
  "messages": [{ "role": "user", "content": "Hello" }],
  "reasoning_effort": "none",
  "chat_template_kwargs": { "enable_thinking": false }
}
```

The model profile's reasoning level is only the server default. In the chat, **Default** uses that profile; **Off**, **Low**, **Medium**, **High**, or **Max** sends a request-level override for that conversation. API callers can use `reasoning_effort` and `thinking_budget_tokens` in the same way. Request-level thinking changes do not reload the model or change context, paging, cache, MTP, or thread allocation.

## Advanced engine controls

Keep buffered I/O and per-layer LRU initially. Direct I/O uses aligned native reads
with byte validation and buffered fallback; it can be slower when the OS cache
is warm. Hybrid shares a budget across layers while retaining layer floors and
manual expert pinning. Hybrid, overlap and temporal prefetch currently require
CPU-only inference. None changes routing, top-k or expert weight bytes.

The hybrid resize button queues the cache MiB setting for the next decode without
restarting the server. Accepted does not mean applied: watch pending/failure and
committed/limit metrics. Pinned experts, layer floors and speculative rollback
requirements can prevent a shrink. MTP owns a separate draft cache; the button
resizes only the main context.

Dense/shared residency controls the ordinary upstream loader: automatic, mmap,
allocated resident memory or requested OS locking. This policy also applies to
unpaged expert layers. OS locking may fail due to platform/privilege limits.
First N paged layers means model-layer numbers, including any initial dense
layers; 0 selects all routed layers.

For recurrent MTP, effective microbatch must be at least draft tokens + 2. The
expert cache must hold every selected expert for that microbatch. A too-small
configuration is rejected; increase microbatch and cache/slots or disable MTP.
Never reduce model top-k to fit memory. Runtime resize preserves this minimum.

Cache RAM is separate from whole-process RSS/private memory and system RAM.
Displayed tok/s is the cumulative generation average from llama-server metrics.
Stall/queue counters are cumulative observations, not independent percentages.
Compare options with the same model, context, threads and prompt; see
`ENGINE_UPGRADES.md` for measured limitations.
