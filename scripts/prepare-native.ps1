<#
.SYNOPSIS
    Puts Dardanus's native helpers next to dardanus.exe: the bundled ConPTY and the relay.

.DESCRIPTION
    Dardanus starts every session in the bundled ConPTY (conpty.dll with x64\ and arm64\
    OpenConsole.exe, ADR 0002) and registers dardanus-relay.exe as the exec-form SessionStart
    hook and the statusline command (brief 7, A.1, A.5). Both must sit next to dardanus.exe.

    1. scripts\fetch-conpty.ps1 verifies the pinned ConPTY package files in the cache (pinned
       SHA-256 and a valid Microsoft Authenticode signature, on every run) and downloads them
       first when the cache is empty. Nothing unverified is ever copied.
    2. cargo builds dardanus-relay (debug, or release with -Release).
    3. The verified ConPTY files are copied to <target>\<profile>\, the folder of
       dardanus.exe for `pnpm dev` and `cargo run` (the relay is built there already).
    4. With -Bundle (the installer build): the relay is staged as
       apps\desktop\src-tauri\binaries\dardanus-relay-<host triple>.exe (bundle.externalBin)
       and the ConPTY files under apps\desktop\src-tauri\native\ (bundle.resources); see
       apps\desktop\src-tauri\tauri.bundle.conf.json.

    Offline with an empty cache the ConPTY step is skipped with a warning (Dardanus then
    falls back to the inbox ConPTY and says so), except with -Bundle, where it fails. A
    verification failure always fails.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\prepare-native.ps1 [-Release] [-Bundle]
    The cache root is DARDANUS_CONPTY_CACHE or %LOCALAPPDATA%\Dardanus-dev\cache\conpty; the
    target folder is CARGO_TARGET_DIR or <repo>\target. Keep this file ASCII-only.
#>

param(
    [switch]$Release,
    [switch]$Bundle
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$repo = Split-Path -Parent $PSScriptRoot
$profileName = if ($Release) { 'release' } else { 'debug' }
$targetRoot = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $repo 'target' }
$outDir = Join-Path $targetRoot $profileName
$tauriDir = Join-Path $repo 'apps\desktop\src-tauri'
$conptyFiles = @('conpty.dll', 'x64\OpenConsole.exe', 'arm64\OpenConsole.exe')

function Write-Step([string]$Text) {
    Write-Output "prepare-native: $Text"
}

# 1. Verified ConPTY files.
$cacheRoot = if ($env:DARDANUS_CONPTY_CACHE) { $env:DARDANUS_CONPTY_CACHE } else { Join-Path $env:LOCALAPPDATA 'Dardanus-dev\cache\conpty' }
$fetch = Join-Path $PSScriptRoot 'fetch-conpty.ps1'
$fetchOut = & powershell -NoProfile -ExecutionPolicy Bypass -File $fetch -CacheRoot $cacheRoot
$fetchCode = $LASTEXITCODE
$conptyDir = $null
if ($fetchCode -eq 0) {
    $line = @($fetchOut | Where-Object { $_ -like 'CONPTY=*' } | Select-Object -Last 1)
    if ($line.Count -eq 0) { throw 'fetch-conpty.ps1 printed no CONPTY= line' }
    $conptyDir = Split-Path -Parent ($line[0].Substring(7))
    Write-Step "ConPTY verified in $conptyDir"
} elseif ($fetchCode -eq 2 -and -not $Bundle) {
    Write-Step 'WARNING: the ConPTY package could not be downloaded (offline?); sessions will use the inbox ConPTY'
} else {
    throw "fetch-conpty.ps1 failed with exit code $fetchCode"
}

# 2. The relay.
$cargoArgs = @('build', '-p', 'dardanus-relay')
if ($Release) { $cargoArgs += '--release' }
& cargo @cargoArgs
if ($LASTEXITCODE -ne 0) { throw "cargo build -p dardanus-relay failed with exit code $LASTEXITCODE" }
$relay = Join-Path $outDir 'dardanus-relay.exe'
if (-not (Test-Path -LiteralPath $relay -PathType Leaf)) { throw "the relay was not built at $relay" }
Write-Step "relay built: $relay"

# 3. Next to dardanus.exe.
if ($conptyDir) {
    foreach ($f in $conptyFiles) {
        $dest = Join-Path $outDir $f
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
        Copy-Item -LiteralPath (Join-Path $conptyDir $f) -Destination $dest -Force
    }
    Write-Step "ConPTY copied to $outDir"
}

# 4. Installer staging.
if ($Bundle) {
    $triple = $env:TAURI_ENV_TARGET_TRIPLE
    if (-not $triple) { $triple = (& rustc --print host-tuple).Trim() }
    $binaries = Join-Path $tauriDir 'binaries'
    New-Item -ItemType Directory -Force -Path $binaries | Out-Null
    Copy-Item -LiteralPath $relay -Destination (Join-Path $binaries "dardanus-relay-$triple.exe") -Force
    $native = Join-Path $tauriDir 'native'
    foreach ($f in $conptyFiles) {
        $dest = Join-Path $native $f
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
        Copy-Item -LiteralPath (Join-Path $conptyDir $f) -Destination $dest -Force
    }
    Write-Step "staged the relay ($triple) and the ConPTY files for the installer"
}
exit 0
