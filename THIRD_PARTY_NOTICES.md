# Third-party notices

Spark Edge is based on [llama.cpp](https://github.com/ggml-org/llama.cpp), which is MIT licensed. Its license and bundled third-party license files are preserved in this repository and release packages.

The expert streaming design was informed by publicly available work in [Colibri](https://github.com/JustVugg/colibri) and the `moe-expert-residency` proof-of-concept branch. Spark Edge's CPU implementation was written independently against current upstream interfaces; no Colibri or proof-of-concept source file was copied into the paging subsystem.

The local background manager uses the `cpp-httplib` and `nlohmann/json` copies already distributed by upstream llama.cpp under their respective licenses.

Original Spark Edge components are separately covered by PolyForm Noncommercial 1.0.0 as mapped in `LICENSING.md`. That license does not replace or restrict the MIT rights already granted by upstream authors.

Qwen, Gemma, and other model weights are not bundled. Users must obtain weights separately and comply with the exact model repository's license and use terms.

BigMoeOnEdge (Helldez/BigMoeOnEdge) informed the engine comparison and mechanisms
evaluated here. No BigMoeOnEdge source file was copied and it is not a dependency.

Windows MSVC packages include Microsoft Visual C++ runtime DLLs from the Visual
Studio redistributable directory. These Microsoft components retain their own
copyright and distribution terms; the Spark Edge license does not apply to them.

The new interface in `tools/spark-ui` (served under `/next/`) compiles in Svelte,
SvelteKit and bits-ui, with the parts of Floating UI, runed, svelte-toolbelt,
tabbable and style-to-object that bits-ui uses. All of them are MIT licensed. Its
icons are drawn from Tabler Icons (MIT, https://tabler.io/icons). The development
tools of that folder (Vite, Vitest, Playwright, axe-core, Testing Library) are used
only to build and test it, and are not in the program.

Windows desktop builds use the official Microsoft.Web.WebView2 SDK version
1.0.3650.58 and redistribute its x64 WebView2Loader.dll. The package includes
Microsoft's LICENSE.txt and NOTICE.txt under licenses/WebView2. The shared
Evergreen Runtime is installed separately under Microsoft's terms. SDK archive
version, source URL, and SHA256 are pinned in packaging/windows/webview2-sdk.json.
