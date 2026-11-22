<#
.SYNOPSIS
    Fetches and verifies the bundled ConPTY files (dardanus-pty tests, scripts/prepare-native.ps1).

.DESCRIPTION
    Puts conpty.dll (win-x64), x64\OpenConsole.exe and arm64\OpenConsole.exe from the NuGet
    package Microsoft.Windows.Console.ConPTY 1.25.261109001 (MIT) into
    <CacheRoot>\1.25.261109001\, the same layout Dardanus ships next to dardanus.exe.

    Every file is checked against a pinned SHA-256 and must carry a valid Authenticode
    signature from Microsoft Corporation; the package itself is checked against a pinned
    SHA-256 before anything is extracted. A cache that is already there is verified, not
    downloaded again. A new download goes to a staging folder first and is moved into place
    only after it passed, so a half-finished run never leaves a usable-looking cache.

    On success the last output line is CONPTY=<absolute path of conpty.dll>.

    Exit codes: 0 verified; 2 the download failed (offline): the tests skip; 3 verification
    failed (wrong hash or signature, or a broken cache): the tests fail; 4 usage error.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File fetch-conpty.ps1 -CacheRoot <dir>
    The tests and scripts/prepare-native.ps1 pass %LOCALAPPDATA%\Dardanus-dev\cache\conpty
    (or DARDANUS_CONPTY_CACHE).
    Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.
    When the package version changes, update $version and every pinned hash, and re-run the
    S1 checks (ADR 0002).
#>

param([string]$CacheRoot)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

if (-not $CacheRoot -or -not [IO.Path]::IsPathRooted($CacheRoot)) {
    [Console]::Error.WriteLine('fetch-conpty: -CacheRoot <absolute folder> is required')
    exit 4
}

$version = '1.25.261109001'
$url = "https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/$version/microsoft.windows.console.conpty.$version.nupkg"
$packageSha256 = '3D77F535DF848E44225C2A8912AC844FECB23F3057732B639F3034B587496F09'
$files = @(
    @{ Path = 'conpty.dll'; Entry = 'runtimes/win-x64/native/conpty.dll'; Sha256 = 'E971856F89748DC3B458125E9AFDD79B5E9574A7C937676116D3CBBD3B71F492' }
    @{ Path = 'x64\OpenConsole.exe'; Entry = 'build/native/runtimes/x64/OpenConsole.exe'; Sha256 = 'B17E48B07EF153B420F0A6E178BACD31FB4C3390E21AE746586213FC0719A775' }
    @{ Path = 'arm64\OpenConsole.exe'; Entry = 'build/native/runtimes/arm64/OpenConsole.exe'; Sha256 = 'C04334F450B5731930B63A28AC4DA8A058367242DBCF2FB9B323EA25E5A23252' }
)
$final = Join-Path $CacheRoot $version

function Get-Problem([string]$Dir) {
    # Returns $null when every file in $Dir matches its pin and is Microsoft-signed.
    foreach ($f in $files) {
        $path = Join-Path $Dir $f.Path
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return "missing $($f.Path)" }
        $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        if ($hash -ne $f.Sha256) { return "SHA-256 mismatch for $($f.Path): $hash" }
        $sig = Get-AuthenticodeSignature -LiteralPath $path
        if ($sig.Status -ne 'Valid') { return "Authenticode status of $($f.Path) is $($sig.Status)" }
        $subject = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }
        if ($subject -notmatch '^CN=Microsoft Corporation,') { return "unexpected signer for $($f.Path): $subject" }
    }
    return $null
}

function Exit-Verified([string]$Dir) {
    Write-Output ('CONPTY=' + (Join-Path $Dir 'conpty.dll'))
    exit 0
}

if (Test-Path -LiteralPath $final) {
    $problem = Get-Problem $final
    if ($problem) {
        [Console]::Error.WriteLine("fetch-conpty: the cache $final failed verification: $problem. Delete the folder to download it again.")
        exit 3
    }
    Exit-Verified $final
}

New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
$staging = Join-Path $CacheRoot ('.staging-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
try {
    $nupkg = Join-Path $staging 'package.nupkg'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $nupkg -TimeoutSec 120
    } catch {
        [Console]::Error.WriteLine("fetch-conpty: download failed: $($_.Exception.Message)")
        exit 2
    }
    $hash = (Get-FileHash -LiteralPath $nupkg -Algorithm SHA256).Hash
    if ($hash -ne $packageSha256) {
        [Console]::Error.WriteLine("fetch-conpty: package SHA-256 mismatch: $hash")
        exit 3
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($nupkg)
    try {
        foreach ($f in $files) {
            $entry = $zip.GetEntry($f.Entry)
            if ($null -eq $entry) {
                [Console]::Error.WriteLine("fetch-conpty: the package has no $($f.Entry)")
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
    $problem = Get-Problem $staging
    if ($problem) {
        [Console]::Error.WriteLine("fetch-conpty: the downloaded files failed verification: $problem")
        exit 3
    }
    try {
        [IO.Directory]::Move($staging, $final)
    } catch {
        # Another test process finished first; use its copy if it verifies.
        if (-not (Test-Path -LiteralPath $final)) { throw }
        $problem = Get-Problem $final
        if ($problem) {
            [Console]::Error.WriteLine("fetch-conpty: the cache $final failed verification: $problem")
            exit 3
        }
    }
    Exit-Verified $final
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
}
