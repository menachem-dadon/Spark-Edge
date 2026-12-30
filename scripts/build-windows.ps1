# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

[CmdletBinding()]
param(
    [ValidateSet('avx2', 'generic')][string]$Variant = 'avx2',
    [ValidateSet('cpu', 'cuda', 'vulkan', 'hip', 'sycl')][string]$Backend = 'cpu',
    [string]$BuildRoot = '',
    [switch]$RunTests,
    [switch]$BrowserOnly,
    [switch]$EngineOnly,
    # Install the npm packages again, also when nothing in them changed.
    [switch]$Fresh,
    [ValidateRange(1, 64)][int]$Jobs = 2
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (-not $BuildRoot) {
    $suffix = if ($Backend -eq 'cpu') { $Variant } else { "$Variant-$Backend" }
    $BuildRoot = Join-Path $repo "build-windows-$suffix"
}
if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $unicodeEnvironment = @{}
    Get-ChildItem Env: | Where-Object { $_.Value -match '[^\x00-\x7F]' } | ForEach-Object { $unicodeEnvironment[$_.Name] = $_.Value }
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $vsPath = (& $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
    if (-not $vsPath) { throw 'Visual Studio C++ Build Tools are required' }
    Import-Module (Join-Path $vsPath 'Common7/Tools/Microsoft.VisualStudio.DevShell.dll')
    Enter-VsDevShell -VsInstallPath $vsPath -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64' | Out-Null
    $changedProfile = $env:USERPROFILE
    foreach ($name in $unicodeEnvironment.Keys) {
        if ($name -ne 'PATH') { [Environment]::SetEnvironmentVariable($name, $unicodeEnvironment[$name], 'Process') }
    }
    if ($changedProfile -ne $env:USERPROFILE) { $env:PATH = $env:PATH.Replace($changedProfile, $env:USERPROFILE) }
}

$cmakeRepo = $repo
$cmakeBuildRoot = $BuildRoot
if ($env:OS -eq 'Windows_NT') {
    New-Item -ItemType Directory -Force -Path $BuildRoot | Out-Null
    $shortRepo = (& cmd.exe /d /c "for %I in (`"$repo`") do @echo %~sI").Trim()
    $shortBuildRoot = (& cmd.exe /d /c "for %I in (`"$BuildRoot`") do @echo %~sI").Trim()
    if ($shortRepo) { $cmakeRepo = $shortRepo }
    if ($shortBuildRoot) { $cmakeBuildRoot = $shortBuildRoot }
}

if (-not $EngineOnly) {
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) { throw 'Node.js 22 and npm are required to build the Spark Edge UI' }
    $npmPath = $npm.Source
    if ($env:NODE_TLS_REJECT_UNAUTHORIZED -eq '0') { Remove-Item Env:NODE_TLS_REJECT_UNAUTHORIZED }
    $env:NODE_USE_SYSTEM_CA = '1'
    $nodeVersion = (& node --version)

    # One hash of files: a step is skipped when the same files already went through it.
    function Get-FilesHash([string[]]$Paths) {
        $sha = [Security.Cryptography.SHA256]::Create()
        # .NET does not follow Push-Location, so it gets full paths.
        $lines = foreach ($path in $Paths) { "$path " + [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes((Join-Path $PWD.ProviderPath $path)))) }
        [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($lines -join "`n"))).Replace('-', '')
    }
    # Runs in the folder of the UI. "npm ci" deletes node_modules, and the stamp in it, so a stopped install runs again.
    function Install-Packages([string]$Name) {
        $stamp = 'node_modules/.spark-edge-packages'
        $wanted = "$nodeVersion " + (Get-FilesHash 'package.json', 'package-lock.json')
        if (-not $Fresh -and (Test-Path $stamp) -and (Get-Content -LiteralPath $stamp -Raw).Trim() -eq $wanted) {
            Write-Host "$Name packages did not change, npm ci skipped"
            return
        }
        & $npmPath ci
        if ($LASTEXITCODE) { throw "npm ci for $Name failed with exit code $LASTEXITCODE" }
        Set-Content -LiteralPath $stamp -Value $wanted -Encoding ascii
    }

    # The UI, served under / (tools/spark-ui).
    Push-Location (Join-Path $repo 'tools/spark-ui')
    try {
        Install-Packages 'the UI'
        & $npmPath run check
        if ($LASTEXITCODE) { throw "UI check failed with exit code $LASTEXITCODE" }
        & $npmPath run test:unit
        if ($LASTEXITCODE) { throw "UI unit tests failed with exit code $LASTEXITCODE" }
        & $npmPath run build
        if ($LASTEXITCODE) { throw "UI build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

$cmakeArgs = @(
    '-S', $cmakeRepo, '-B', $cmakeBuildRoot,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DGGML_NATIVE=OFF',
    '-DLLAMA_BUILD_UI=OFF', '-DLLAMA_USE_PREBUILT_UI=OFF',
    '-DLLAMA_BUILD_SERVER=ON',
    # With OpenSSL on the computer that builds, the programs would need its DLLs and not start on a computer without them.
    # The manager uses the HTTPS of Windows.
    '-DLLAMA_OPENSSL=OFF',
    '-DLLAMA_BUILD_TESTS=ON',
    # CMake keeps this folder in its cache, so a build folder once pointed elsewhere would embed an old UI forever.
    "-DSPARK_UI_DIST_DIR=$(($cmakeRepo -replace '\\', '/') + '/tools/spark-ui/dist')"
)
if ($EngineOnly) {
    $cmakeArgs += @('-DLLAMA_BUILD_EXAMPLES=OFF', '-DLLAMA_BUILD_APP=OFF', '-DSPARKMOE_WEBVIEW2=OFF', '-DSPARKMOE_VOICE=OFF')
} elseif ($BrowserOnly) {
    $cmakeArgs += '-DSPARKMOE_WEBVIEW2=OFF'
} else {
    Write-Host '== WebView2 SDK'
    $webviewSdk = & (Join-Path $PSScriptRoot 'restore-webview2.ps1')
    $cmakeArgs += @('-DSPARKMOE_WEBVIEW2=ON', "-DSPARKMOE_WEBVIEW2_SDK_DIR=$webviewSdk")
}
if (-not $EngineOnly) {
    Write-Host '== Speech library'
    $sherpa = & (Join-Path $PSScriptRoot 'restore-sherpa-onnx.ps1')
    $cmakeArgs += @('-DSPARKMOE_VOICE=ON', "-DSPARKMOE_SHERPA_DIR=$sherpa")
}
if ($Variant -eq 'generic') {
    $cmakeArgs += @('-DGGML_AVX=OFF', '-DGGML_AVX2=OFF', '-DGGML_FMA=OFF', '-DGGML_F16C=OFF', '-DGGML_BMI2=OFF')
} else {
    $cmakeArgs += @('-DGGML_AVX=ON', '-DGGML_AVX2=ON')
}

switch ($Backend) {
    'cuda' { $cmakeArgs += '-DGGML_CUDA=ON' }
    'vulkan' { $cmakeArgs += '-DGGML_VULKAN=ON' }
    'hip' { $cmakeArgs += @('-DGGML_HIP=ON', '-DCMAKE_C_COMPILER=clang', '-DCMAKE_CXX_COMPILER=clang++') }
    'sycl' { $cmakeArgs += @('-DGGML_SYCL=ON', '-DCMAKE_C_COMPILER=cl', '-DCMAKE_CXX_COMPILER=icx') }
}
$upstream = (Get-Content -LiteralPath (Join-Path $repo 'UPSTREAM_BASE.txt') -Raw).Trim()
if ($upstream -notmatch '^[0-9a-f]{40}$') { throw 'UPSTREAM_BASE.txt does not contain a full commit SHA' }
$cmakeArgs += "-DLLAMA_BUILD_COMMIT=$upstream"
if (Get-Command ninja -ErrorAction SilentlyContinue) { $cmakeArgs += @('-G', 'Ninja') }
if ($Backend -eq 'vulkan' -and -not $env:GGML_VULKAN_SHADER_JOBS) {
    $env:GGML_VULKAN_SHADER_JOBS = [math]::Min($Jobs, 16).ToString()
}
# The compiler prints the headers of each file in the code page of the console, and Ninja reads them as UTF-8. With another
# code page a folder name outside ASCII is lost, and Ninja builds every file again each time.
try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch { Write-Host 'The console has no code page, so the next build can start from zero' }
Write-Host '== Configure'
& cmake @cmakeArgs
if ($LASTEXITCODE) { throw "CMake configure failed with exit code $LASTEXITCODE" }
$buildArgs = @('--build', $cmakeBuildRoot, '--config', 'Release', '--parallel', $Jobs)
if ($EngineOnly) {
    $buildArgs += @('--target', 'llama-server')
    if ($RunTests) { $buildArgs += @('test-moe-regression', 'test-moe-paging', 'test-sparkmoe-api-errors', 'test-sparkmoe-memory-measure') }
}
Write-Host '== Build'
& cmake @buildArgs
if ($LASTEXITCODE) { throw "Build failed with exit code $LASTEXITCODE" }
if ($RunTests) {
    Write-Host '== Test programs'
    # A test without a limit of its own ends after 5 minutes.
    & ctest --test-dir $cmakeBuildRoot -C Release --output-on-failure --timeout 300 -R '^test-(moe|sparkmoe)-'
    if ($LASTEXITCODE) { throw "Tests failed with exit code $LASTEXITCODE" }
    $bin = Join-Path $BuildRoot 'bin'
    if (Test-Path (Join-Path $bin 'Release')) { $bin = Join-Path $bin 'Release' }
    $smokeArgs = @('--bin-dir', $bin, '--log-dir', (Join-Path $BuildRoot 'server-smoke'))
    if ($EngineOnly) { $smokeArgs += '--skip-manager' }
    Write-Host '== Server regression'
    & python (Join-Path $PSScriptRoot 'test-sparkmoe-server.py') @smokeArgs
    if ($LASTEXITCODE) { throw "Server regression failed with exit code $LASTEXITCODE" }
    if (-not $EngineOnly) {
        Write-Host '== API contract tests'
        & python -m pytest (Join-Path $repo 'tools/sparkmoe/tests') -p no:cacheprovider -q --bin-dir $bin --log-dir (Join-Path $BuildRoot 'contract-tests') --ui-dist (Join-Path $repo 'tools/spark-ui/dist')
        if ($LASTEXITCODE) { throw "API contract tests failed with exit code $LASTEXITCODE" }
        Write-Host '== Browser tests'
        # Accessibility, keyboard and design checks of the new UI, in Microsoft Edge: the build above, in groups at the same time.
        Push-Location (Join-Path $repo 'tools/spark-ui')
        try {
            & $npmPath run test:e2e:groups
            if ($LASTEXITCODE) { throw "New UI browser tests failed with exit code $LASTEXITCODE" }
        } finally {
            Pop-Location
        }
    }
}
