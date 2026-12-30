# Build on Windows

Install Git, CMake, Ninja, Node.js 22 with npm, and either Visual Studio 2022 x64 or a current MinGW-w64 toolchain. Public Windows packages should use the documented CI toolchain. Node.js is required because the complete Spark Edge management page is built into the chat UI.

```powershell
pwsh scripts/build-windows.ps1 -Variant avx2
pwsh scripts/build-windows.ps1 -Variant generic
```

The AVX2 build disables `-march=native` and enables AVX2. The generic build disables AVX, AVX2, FMA, F16C, and BMI2 for wider compatibility, but current upstream still requires SSE4.2 for this x86 CPU backend variant. Both are Release builds.

The script installs the npm packages and builds the old UI only when their files changed since the last build. `-Fresh` does all of it again. With `-RunTests`, the browser tests run in groups at the same time and the speed tests run alone at the end. On GitHub, up to five browser tests that failed run once more after that. A test that passes only then does not stop the run, and the page of the run shows it as a warning.

The script sets the console to UTF-8 before it builds. Without this, in a folder with a name outside ASCII, Ninja cannot read the header names that MSVC prints and builds every file again each time.

Unicode source and model paths are supported by the paging reader and launcher. Some third-party UI build tools can still mishandle a Unicode build directory; build through a short ASCII drive alias or use the verified upstream UI archive fallback.

The Spark Edge page is compiled into the llama.cpp Web UI and embedded in `llama-server.exe`. `SparkMoE.exe` is linked as a Windows GUI application and does not require a separate dashboard file.

The script builds without OpenSSL, also when it is installed: the programs would need its DLLs, and would not start on a computer without them. The manager uses the HTTPS of Windows for its downloads. The local HTTP server works, but built-in HTTPS is disabled; use a trusted reverse proxy for remote TLS.
