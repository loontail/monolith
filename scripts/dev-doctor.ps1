<#
.SYNOPSIS
    Check the Dardanus development environment (brief B1) and the user checkpoint U1.

.DESCRIPTION
    Prints one line per item with OK / MISSING / WARN:
      - toolchain: rustc (>= 1.91, host x86_64-pc-windows-msvc), cargo, MSVC Build Tools,
        Node (LTS), pnpm, git, gitleaks, cargo-deny, WebView2 Runtime;
      - Claude Code: every install found (PATH order, the npm package, the native install)
        with its version; exactly one install at or above the version gate expected;
      - dev profiles (default spike-a and spike-b): signed in with authMethod claude.ai in
        their own config folder (read through `claude auth status` with the clean spawn
        environment; nothing else from its output is printed).
    No model calls are made. Exit code 1 when a required item is missing.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\dev-doctor.ps1 [<profile id> ...]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\DardanusDev.psm1') -Force -DisableNameChecking

$profiles = @($args | ForEach-Object { [string]$_ })
if ($profiles.Count -eq 0) { $profiles = @('spike-a', 'spike-b') }
$failed = $false
function Report([string]$State, [string]$Item, [string]$Detail) {
    $color = switch ($State) { 'OK' { 'Green' } 'WARN' { 'Yellow' } default { 'Red' } }
    Write-Host ('{0,-8} {1,-22} {2}' -f $State, $Item, $Detail) -ForegroundColor $color
    if ($State -eq 'MISSING' -or $State -eq 'FAIL') { $script:failed = $true }
}
function Get-ToolVersion([string]$Name, [string[]]$VersionArgs) {
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { return $null }
    $ErrorActionPreference = 'Continue'
    return ((& $cmd.Source @VersionArgs 2>&1 | Out-String).Trim() -split "`r?`n")[0]
}

# Toolchain
$rustc = Get-ToolVersion 'rustc' @('-vV')
if ($rustc) {
    $full = (& rustc -vV | Out-String)
    $ver = if ($full -match 'release: (\d+\.\d+\.\d+)') { [version]$Matches[1] } else { [version]'0.0.0' }
    $hostOk = $full -match 'host: x86_64-pc-windows-msvc'
    if ($ver -ge [version]'1.91.0' -and $hostOk) { Report 'OK' 'rustc' "$ver (x86_64-pc-windows-msvc)" } else { Report 'FAIL' 'rustc' "$ver; need >= 1.91 and host x86_64-pc-windows-msvc" }
} else { Report 'MISSING' 'rustc' 'install rustup (stable, MSVC host)' }
$cargo = Get-ToolVersion 'cargo' @('--version'); if ($cargo) { Report 'OK' 'cargo' $cargo } else { Report 'MISSING' 'cargo' '' }
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vc = if (Test-Path $vswhere) { & $vswhere -all -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1 } else { $null }
if ($vc) { Report 'OK' 'MSVC Build Tools' 'VC x86/x64 tools present' } else { Report 'MISSING' 'MSVC Build Tools' 'install "Desktop development with C++"' }
$node = Get-ToolVersion 'node' @('--version')
if ($node) {
    $lts = (& node -p "process.release.lts || ''" | Out-String).Trim()
    if ($lts) { Report 'OK' 'node' "$node (LTS $lts)" } else { Report 'WARN' 'node' "$node is not an LTS release" }
} else { Report 'MISSING' 'node' 'install Node LTS' }
foreach ($t in @(@('pnpm', '--version'), @('git', '--version'), @('gitleaks', 'version'))) {
    $v = Get-ToolVersion $t[0] @($t[1])
    if ($v) { Report 'OK' $t[0] $v } else { Report 'MISSING' $t[0] '' }
}
$deny = $null
if (Get-Command cargo -ErrorAction SilentlyContinue) {
    $ErrorActionPreference = 'Continue'
    $deny = (& cargo deny --version 2>$null | Out-String).Trim()
    $ErrorActionPreference = 'Stop'
}
if ($deny) { Report 'OK' 'cargo-deny' $deny } else { Report 'MISSING' 'cargo-deny' 'cargo install --locked cargo-deny' }
$wv = $null
foreach ($key in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}')) {
    if (-not $wv) { try { $wv = Get-ItemPropertyValue -Path $key -Name 'pv' -ErrorAction Stop } catch { $wv = $null } }
}
if ($wv) { Report 'OK' 'WebView2 Runtime' $wv } else { Report 'MISSING' 'WebView2 Runtime' '' }

# Claude Code installs (versions read with the clean environment of the sandbox profile)
$child = New-DardanusChildEnvironment
Initialize-DevProfile $child.ProfileId | Out-Null
$scratch = Join-Path (Get-DardanusDevRoot) 'scratch'
if (-not (Test-Path -LiteralPath $scratch)) { New-Item -ItemType Directory -Path $scratch -Force | Out-Null }
$installs = @(Get-ClaudeInstallCandidates $child.Variables)
$atGate = @()
foreach ($exe in $installs) {
    if (Test-ClaudeLauncher $exe) { Report 'WARN' 'claude install' ('{0} (launcher or shim, not run)' -f $exe); continue }
    try { $v = Get-ClaudeVersion -Exe $exe -Environment $child.Variables -WorkingDirectory $scratch } catch { $v = $null }
    $state = if ($v -and $v -ge (Get-GateVersion)) { 'OK' } else { 'WARN' }
    if ($state -eq 'OK') { $atGate += $exe }
    Report $state 'claude install' ('{0} ({1})' -f $exe, $(if ($v) { $v } else { 'unreadable' }))
}
if ($installs.Count -eq 0) { Report 'MISSING' 'claude' 'no claude.exe found' }
elseif ($atGate.Count -eq 0) { Report 'FAIL' 'claude gate' ('no install at or above {0}' -f (Get-GateVersion)) }
elseif ($installs.Count -gt 1) { Report 'WARN' 'claude installs' ('{0} installs found; keep one (U1)' -f $installs.Count) }
else { Report 'OK' 'claude gate' ('one install at or above {0}' -f (Get-GateVersion)) }

# Dev profiles
if ($atGate.Count -gt 0) {
    foreach ($p in $profiles) {
        try {
            $paths = Get-DevProfilePaths $p
            if (-not (Test-Path -LiteralPath $paths.ConfigDir)) { Report 'MISSING' "profile $p" ("not created; run scripts\login-profile.ps1 $p"); continue }
            $env2 = New-DardanusChildEnvironment -ProfileId $p
            Assert-DevProfileSignedIn -Exe $atGate[0] -Environment $env2.Variables -Paths $paths -WorkingDirectory $scratch
            Report 'OK' "profile $p" 'signed in (authMethod claude.ai, own config folder)'
        } catch {
            Report 'FAIL' "profile $p" $_.Exception.Message
        }
    }
}

if ($failed) { exit 1 }
exit 0
