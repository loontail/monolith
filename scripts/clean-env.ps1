<#
.SYNOPSIS
    Run a command with the Dardanus spawn environment (docs/brief.md Appendix B).

.DESCRIPTION
    The child environment starts from the user's default environment block (what a
    fresh Explorer-launched process gets), never from this shell: a Claude Code or
    VS Code terminal exports markers that must not reach a child `claude`. Vendor,
    IDE and terminal markers and credential/provider variables are removed; TERM,
    COLORTERM, TERM_PROGRAM=Dardanus and TERM_PROGRAM_VERSION are added and, with
    -ProfileId, the dev profile's CLAUDE_CONFIG_DIR and CLAUDE_CODE_TMPDIR.

    Every real `claude` started during development goes through this script with a
    dev profile, in a throwaway working directory (brief 10.1). For `claude` the
    script also refuses shims (.cmd/.ps1), CLIs below the version gate (unless
    -AllowBelowGate) and working directories inside this repository.

.NOTES
    Usage (options first; NAME=VALUE pairs right before the command add variables):

      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1
          [-ProfileId <id>] [-WorkingDirectory <dir>] [-AllowBelowGate] [-ShowEnvironment]
          [--] [NAME=VALUE ...] <command> [<args>...]

    Options are parsed by hand: Windows PowerShell 5.1 does not honor `--` for
    scripts with a param() block when they run through -File.
    Windows PowerShell 5.1 drops empty-string arguments and does not escape embedded
    double quotes when it calls native programs; avoid both in <args>.
    Tokens and other secrets are refused as NAME=VALUE pairs (they must never appear
    on a command line, brief 9.3).

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -- claude --version

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -WorkingDirectory "$env:LOCALAPPDATA\Dardanus-dev\scratch\DARDANUS-CANARY-1" -- claude -p "Reply with DARDANUS-CANARY-1" --model haiku --max-turns 2 --max-budget-usd 0.25

.EXAMPLE
    scripts\clean-env.ps1 -- pnpm dev

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -ShowEnvironment
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\DardanusDev.psm1') -Force -DisableNameChecking

$usage = 'Usage: clean-env.ps1 [-ProfileId <id>] [-WorkingDirectory <dir>] [-AllowBelowGate] [-ShowEnvironment] [--] [NAME=VALUE ...] <command> [<args>...]'
$argv = @($args | ForEach-Object { [string]$_ })
$profileId = $null
$workingDirectory = $null
$allowBelowGate = $false
$showEnvironment = $false

$i = 0
while ($i -lt $argv.Count) {
    $a = $argv[$i]
    if ($a -eq '--') { $i++; break }
    if ($a -ieq '-ProfileId' -or $a -ieq '-WorkingDirectory') {
        if ($i + 1 -ge $argv.Count) { throw "$a needs a value. $usage" }
        if ($a -ieq '-ProfileId') { $profileId = $argv[$i + 1] } else { $workingDirectory = $argv[$i + 1] }
        $i += 2
        continue
    }
    if ($a -ieq '-AllowBelowGate') { $allowBelowGate = $true; $i++; continue }
    if ($a -ieq '-ShowEnvironment') { $showEnvironment = $true; $i++; continue }
    if ($a -ieq '-Help' -or $a -eq '-?') { Get-Help $PSCommandPath -Full; exit 0 }
    if ($a.StartsWith('-')) { throw "Unknown option '$a'. Put the command after --. $usage" }
    break
}

$assignments = New-Object 'System.Collections.Generic.List[string]'
while ($i -lt $argv.Count -and $argv[$i] -match '^[A-Za-z_][A-Za-z0-9_]*=') {
    $assignments.Add($argv[$i])
    $i++
}
$command = if ($i -lt $argv.Count) { $argv[$i] } else { $null }
$commandArgs = @()
if ($i + 1 -lt $argv.Count) { $commandArgs = @($argv[($i + 1)..($argv.Count - 1)]) }

if ($profileId) { Assert-DevProfileId $profileId }
$child = New-DardanusChildEnvironment -ProfileId $profileId -Assignments $assignments.ToArray()
Write-ProviderVariableNotice $child.Removed

if ($showEnvironment) {
    Show-DardanusChildEnvironment $child
    if (-not $command) { exit 0 }
}
if (-not $command) { throw "No command given. $usage" }

$isClaude = Test-IsClaudeCommand $command
if ($isClaude -and -not $profileId) {
    throw 'A real claude needs a dev profile: add -ProfileId <id> (brief 10.1; never the default ~/.claude).'
}
if ($profileId) { Initialize-DevProfile $profileId | Out-Null }

# From here on this process and everything it starts run with the child environment.
Set-ProcessEnvironment $child.Variables

if ($isClaude) {
    $preferred = $null
    if ($command.IndexOfAny([char[]]@('\', '/')) -ge 0) { $preferred = $command }
    $selected = Select-ClaudeExecutable -Vars $child.Variables -Preferred $preferred -AllowBelowGate:$allowBelowGate
    $exe = $selected.Path
    $cwd = if ($workingDirectory) { $workingDirectory } else { Join-Path (Get-DardanusDevRoot) 'scratch' }
    if (Test-PathInside $cwd (Get-DardanusRepoRoot)) {
        throw "Refusing to run claude inside this repository ($cwd). Use a throwaway folder under %LOCALAPPDATA%\Dardanus-dev\scratch (brief 10.1)."
    }
} else {
    $exe = Resolve-CommandOnPath $command $child.Variables
    $cwd = if ($workingDirectory) { $workingDirectory } else { (Get-Location).ProviderPath }
}

if (-not (Test-Path -LiteralPath $cwd -PathType Container)) { New-Item -ItemType Directory -Path $cwd -Force | Out-Null }
Set-Location -LiteralPath $cwd
[Environment]::CurrentDirectory = (Get-Location).ProviderPath

& $exe @commandArgs
exit $LASTEXITCODE
