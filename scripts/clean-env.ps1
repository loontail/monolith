<#
.SYNOPSIS
    Run a command with the Monolith spawn environment (docs/brief.md Appendix B).

.DESCRIPTION
    The child environment starts from the user's default environment block (what a
    fresh Explorer-launched process gets), never from this shell: a Claude Code or
    VS Code terminal exports markers that must not reach a child `claude`. Vendor,
    IDE and terminal markers, credential/provider variables and DISABLE_AUTOUPDATER
    are removed; TERM, COLORTERM, TERM_PROGRAM=Monolith, TERM_PROGRAM_VERSION and a
    dev profile's CLAUDE_CONFIG_DIR and CLAUDE_CODE_TMPDIR are added. Without
    -ProfileId the throwaway, never signed-in profile "sandbox" is used, so a claude
    started indirectly (by a tool or wrapper) never reaches the default ~/.claude.

    The child gets exactly that environment block and a correctly quoted command line;
    this shell's own environment and location are not changed. Relative paths resolve
    against the caller's current location.

    A real `claude` (brief 10.1) additionally requires -ProfileId, a real claude.exe at
    or above the version gate (shims and launchers are refused; -AllowBelowGate only for
    --version and --help) and a working directory under %LOCALAPPDATA%\Monolith-dev\scratch
    without junctions or .claude settings files. Subcommands are allowlisted (auth status,
    agents --json, plugin validate/details/test/list, mcp list/get, doctor, purge, logs,
    stop, kill, rm); sign-in, install/update, remote-control and other hosting or cloud
    subcommands are refused. For a session the profile must be signed in with authMethod
    claude.ai in its own config folder (brief 5.3), --bare is refused (brief 3.7), and an
    inline --settings guard pins cleanupPeriodDays and blanks provider variables
    (Appendix B.5); a --settings you pass is merged into it after the same checks.

    -Harness is for a program that itself starts claude (a spike harness). It needs
    -ProfileId, performs the same gate, sign-in and guard steps, and hands the results to
    the program as MONOLITH_DEV_CLAUDE_EXE, MONOLITH_DEV_CLAUDE_SETTINGS (inline JSON for
    --settings) and MONOLITH_DEV_SCRATCH_ROOT (claude's cwd must stay under it). Any other
    non-claude command with -ProfileId is refused. These three names are never taken from
    the user's environment.

    MONOLITH_DEV_CLAUDE_EXE=<path> before the command (not on the Appendix B.3 allowlist)
    makes a debug build of the dev app run its sessions with fake-claude instead of the
    installed CLI. The path resolves against the caller's location and must be the
    workspace-built fake-claude: a regular file named fake-claude.exe directly in
    <repo>\target\debug or <repo>\target\release (or CARGO_TARGET_DIR\debug|release),
    without symbolic links or junctions, hard-linked only inside that target folder and
    smaller than a real claude.exe; anything else (a real claude install, a launcher) is
    refused. The child gets the full path. It cannot be combined with -Harness, -ProfileId
    or a claude command.

    FAKE_CLAUDE_<NAME>=value assignments (fake-claude's knobs, crates/fake-claude) are
    accepted only together with such a checked MONOLITH_DEV_CLAUDE_EXE, so they reach only
    the dev app with the workspace-built fake-claude (its debug build passes them on to
    fake-claude); without it they are refused. FAKE_CLAUDE_* names in the user's
    environment are never passed on.

    MONOLITH_DEV_GIT_TOOLS=<folder> makes a debug build of the dev app take the programs beside
    git (Git Credential Manager, gh, glab, SSH, GPG) from the workspace-built stand-ins
    (crates/fake-git-tools) in <repo>\target\debug or <repo>\target\release and from nowhere
    else, and keep the user's git settings out (its global ones are
    <MONOLITH_HOME>\dev-gitconfig). Without it a debug build never starts the real Git
    Credential Manager. It cannot be combined with -Harness, -ProfileId or a claude command.

.NOTES
    Usage (options first; NAME=VALUE pairs right before the command add allowlisted
    variables, Appendix B.3, or the checked MONOLITH_DEV_CLAUDE_EXE, FAKE_CLAUDE_* knobs and
    MONOLITH_DEV_GIT_TOOLS):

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
    scripts\clean-env.ps1 -ProfileId spike-a -WorkingDirectory "$env:LOCALAPPDATA\Monolith-dev\scratch\MONOLITH-CANARY-1" -- claude -p "Reply with MONOLITH-CANARY-1" --model haiku --max-turns 2 --max-budget-usd 0.25

.EXAMPLE
    scripts\clean-env.ps1 -ProfileId spike-a -Harness -- cargo run --manifest-path spikes\pty-probe\Cargo.toml

.EXAMPLE
    scripts\clean-env.ps1 -- pnpm dev

.EXAMPLE
    scripts\clean-env.ps1 -- MONOLITH_DEV_CLAUDE_EXE=target\debug\fake-claude.exe pnpm dev

.EXAMPLE
    scripts\clean-env.ps1 -- MONOLITH_DEV_CLAUDE_EXE=target\debug\fake-claude.exe FAKE_CLAUDE_EXTENSIONS=rich FAKE_CLAUDE_MCP=mixed pnpm dev

.EXAMPLE
    scripts\clean-env.ps1 -- MONOLITH_DEV_CLAUDE_EXE=target\debug\fake-claude.exe MONOLITH_DEV_GIT_TOOLS=target\debug pnpm dev
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
Import-Module (Join-Path $PSScriptRoot 'lib\MonolithDev.psm1') -Force -DisableNameChecking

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
$fakeClaudeValue = $null
$gitToolsValue = $null
while ($i -lt $argv.Count -and $argv[$i] -match '^[A-Za-z_][A-Za-z0-9_]*=') {
    $eq = $argv[$i].IndexOf('=')
    if ($argv[$i].Substring(0, $eq) -ieq 'MONOLITH_DEV_CLAUDE_EXE') {
        if ($null -ne $fakeClaudeValue) { throw 'Pass MONOLITH_DEV_CLAUDE_EXE at most once.' }
        $fakeClaudeValue = $argv[$i].Substring($eq + 1)
    } elseif ($argv[$i].Substring(0, $eq) -ieq 'MONOLITH_DEV_GIT_TOOLS') {
        if ($null -ne $gitToolsValue) { throw 'Pass MONOLITH_DEV_GIT_TOOLS at most once.' }
        $gitToolsValue = $argv[$i].Substring($eq + 1)
    } else {
        $assignments.Add($argv[$i])
    }
    $i++
}
$command = $null
if ($i -lt $argv.Count) { $command = $argv[$i] }
$commandArgs = @()
if ($i + 1 -lt $argv.Count) { $commandArgs = @($argv[($i + 1)..($argv.Count - 1)]) }

$callerDirectory = (Get-Location).ProviderPath
$fakeClaude = $null
if ($null -ne $fakeClaudeValue) {
    # Dev app with fake-claude only: the harness hands over the real CLI itself, and a
    # real claude or a dev profile has nothing to do with a fake run.
    if ($harness) { throw 'MONOLITH_DEV_CLAUDE_EXE cannot be combined with -Harness: the harness sets it to the real CLI after the gate and sign-in checks.' }
    if ($profileId) { throw 'MONOLITH_DEV_CLAUDE_EXE is for the dev app with fake-claude in the sandbox profile; drop -ProfileId.' }
    if ($command -and (Test-IsClaudeCommand $command)) { throw 'MONOLITH_DEV_CLAUDE_EXE is for the dev app (pnpm dev), not for claude.' }
    $fakeClaude = Resolve-DevFakeClaudeExe -Path $fakeClaudeValue -BaseDirectory $callerDirectory
}
$gitTools = $null
if ($null -ne $gitToolsValue) {
    if ($harness -or $profileId -or ($command -and (Test-IsClaudeCommand $command))) {
        throw 'MONOLITH_DEV_GIT_TOOLS is for the dev app (pnpm dev) in the sandbox profile.'
    }
    $gitTools = Resolve-DevGitToolsFolder -Path $gitToolsValue -BaseDirectory $callerDirectory
}
# FAKE_CLAUDE_* knobs only next to the checked fake-claude above (so never with -Harness,
# -ProfileId or a claude command, which that check already refuses).
$split = Split-FakeClaudeKnobs -Assignments $assignments.ToArray() -FakeClaudeAccepted:([bool]$fakeClaude)

if ($profileId) { Assert-DevProfileId $profileId }
$child = New-MonolithChildEnvironment -ProfileId $profileId -Assignments $split.Assignments
if ($fakeClaude) { $child.Variables['MONOLITH_DEV_CLAUDE_EXE'] = $fakeClaude }
if ($gitTools) { $child.Variables['MONOLITH_DEV_GIT_TOOLS'] = $gitTools }
foreach ($knob in $split.Knobs.Keys) { $child.Variables[$knob] = $split.Knobs[$knob] }
Write-ProviderVariableNotice $child.Removed

if ($showEnvironment) {
    Show-MonolithChildEnvironment $child
    if (-not $command) { exit 0 }
}
if (-not $command) { throw "No command given. $usage" }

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
$scratchRoot = Join-Path (Get-MonolithDevRoot) 'scratch'

if ($isClaude) {
    $kind = Get-ClaudeInvocationKind $commandArgs
    if ($kind -eq 'refused') {
        throw "Refusing 'claude $($commandArgs[0])': sign-in, install/update, remote-control and other hosting or cloud subcommands are run by the user, or through a harness (brief 0.3, 0.4)."
    }
    if ($allowBelowGate -and $kind -ne 'info') {
        throw '-AllowBelowGate is only for --version and --help; sessions and subcommands need a CLI at or above the gate.'
    }
    $cwd = if ($workingDirectory) { Resolve-FromCaller $workingDirectory } else { Join-Path $scratchRoot 'MONOLITH-CANARY-0' }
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
        $child.Variables['MONOLITH_DEV_CLAUDE_EXE'] = $selected.Path
        $child.Variables['MONOLITH_DEV_CLAUDE_SETTINGS'] = New-DevSettingsGuardJson $null
        $child.Variables['MONOLITH_DEV_SCRATCH_ROOT'] = $scratchRoot
    }
}

$exitCode = Invoke-ChildProcess -FilePath $exe -Arguments $commandArgs -Environment $child.Variables -WorkingDirectory $cwd
exit $exitCode
