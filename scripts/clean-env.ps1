<#
.SYNOPSIS
    Run a command with the Dardanus spawn environment (docs/brief.md Appendix B).

.DESCRIPTION
    The child environment starts from the user's default environment block (what a
    fresh Explorer-launched process gets), never from this shell: a Claude Code or
    VS Code terminal exports markers that must not reach a child `claude`. Vendor,
    IDE and terminal markers, credential/provider variables and DISABLE_AUTOUPDATER
    are removed; TERM, COLORTERM, TERM_PROGRAM=Dardanus, TERM_PROGRAM_VERSION and a
    dev profile's CLAUDE_CONFIG_DIR and CLAUDE_CODE_TMPDIR are added. Without
    -ProfileId the throwaway, never signed-in profile "sandbox" is used, so a claude
    started indirectly (by a tool or wrapper) never reaches the default ~/.claude.

    The child gets exactly that environment block and a correctly quoted command line;
    this shell's own environment and location are not changed. Relative paths resolve
    against the caller's current location.

    A real `claude` (brief 10.1) additionally requires -ProfileId, a real claude.exe at
    or above the version gate (shims and launchers are refused; -AllowBelowGate only for
    --version and --help) and a working directory under %LOCALAPPDATA%\Dardanus-dev\scratch
    without junctions or .claude settings files. Subcommands are allowlisted (auth status,
    agents --json, plugin validate/details/test/list, mcp list/get, doctor, purge, logs,
    stop, kill, rm); sign-in, install/update, remote-control and other hosting or cloud
    subcommands are refused. For a session the profile must be signed in with authMethod
    claude.ai in its own config folder (brief 5.3), --bare is refused (brief 3.7), and an
    inline --settings guard pins cleanupPeriodDays and blanks provider variables
    (Appendix B.5); a --settings you pass is merged into it after the same checks.

    -Harness is for a program that itself starts claude (a spike harness). It needs
    -ProfileId, performs the same gate, sign-in and guard steps, and hands the results to
    the program as DARDANUS_DEV_CLAUDE_EXE, DARDANUS_DEV_CLAUDE_SETTINGS (inline JSON for
    --settings) and DARDANUS_DEV_SCRATCH_ROOT (claude's cwd must stay under it). Any other
    non-claude command with -ProfileId is refused.

.NOTES
    Usage (options first; NAME=VALUE pairs right before the command add allowlisted
    variables, Appendix B.3):

      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1
          [-ProfileId <id>] [-Harness] [-WorkingDirectory <dir>] [-AllowBelowGate]
          [-ShowEnvironment] [--] [NAME=VALUE ...] <command> [<args>...]

    Options are parsed by hand: Windows PowerShell 5.1 does not honor `--` for
    scripts with a param() block when they run through -File.
    powershell.exe -File itself still rewrites some arguments before this script sees
    them (for example `-name:value` tokens and embedded double quotes); keep such text
    out of <args>, or call the script in-session with & .\scripts\clean-env.ps1.
    Arguments for .cmd/.bat targets must not contain cmd.exe metacharacters.

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -- claude --version

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -WorkingDirectory "$env:LOCALAPPDATA\Dardanus-dev\scratch\DARDANUS-CANARY-1" -- claude -p "Reply with DARDANUS-CANARY-1" --model haiku --max-turns 2 --max-budget-usd 0.25

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -Harness -- cargo run --manifest-path spikes\pty-probe\Cargo.toml

.EXAMPLE
    scripts\clean-env.ps1 -- pnpm dev
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\DardanusDev.psm1') -Force -DisableNameChecking

$usage = 'Usage: clean-env.ps1 [-ProfileId <id>] [-Harness] [-WorkingDirectory <dir>] [-AllowBelowGate] [-ShowEnvironment] [--] [NAME=VALUE ...] <command> [<args>...]'
$argv = @($args | ForEach-Object { [string]$_ })
$profileId = $null
$workingDirectory = $null
$allowBelowGate = $false
$showEnvironment = $false
$harness = $false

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
    if ($a -ieq '-Harness') { $harness = $true; $i++; continue }
    if ($a -ieq '-Help' -or $a -eq '-?') { Get-Help $PSCommandPath -Full; exit 0 }
    if ($a.StartsWith('-')) { throw "Unknown option '$a'. Put the command after --. $usage" }
    break
}

$assignments = New-Object 'System.Collections.Generic.List[string]'
while ($i -lt $argv.Count -and $argv[$i] -match '^[A-Za-z_][A-Za-z0-9_]*=') {
    $assignments.Add($argv[$i])
    $i++
}
$command = $null
if ($i -lt $argv.Count) { $command = $argv[$i] }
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

$callerDirectory = (Get-Location).ProviderPath
function Resolve-FromCaller([string]$Path) { return [IO.Path]::GetFullPath([IO.Path]::Combine($callerDirectory, $Path)) }

$isClaude = Test-IsClaudeCommand $command
if ($isClaude -and -not $profileId) {
    throw 'A real claude needs a dev profile: add -ProfileId <id> (brief 10.1; never the default ~/.claude).'
}
if ($harness -and (-not $profileId -or $isClaude)) {
    throw '-Harness needs -ProfileId and a program that starts claude itself (not claude).'
}
if ($profileId -and -not $isClaude -and -not $harness) {
    throw '-ProfileId with a program other than claude needs -Harness, so the claude it starts gets the gate, sign-in and guard checks. Without -ProfileId the sandbox profile is used.'
}
$paths = Initialize-DevProfile $child.ProfileId
$scratchRoot = Join-Path (Get-DardanusDevRoot) 'scratch'

if ($isClaude) {
    $kind = Get-ClaudeInvocationKind $commandArgs
    if ($kind -eq 'refused') {
        throw "Refusing 'claude $($commandArgs[0])': sign-in, install/update, remote-control and other hosting or cloud subcommands are run by the user, or through a harness (brief 0.3, 0.4)."
    }
    if ($allowBelowGate -and $kind -ne 'info') {
        throw '-AllowBelowGate is only for --version and --help; sessions and subcommands need a CLI at or above the gate.'
    }
    $cwd = if ($workingDirectory) { Resolve-FromCaller $workingDirectory } else { Join-Path $scratchRoot 'DARDANUS-CANARY-0' }
    Assert-ScratchWorkingDirectory $cwd
    if (-not (Test-Path -LiteralPath $cwd -PathType Container)) { New-Item -ItemType Directory -Path $cwd -Force | Out-Null }
    $preferred = $null
    if ($command.IndexOfAny([char[]]@('\', '/')) -ge 0) { $preferred = $command }
    $selected = Select-ClaudeExecutable -Environment $child.Variables -Preferred $preferred -AllowBelowGate:$allowBelowGate -WorkingDirectory $cwd -BaseDirectory $callerDirectory
    $exe = $selected.Path
    if ($kind -eq 'session') {
        if (Test-BareFlag $commandArgs) { throw 'Refusing --bare: bare mode never uses the subscription login (brief 3.7).' }
        Assert-NoProjectSettings $cwd
        $split = Split-SettingsArgument $commandArgs $callerDirectory
        $guardJson = New-DevSettingsGuardJson $split.Settings
        Assert-DevProfileSignedIn -Exe $exe -Environment $child.Variables -Paths $paths -WorkingDirectory $cwd
        $commandArgs = @('--settings', $guardJson) + @($split.Rest)
    }
} else {
    $exe = Resolve-CommandOnPath $command $child.Variables $callerDirectory
    if (@('.cmd', '.bat') -contains [IO.Path]::GetExtension($exe).ToLowerInvariant()) { Assert-BatchSafeArguments $commandArgs }
    $cwd = if ($workingDirectory) { Resolve-FromCaller $workingDirectory } else { $callerDirectory }
    if (-not (Test-Path -LiteralPath $cwd -PathType Container)) { New-Item -ItemType Directory -Path $cwd -Force | Out-Null }
    if ($harness) {
        Assert-ScratchWorkingDirectory $scratchRoot
        if (-not (Test-Path -LiteralPath $scratchRoot -PathType Container)) { New-Item -ItemType Directory -Path $scratchRoot -Force | Out-Null }
        $selected = Select-ClaudeExecutable -Environment $child.Variables -WorkingDirectory $scratchRoot
        Assert-DevProfileSignedIn -Exe $selected.Path -Environment $child.Variables -Paths $paths -WorkingDirectory $scratchRoot
        $child.Variables['DARDANUS_DEV_CLAUDE_EXE'] = $selected.Path
        $child.Variables['DARDANUS_DEV_CLAUDE_SETTINGS'] = New-DevSettingsGuardJson $null
        $child.Variables['DARDANUS_DEV_SCRATCH_ROOT'] = $scratchRoot
    }
}

$exitCode = Invoke-ChildProcess -FilePath $exe -Arguments $commandArgs -Environment $child.Variables -WorkingDirectory $cwd
exit $exitCode
