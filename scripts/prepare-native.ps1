<#
.SYNOPSIS
    Puts Monolith's native helpers next to monolith.exe: the bundled ConPTY and the relay.

.DESCRIPTION
    Monolith starts every terminal in the bundled ConPTY (conpty.dll with x64\ and arm64\
    OpenConsole.exe, ADR 0002), and gives git's SSH monolith-relay.exe as SSH_ASKPASS for an
    operation the user started (the Prompt dialog, plan R7a). Both must sit next to
    monolith.exe, built for the same machine.

    0. The target is TAURI_ENV_TARGET_TRIPLE (set by the Tauri CLI) or the rustc host
       (rustc --print host-tuple). Supported: x86_64-pc-windows-msvc and
       aarch64-pc-windows-msvc; anything else fails.
    1. scripts\fetch-conpty.ps1 verifies the pinned ConPTY package files in the cache (pinned
       SHA-256 and a valid Microsoft Authenticode signature, on every run) and downloads them
       first when the cache is empty or lacks a file. Nothing unverified is ever copied.
    2. cargo builds monolith-relay (debug, or release with -Release). For an arm64 bundle,
       or a bundle for a target other than the host, it builds with --target <triple>
       (output in <target>\<triple>\<profile>\); the Rust target must be installed.
    3. The verified ConPTY files for the host's machine (the win-x64 or the win-arm64
       conpty.dll as conpty.dll, plus both OpenConsole.exe builds) are copied to
       <target>\<profile>\, the folder of monolith.exe for `pnpm dev` and `cargo run` (the
       relay is built there already). Without -Bundle the target must be the host.
    4. With -Bundle (the installer build): the relay is staged as
       apps\desktop\src-tauri\binaries\monolith-relay-<target triple>.exe (bundle.externalBin)
       and the ConPTY files for the target's machine under apps\desktop\src-tauri\native\
       (bundle.resources); see apps\desktop\src-tauri\tauri.bundle.conf.json.

    Fail closed: every copied ConPTY file is hashed again against its pin
    (scripts\lib\ConptyPins.psm1), the staged relay must be byte-identical to the one cargo
    built, and the PE machine of the copied conpty.dll and the staged relay must match the
    machine they are for (0x8664 x64, 0xAA64 arm64). A file that fails is deleted and the
    script stops.

    Offline with an empty cache (or, on an arm64 host, a cache without the win-arm64
    conpty.dll) the ConPTY step is skipped with a warning (Monolith then falls back to the
    inbox ConPTY and says so), except with -Bundle, where it fails. A verification failure
    always fails.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\prepare-native.ps1 [-Release] [-Bundle]
    The cache root is MONOLITH_CONPTY_CACHE or %LOCALAPPDATA%\Monolith-dev\cache\conpty; the
    target folder is CARGO_TARGET_DIR or <repo>\target. Keep this file ASCII-only.
#>

param(
    [switch]$Release,
    [switch]$Bundle
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\ConptyPins.psm1') -Force -DisableNameChecking

$repo = Split-Path -Parent $PSScriptRoot
$profileName = if ($Release) { 'release' } else { 'debug' }
$targetRoot = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $repo 'target' }
$outDir = Join-Path $targetRoot $profileName
$tauriDir = Join-Path $repo 'apps\desktop\src-tauri'

# Supported targets: the PE machine of their binaries and the cache path of their conpty.dll.
# Both OpenConsole.exe builds ship for either target (ADR 0002).
$targets = @{
    'x86_64-pc-windows-msvc'  = [pscustomobject]@{ Arch = 'x64'; Machine = 0x8664; ConptyDll = 'conpty.dll' }
    'aarch64-pc-windows-msvc' = [pscustomobject]@{ Arch = 'arm64'; Machine = 0xAA64; ConptyDll = 'win-arm64\conpty.dll' }
}

function Write-Step([string]$Text) {
    Write-Output "prepare-native: $Text"
}

function Get-Target([string]$Triple, [string]$What) {
    if (-not $targets.ContainsKey($Triple)) {
        throw "prepare-native: unsupported $What '$Triple'; supported: $((@($targets.Keys) | Sort-Object) -join ', ')"
    }
    return $targets[$Triple]
}

function Get-PeMachine([string]$Path) {
    # The Machine field of the PE file header: e_lfanew at 0x3C, then PE\0\0, then Machine.
    $stream = [IO.File]::OpenRead($Path)
    try {
        $reader = New-Object IO.BinaryReader($stream)
        if ($stream.Length -lt 0x40 -or $reader.ReadUInt16() -ne 0x5A4D) { throw "prepare-native: $Path is not a PE file (no MZ header)" }
        $stream.Position = 0x3C
        $peOffset = [int64]$reader.ReadUInt32()
        if ($peOffset + 6 -gt $stream.Length) { throw "prepare-native: $Path is not a PE file (bad e_lfanew)" }
        $stream.Position = $peOffset
        if ($reader.ReadUInt32() -ne 0x00004550) { throw "prepare-native: $Path is not a PE file (no PE signature)" }
        return [int]$reader.ReadUInt16()
    } finally {
        $stream.Dispose()
    }
}

function Remove-Failed([string]$Path, [string]$Message) {
    # Fail closed: a copy that failed a check is not left behind.
    Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    throw "prepare-native: $Message"
}

function Assert-PeMachine([string]$Path, $Target) {
    $machine = Get-PeMachine $Path
    if ($machine -ne $Target.Machine) {
        Remove-Failed $Path ('{0} is built for PE machine 0x{1:X4}, not {2} (0x{3:X4})' -f $Path, $machine, $Target.Arch, $Target.Machine)
    }
}

function Copy-ConptyFiles([string]$From, [string]$To, $Target) {
    # The target's conpty.dll as conpty.dll and both OpenConsole.exe builds, each hashed
    # again against its pin after the copy.
    $layout = [ordered]@{
        'conpty.dll'            = $Target.ConptyDll
        'x64\OpenConsole.exe'   = 'x64\OpenConsole.exe'
        'arm64\OpenConsole.exe' = 'arm64\OpenConsole.exe'
    }
    foreach ($name in $layout.Keys) {
        $pin = Get-ConptyPin $layout[$name]
        $dest = Join-Path $To $name
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
        Copy-Item -LiteralPath (Join-Path $From $pin.Path) -Destination $dest -Force
        $hash = (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash
        if ($hash -ne $pin.Sha256) { Remove-Failed $dest "the copy $dest does not match the pinned SHA-256 of $($pin.Path) ($hash)" }
    }
    Assert-PeMachine (Join-Path $To 'conpty.dll') $Target
}

# 0. Host and target.
$hostTriple = [string](& rustc --print host-tuple)
if ($LASTEXITCODE -ne 0 -or -not $hostTriple.Trim()) { throw 'prepare-native: rustc --print host-tuple failed' }
$hostTriple = $hostTriple.Trim()
$hostTarget = Get-Target $hostTriple 'rustc host'
$targetTriple = if ($env:TAURI_ENV_TARGET_TRIPLE) { $env:TAURI_ENV_TARGET_TRIPLE.Trim() } else { $hostTriple }
$target = Get-Target $targetTriple 'target'
if (-not $Bundle -and $targetTriple -ne $hostTriple) {
    throw "prepare-native: the target is $targetTriple (TAURI_ENV_TARGET_TRIPLE), but without -Bundle the helpers go next to the host build ($hostTriple) in $outDir"
}
Write-Step "host $hostTriple, target $targetTriple"

# 1. Verified ConPTY files.
$cacheRoot = if ($env:MONOLITH_CONPTY_CACHE) { $env:MONOLITH_CONPTY_CACHE } else { Join-Path $env:LOCALAPPDATA 'Monolith-dev\cache\conpty' }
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
    Write-Step 'WARNING: the ConPTY package could not be downloaded (offline?); terminals will use the inbox ConPTY'
} else {
    throw "fetch-conpty.ps1 failed with exit code $fetchCode"
}
if ($Bundle -and -not (Test-Path -LiteralPath (Join-Path $conptyDir $target.ConptyDll) -PathType Leaf)) {
    throw "prepare-native: $($target.ConptyDll) for $targetTriple is not in the verified cache $conptyDir (offline?)"
}

# 2. The relay.
$cargoArgs = @('build', '-p', 'monolith-relay')
if ($Release) { $cargoArgs += '--release' }
$relayDir = $outDir
if ($Bundle -and ($target.Arch -eq 'arm64' -or $targetTriple -ne $hostTriple)) {
    $libDir = [string](& rustc --print target-libdir --target $targetTriple)
    if ($LASTEXITCODE -ne 0 -or -not $libDir.Trim() -or -not (Test-Path -LiteralPath $libDir.Trim() -PathType Container)) {
        throw "prepare-native: the Rust target $targetTriple is not installed (rustup target add $targetTriple)"
    }
    $cargoArgs += @('--target', $targetTriple)
    $relayDir = Join-Path (Join-Path $targetRoot $targetTriple) $profileName
}
& cargo @cargoArgs
if ($LASTEXITCODE -ne 0) { throw "cargo $($cargoArgs -join ' ') failed with exit code $LASTEXITCODE" }
$relay = Join-Path $relayDir 'monolith-relay.exe'
if (-not (Test-Path -LiteralPath $relay -PathType Leaf)) { throw "the relay was not built at $relay" }
Write-Step "relay built: $relay"

# 3. Next to monolith.exe (the host build).
if ($conptyDir) {
    if (Test-Path -LiteralPath (Join-Path $conptyDir $hostTarget.ConptyDll) -PathType Leaf) {
        Copy-ConptyFiles $conptyDir $outDir $hostTarget
        Write-Step "ConPTY ($($hostTarget.Arch)) copied to $outDir"
    } else {
        Write-Step "WARNING: $($hostTarget.ConptyDll) is not in the verified cache (offline?); terminals will use the inbox ConPTY"
    }
}

# 4. Installer staging.
if ($Bundle) {
    $binaries = Join-Path $tauriDir 'binaries'
    New-Item -ItemType Directory -Force -Path $binaries | Out-Null
    $stagedRelay = Join-Path $binaries "monolith-relay-$targetTriple.exe"
    Copy-Item -LiteralPath $relay -Destination $stagedRelay -Force
    $builtHash = (Get-FileHash -LiteralPath $relay -Algorithm SHA256).Hash
    $stagedHash = (Get-FileHash -LiteralPath $stagedRelay -Algorithm SHA256).Hash
    if ($stagedHash -ne $builtHash -or (Get-Item -LiteralPath $stagedRelay).Length -ne (Get-Item -LiteralPath $relay).Length) {
        Remove-Failed $stagedRelay "the staged relay $stagedRelay differs from the built $relay"
    }
    Assert-PeMachine $stagedRelay $target
    Copy-ConptyFiles $conptyDir (Join-Path $tauriDir 'native') $target
    Write-Step "staged the relay and the ConPTY files for $targetTriple ($($target.Arch))"
}
exit 0
