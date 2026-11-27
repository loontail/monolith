<#
.SYNOPSIS
    Fetches and verifies the bundled ConPTY files (monolith-pty tests, scripts/prepare-native.ps1).

.DESCRIPTION
    Puts conpty.dll (win-x64), x64\OpenConsole.exe, arm64\OpenConsole.exe and
    win-arm64\conpty.dll from the NuGet package Microsoft.Windows.Console.ConPTY
    1.25.261109001 (MIT) into <CacheRoot>\1.25.261109001\. The first three use the layout
    Monolith ships next to an x64 monolith.exe; the win-arm64 conpty.dll is kept apart for
    arm64 builds (scripts/prepare-native.ps1 stages it as conpty.dll there).

    Every file is checked against a pinned SHA-256 (scripts\lib\ConptyPins.psm1) and must
    carry a valid Authenticode signature from Microsoft Corporation; the package itself is
    checked against a pinned SHA-256 before anything is extracted. A cache that is already
    there is verified, not downloaded again; a file in it that is present but fails is a
    verification failure. Files missing from an otherwise valid cache (for example
    win-arm64\conpty.dll in a cache from an older version of this script) are filled in:
    the package is downloaded to a staging folder and verified, only the missing entries
    are extracted and verified, and only then moved in. A new download goes to a staging
    folder first and is moved into place only after it passed, so a half-finished run
    never leaves an unverified file in the cache.

    Offline with a cache that lacks only win-arm64\conpty.dll the run still succeeds, with
    a warning on stderr: only arm64 builds need that file.

    On success the last output line is CONPTY=<absolute path of the win-x64 conpty.dll>.

    Exit codes: 0 verified; 2 the download failed (offline): the tests skip; 3 verification
    failed (wrong hash or signature, or a broken cache): the tests fail; 4 usage error.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File fetch-conpty.ps1 -CacheRoot <dir>
    The tests and scripts/prepare-native.ps1 pass %LOCALAPPDATA%\Monolith-dev\cache\conpty
    (or MONOLITH_CONPTY_CACHE).
    Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.
    When the package version changes, update the version and every pinned hash in
    scripts\lib\ConptyPins.psm1, and re-run the ConPTY tests in crates/monolith-pty.
#>

param([string]$CacheRoot)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

if (-not $CacheRoot -or -not [IO.Path]::IsPathRooted($CacheRoot)) {
    [Console]::Error.WriteLine('fetch-conpty: -CacheRoot <absolute folder> is required')
    exit 4
}

Import-Module (Join-Path $PSScriptRoot 'lib\ConptyPins.psm1') -Force -DisableNameChecking
$pins = Get-ConptyPins
$files = @($pins.Files)
$final = Join-Path $CacheRoot $pins.Version

function Write-Problem([string]$Text) {
    [Console]::Error.WriteLine("fetch-conpty: $Text")
}

function Get-FileProblem([string]$Dir, $File) {
    # Returns $null when $Dir\<Path> matches its pin and is Microsoft-signed.
    $path = Join-Path $Dir $File.Path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return "missing $($File.Path)" }
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    if ($hash -ne $File.Sha256) { return "SHA-256 mismatch for $($File.Path): $hash" }
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    if ($sig.Status -ne 'Valid') { return "Authenticode status of $($File.Path) is $($sig.Status)" }
    $subject = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
    if ($subject -notmatch '^CN=Microsoft Corporation,') { return "unexpected signer for $($File.Path): $subject" }
    return $null
}

function Get-Problem([string]$Dir, $List) {
    # Returns $null when every file of $List in $Dir verifies.
    foreach ($f in @($List)) {
        $problem = Get-FileProblem $Dir $f
        if ($problem) { return $problem }
    }
    return $null
}

function Exit-Verified([string]$Dir) {
    Write-Output ('CONPTY=' + (Join-Path $Dir 'conpty.dll'))
    exit 0
}

# 1. What the cache already has: every present file must verify; missing ones are filled in.
$missing = $files
if (Test-Path -LiteralPath $final) {
    if (-not (Test-Path -LiteralPath $final -PathType Container)) {
        Write-Problem "the cache $final is not a folder. Delete it to download the files again."
        exit 3
    }
    $missing = @()
    foreach ($f in $files) {
        if (-not (Test-Path -LiteralPath (Join-Path $final $f.Path))) { $missing += $f; continue }
        $problem = Get-FileProblem $final $f
        if ($problem) {
            Write-Problem "the cache $final failed verification: $problem. Delete the folder to download it again."
            exit 3
        }
    }
    if ($missing.Count -eq 0) { Exit-Verified $final }
}
$missingNames = (@($missing | ForEach-Object { $_.Path })) -join ', '

# 2. Download the package to a staging folder, verify it and extract what is missing.
New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
$staging = Join-Path $CacheRoot ('.staging-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
try {
    $nupkg = Join-Path $staging 'package.nupkg'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $pins.Url -OutFile $nupkg -TimeoutSec 120
    } catch {
        $downloadError = $_.Exception.Message
        $required = @($missing | Where-Object { -not $_.Optional })
        if ((Test-Path -LiteralPath $final -PathType Container) -and $required.Count -eq 0) {
            # Everything x64 builds need is there and verified above.
            Write-Problem "WARNING: could not download the package to add $missingNames ($downloadError); only arm64 builds need it."
            Exit-Verified $final
        }
        Write-Problem "download failed: $downloadError"
        exit 2
    }
    $hash = (Get-FileHash -LiteralPath $nupkg -Algorithm SHA256).Hash
    if ($hash -ne $pins.PackageSha256) {
        Write-Problem "package SHA-256 mismatch: $hash"
        exit 3
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($nupkg)
    try {
        foreach ($f in $missing) {
            $entry = $zip.GetEntry($f.Entry)
            if ($null -eq $entry) {
                Write-Problem "the package has no $($f.Entry)"
                exit 3
            }
            $dest = Join-Path $staging $f.Path
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest)
        }
    } finally {
        $zip.Dispose()
    }
    Remove-Item -LiteralPath $nupkg
    $problem = Get-Problem $staging $missing
    if ($problem) {
        Write-Problem "the downloaded files failed verification: $problem"
        exit 3
    }

    # 3. Move the verified files in: the whole folder for a new cache, else file by file.
    if (-not (Test-Path -LiteralPath $final)) {
        try {
            [IO.Directory]::Move($staging, $final)
        } catch {
            # Another run created the cache first; fill in from staging what it lacks.
            if (-not (Test-Path -LiteralPath $final)) { throw }
        }
    }
    if (Test-Path -LiteralPath $staging) {
        foreach ($f in $missing) {
            $dest = Join-Path $final $f.Path
            if (Test-Path -LiteralPath $dest) { continue }
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
            try {
                [IO.File]::Move((Join-Path $staging $f.Path), $dest)
            } catch {
                # Another run moved its copy in first; it is verified below.
                if (-not (Test-Path -LiteralPath $dest)) { throw }
            }
        }
    }
    $problem = Get-Problem $final $files
    if ($problem) {
        Write-Problem "the cache $final failed verification: $problem"
        exit 3
    }
    Exit-Verified $final
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
}
