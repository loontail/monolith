# Pinned files of the bundled ConPTY: the NuGet package
# Microsoft.Windows.Console.ConPTY (MIT) and the files Monolith takes from it.
#
# Shared by scripts\fetch-conpty.ps1 (download and cache verification) and
# scripts\prepare-native.ps1 (re-hash after every copy). When the package version changes,
# update every value here and re-run the ConPTY tests in crates/monolith-pty.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.

Set-StrictMode -Version 3.0

$script:Version = '1.25.261109001'
$script:PackageSha256 = '3D77F535DF848E44225C2A8912AC844FECB23F3057732B639F3034B587496F09'

# Path: where the file sits in the cache (<CacheRoot>\<Version>\). conpty.dll (win-x64) and
# the two OpenConsole.exe builds use the layout Monolith ships next to monolith.exe; the
# win-arm64 conpty.dll is kept apart and staged as conpty.dll only for arm64 builds.
# Optional: x64 builds do not need it, so an offline run may leave it missing.
$script:Files = @(
    [pscustomobject]@{ Path = 'conpty.dll'; Entry = 'runtimes/win-x64/native/conpty.dll'; Sha256 = 'E971856F89748DC3B458125E9AFDD79B5E9574A7C937676116D3CBBD3B71F492'; Optional = $false }
    [pscustomobject]@{ Path = 'x64\OpenConsole.exe'; Entry = 'build/native/runtimes/x64/OpenConsole.exe'; Sha256 = 'B17E48B07EF153B420F0A6E178BACD31FB4C3390E21AE746586213FC0719A775'; Optional = $false }
    [pscustomobject]@{ Path = 'arm64\OpenConsole.exe'; Entry = 'build/native/runtimes/arm64/OpenConsole.exe'; Sha256 = 'C04334F450B5731930B63A28AC4DA8A058367242DBCF2FB9B323EA25E5A23252'; Optional = $false }
    [pscustomobject]@{ Path = 'win-arm64\conpty.dll'; Entry = 'runtimes/win-arm64/native/conpty.dll'; Sha256 = '3608CEF830A1C4FBBF3981594AD3F64EBE2DF6DB98FE43A48A4CA7D2875D8959'; Optional = $true }
)

function Get-ConptyPins {
    # Version, Url and PackageSha256 of the package, and Files (Path, Entry, Sha256, Optional).
    $url = 'https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/{0}/microsoft.windows.console.conpty.{0}.nupkg' -f $script:Version
    return [pscustomobject]@{
        Version       = $script:Version
        Url           = $url
        PackageSha256 = $script:PackageSha256
        Files         = $script:Files
    }
}

function Get-ConptyPin([string]$Path) {
    # The pin of one cache path, e.g. 'win-arm64\conpty.dll'.
    foreach ($f in $script:Files) {
        if ($f.Path -eq $Path) { return $f }
    }
    throw "No ConPTY pin for '$Path'."
}

Export-ModuleMember -Function Get-ConptyPins, Get-ConptyPin
