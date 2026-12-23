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
tabbable and style-to-object that bits-ui uses, and the libraries of its chat
view: the unified, remark and rehype packages, KaTeX, Mermaid (with D3 and
Cytoscape), highlight.js through lowlight, DOMPurify and PDF.js. They are MIT,
ISC, BSD-3-Clause, Apache-2.0 or MPL-2.0/Apache-2.0 licensed. Its icons are drawn
from Tabler Icons (MIT, https://tabler.io/icons; the license text is in
`tools/spark-ui/licenses/tabler-icons-LICENSE.txt`). The development tools of that
folder (Vite, Vitest, Playwright, axe-core, Testing Library) are used only to build
and test it, and are not in the program.

The build of the new interface writes `licenses.json` with every package that is
really in its bundle, its version, its license and the license text, together with
the parts outside the bundle (the manager, the engine, cpp-httplib, nlohmann/json,
Tabler Icons, nerdamer-prime, big-integer, decimal.js and the WebView2 SDK).
Settings > About shows that list inside the program, so it needs no folder next to
the program.

Windows desktop builds use the official Microsoft.Web.WebView2 SDK version
1.0.3650.58 and redistribute its x64 WebView2Loader.dll. The package includes
Microsoft's LICENSE.txt and NOTICE.txt under licenses/WebView2. The shared
Evergreen Runtime is installed separately under Microsoft's terms. SDK archive
version, source URL, and SHA256 are pinned in packaging/windows/webview2-sdk.json.

Speech to text uses sherpa-onnx (Apache-2.0) with ONNX Runtime (MIT), in a small
program of its own (`spark-edge-voice.exe`). The Windows package has their
libraries as the sherpa-onnx project built them, and their licenses and notices
under licenses/sherpa-onnx. The version, the source URLs and the SHA256 values are
pinned in packaging/windows/sherpa-onnx.json. The speech models are not in the
package. The user downloads them in Settings > Voice: ivrit.ai Zipformer
(CC BY 4.0) and Whisper (MIT). Their credits are in
[speech models](tools/spark-ui/licenses/speech-models.md).


Agent and model vendor marks appear solely to identify their respective products and organizations. The asset sources and licenses are listed in [agent marks](tools/spark-ui/licenses/agent-marks.md) and [vendor marks](tools/spark-ui/licenses/vendor-marks.md), and the license entries appear under Settings > About.
