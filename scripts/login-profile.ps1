<#
.SYNOPSIS
    Sign a Dardanus dev profile in to Claude Code. Run it yourself, in your own PowerShell window.

.DESCRIPTION
    Creates %LOCALAPPDATA%\Dardanus-dev\profiles\<id>\ (protected DACL; claude\ and tmp\),
    writes the profile's settings.json (cleanupPeriodDays 3650) when it is missing, builds
    the clean spawn environment (docs/brief.md Appendix B) with
    CLAUDE_CONFIG_DIR=...\profiles\<id>\claude and CLAUDE_CODE_TMPDIR=...\profiles\<id>\tmp,
    and starts the real claude.exe (at or above the version gate) in a scratch folder so
    you can sign in with Claude Code's own flow. Afterwards it shows `claude auth status`
    for the profile.

    Nothing is recorded or parsed: the sign-in happens entirely inside Claude Code in this
    window. The script needs an interactive console, refuses to run inside a Claude Code
    session and asks you to type the profile id before it starts. These checks stop
    accidental runs from an agent's or harness's shell; they are no barrier against a
    same-user process that deliberately hosts a pseudo console. The rule that counts is
    the agent rule (brief 0.2, 0.4, 10.1): agents never run this script or /login.

.NOTES
    Usage:
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\login-profile.ps1 <id> [-Claude <path to claude.exe>]

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\login-profile.ps1 spike-a
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\DardanusDev.psm1') -Force -DisableNameChecking

$usage = 'Usage: login-profile.ps1 <id> [-Claude <path to claude.exe>]'
$argv = @($args | ForEach-Object { [string]$_ })
$profileId = $null
$claude = $null
$i = 0
while ($i -lt $argv.Count) {
    $a = $argv[$i]
    if ($a -ieq '-Claude') {
        if ($i + 1 -ge $argv.Count) { throw "-Claude needs a path. $usage" }
        $claude = $argv[$i + 1]
        $i += 2
        continue
    }
    if ($a -ieq '-Help' -or $a -eq '-?') { Get-Help $PSCommandPath -Full; exit 0 }
    if ($a.StartsWith('-')) { throw "Unknown option '$a'. $usage" }
    if ($profileId) { throw "Unexpected argument '$a'. $usage" }
    $profileId = $a
    $i++
}
if (-not $profileId) { throw "Missing profile id. $usage" }
Assert-DevProfileId $profileId
if ($profileId -ceq (Get-SandboxProfileId)) { throw "'$profileId' is reserved for indirect runs; pick another id." }

# Sign-in needs a human at an interactive console (brief 0.4). These checks catch
# accidental runs from an agent's shell; they are not a security boundary.
if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
    throw 'Run this script yourself in an interactive PowerShell window.'
}
if ($env:CLAUDECODE -or $env:CLAUDE_CODE_CHILD_SESSION) {
    throw 'This shell belongs to a Claude Code session. Open your own PowerShell window and run the script there.'
}

$paths = Initialize-DevProfile $profileId
$child = New-DardanusChildEnvironment -ProfileId $profileId
Write-ProviderVariableNotice $child.Removed

$cwd = Join-Path (Get-DardanusDevRoot) ('scratch\login-' + $profileId)
Assert-ScratchWorkingDirectory $cwd
if (-not (Test-Path -LiteralPath $cwd -PathType Container)) { New-Item -ItemType Directory -Path $cwd -Force | Out-Null }
$selected = Select-ClaudeExecutable -Environment $child.Variables -Preferred $claude -WorkingDirectory $cwd

Write-Host ''
Write-Host ("Dardanus dev profile '{0}'" -f $profileId) -ForegroundColor Cyan
Write-Host ('  CLAUDE_CONFIG_DIR = {0}' -f $paths.ConfigDir)
Write-Host ('  claude            = {0} ({1})' -f $selected.Path, $selected.Version)
Write-Host ('  working folder    = {0}' -f $cwd)
Write-Host ''
Write-Host 'Claude Code starts next. In it:'
Write-Host '  1. Finish the first-run screens (theme, trust for this scratch folder).'
Write-Host '  2. Sign in with your Claude account (subscription). If no sign-in screen appears, type /login.'
Write-Host '  3. When Claude Code says you are signed in, type /exit.'
Write-Host ''
$typed = Read-Host ("Type the profile id ({0}) to start, or anything else to cancel" -f $profileId)
if ($typed -cne $profileId) {
    Write-Host 'Cancelled.'
    exit 1
}

$claudeExit = Invoke-ChildProcess -FilePath $selected.Path -Environment $child.Variables -WorkingDirectory $cwd

Write-Host ''
Write-Host 'Sign-in status of this profile (expect authMethod claude.ai and this configDirectory):' -ForegroundColor Cyan
$null = Invoke-ChildProcess -FilePath $selected.Path -Arguments @('auth', 'status') -Environment $child.Variables -WorkingDirectory $cwd
Write-Host ''
Write-Host ('Done (claude exited with {0}). You can close this window.' -f $claudeExit)
