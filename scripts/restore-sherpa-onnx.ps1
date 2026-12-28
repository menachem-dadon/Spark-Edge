# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

# Gets the pinned speech recognition library (sherpa-onnx with ONNX Runtime) for the voice helper. Every file is checked
# against the SHA-256 in packaging/windows/sherpa-onnx.json. Writes the folder of the library.
[CmdletBinding()]
param([string]$CacheDir = '')

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$pin = Get-Content -LiteralPath (Join-Path $repo 'packaging/windows/sherpa-onnx.json') -Raw | ConvertFrom-Json
if (-not $CacheDir) { $CacheDir = Join-Path $repo 'build-deps/sherpa-onnx' }
$CacheDir = [IO.Path]::GetFullPath($CacheDir)
$sdk = Join-Path $CacheDir $pin.version
New-Item -ItemType Directory -Force -Path $sdk | Out-Null

function Get-Sha256([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Restore-PinnedFile([string]$Url, [string]$Sha256, [string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        if ((Get-Sha256 $Path) -ne $Sha256) { throw "Cached file failed hash verification: $Path" }
        return
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
    $partial = "$Path.download"
    try {
        Invoke-WebRequest -Uri $Url -OutFile $partial -UseBasicParsing
        if ((Get-Sha256 $partial) -ne $Sha256) { throw "The downloaded file does not match its pinned hash: $Url" }
        Move-Item -LiteralPath $partial -Destination $Path
    } finally {
        if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
    }
}

$name = Split-Path -Leaf $pin.url
$package = Join-Path $CacheDir $name
Restore-PinnedFile $pin.url $pin.sha256 $package
foreach ($text in $pin.texts) { Restore-PinnedFile $text.url $text.sha256 (Join-Path $sdk $text.name) }

# CMake reads bz2 itself. A tar of Windows without bz2 starts another program for it, and the two can wait for each other forever.
# It runs inside the cache folder with relative names, so a user folder in any language works.
$root = $name -replace '\.tar\.bz2$', ''
$cmake = Get-Command cmake -ErrorAction SilentlyContinue
if (-not $cmake) { throw "CMake is required to unpack $name. scripts/build-windows.ps1 finds the one of Visual Studio" }
Push-Location -LiteralPath $CacheDir
try {
    & $cmake.Source -E tar xjf $name @($pin.libraries | ForEach-Object { "$root/lib/$_" })
    if ($LASTEXITCODE) { throw "Cannot unpack $name" }
} finally { Pop-Location }
New-Item -ItemType Directory -Force -Path (Join-Path $sdk 'lib') | Out-Null
foreach ($library in $pin.libraries) {
    Copy-Item -LiteralPath (Join-Path $CacheDir "$root/lib/$library") -Destination (Join-Path $sdk 'lib') -Force
}
Remove-Item -LiteralPath (Join-Path $CacheDir $root) -Recurse -Force

$files = @($pin.libraries | ForEach-Object { "lib/$_" }) + @($pin.texts | ForEach-Object { $_.name })
@{
    version = $pin.version
    package_sha256 = $pin.sha256
    files = @($files | ForEach-Object { @{ name = $_; sha256 = Get-Sha256 (Join-Path $sdk $_) } })
} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $sdk 'sdk-manifest.json') -Encoding utf8
Write-Output $sdk
