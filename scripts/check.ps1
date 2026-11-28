<#
.SYNOPSIS
    The Monolith quality gate. CI runs this same script.

.DESCRIPTION
    Runs these steps in order, prints one PASS/FAIL/SKIP/WARN line per step with its time and
    a summary at the end. A failing step does not stop the run; the exit code is 1 when
    any step failed, 2 on a usage error.

      fmt              cargo fmt --all --check
      clippy           cargo clippy --workspace --all-targets -- -D warnings
      cargo-test       builds the viewer pages (pnpm -C apps/desktop/src-viewers build), then
                       cargo test --workspace, so the desktop tests check this source's pages
      deny             cargo deny check (deny.toml: licenses, advisories, bans, sources)
      lint             pnpm -C apps/desktop lint
      svelte-check     pnpm -C apps/desktop check
      js-test          pnpm -C apps/desktop test
      script-test      node --test scripts/*.test.mjs (the gate's own helpers)
      npm-licenses     node scripts/check-npm-licenses.mjs: pnpm -r licenses list --prod
                       --json for every workspace project against deny.toml's allow list
      gitleaks         gitleaks git --redact --no-banner over the whole history (.gitleaks.toml)
      scan-sensitive   scripts/scan-sensitive.ps1 over the tracked files
      cli-drift        node scripts/cli-strings.mjs --check: reads the installed claude.exe's
                       embedded JavaScript (never runs it); WARN when no fixtures/claude/<version>
                       folder exists for its version, FAIL when that folder's cli-strings.json
                       differs from the binary, SKIP without a binary
      plugin-validate  claude plugin validate --strict --json on plugins/claude-bridge,
                       only when that template exists and an at-gate Claude CLI is found
                       with the clean environment and the sandbox profile; otherwise SKIP.
                       Never starts a session.

    A pnpm step whose package script does not exist fails. A missing tool fails its step
    (gitleaks included). The advisory database is always fetched; offline, the deny step
    fails. PATH entries from the registry are appended first, so tools installed after
    this shell started are found; entries this process already has keep precedence.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check.ps1
               [-Only <steps>] [-Skip <steps>] [-Fast] [-List]

    <steps> is a comma- or space-separated list of step names. -Fast skips cargo-test,
    deny, js-test and script-test. -List prints the steps and exits. Options are parsed
    by hand: Windows PowerShell 5.1 does not honor `--` for scripts with a param() block
    when they run through -File (see scripts/clean-env.ps1).
    Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$repo = Split-Path -Parent $PSScriptRoot
$usage = 'Usage: check.ps1 [-Only <steps>] [-Skip <steps>] [-Fast] [-List]'

# --- steps -------------------------------------------------------------------------------

$steps = @(
    [pscustomobject]@{ Name = 'fmt'; InFast = $true; Command = 'cargo fmt --all --check' }
    [pscustomobject]@{ Name = 'clippy'; InFast = $true; Command = 'cargo clippy --workspace --all-targets -- -D warnings' }
    [pscustomobject]@{ Name = 'cargo-test'; InFast = $false; Command = 'pnpm -C apps/desktop/src-viewers build; cargo test --workspace' }
    [pscustomobject]@{ Name = 'deny'; InFast = $false; Command = 'cargo deny check' }
    [pscustomobject]@{ Name = 'lint'; InFast = $true; Command = 'pnpm -C apps/desktop lint' }
    [pscustomobject]@{ Name = 'svelte-check'; InFast = $true; Command = 'pnpm -C apps/desktop check' }
    [pscustomobject]@{ Name = 'js-test'; InFast = $false; Command = 'pnpm -C apps/desktop test' }
    [pscustomobject]@{ Name = 'script-test'; InFast = $false; Command = 'node --test scripts/*.test.mjs' }
    [pscustomobject]@{ Name = 'npm-licenses'; InFast = $true; Command = 'node scripts/check-npm-licenses.mjs' }
    [pscustomobject]@{ Name = 'gitleaks'; InFast = $true; Command = 'gitleaks git --redact --no-banner --config .gitleaks.toml .' }
    [pscustomobject]@{ Name = 'scan-sensitive'; InFast = $true; Command = 'scripts/scan-sensitive.ps1' }
    [pscustomobject]@{ Name = 'cli-drift'; InFast = $true; Command = 'node scripts/cli-strings.mjs --check' }
    [pscustomobject]@{ Name = 'plugin-validate'; InFast = $true; Command = 'claude plugin validate plugins/claude-bridge --strict --json' }
)
$stepNames = @($steps | ForEach-Object { $_.Name })

# --- options -----------------------------------------------------------------------------

function Exit-Usage([string]$Message) {
    [Console]::Error.WriteLine($Message)
    [Console]::Error.WriteLine($usage)
    [Console]::Error.WriteLine(('Steps: {0}' -f ($stepNames -join ', ')))
    exit 2
}

$argv = @($args | ForEach-Object { [string]$_ })
$only = New-Object 'System.Collections.Generic.List[string]'
$skip = New-Object 'System.Collections.Generic.List[string]'
$fast = $false
$listOnly = $false
$i = 0
while ($i -lt $argv.Count) {
    $a = $argv[$i]
    if ($a -eq '--') { $i++; continue }
    if ($a -ieq '-Only' -or $a -ieq '-Skip') {
        $isOnly = $a -ieq '-Only'
        $i++
        $count = 0
        while ($i -lt $argv.Count -and -not $argv[$i].StartsWith('-')) {
            foreach ($name in ($argv[$i] -split '[,\s]+')) {
                if (-not $name) { continue }
                if ($stepNames -notcontains $name) { Exit-Usage "Unknown step '$name'." }
                if ($isOnly) { $only.Add($name.ToLowerInvariant()) } else { $skip.Add($name.ToLowerInvariant()) }
                $count++
            }
            $i++
        }
        if ($count -eq 0) { Exit-Usage "$a needs one or more step names." }
        continue
    }
    if ($a -ieq '-Fast') { $fast = $true; $i++; continue }
    if ($a -ieq '-List') { $listOnly = $true; $i++; continue }
    if ($a -ieq '-Help' -or $a -eq '-?') { Get-Help $PSCommandPath -Full; exit 0 }
    Exit-Usage "Unknown argument '$a'."
}

if ($listOnly) {
    foreach ($step in $steps) {
        $tag = if ($step.InFast) { '' } else { '  (skipped by -Fast)' }
        '{0,-16} {1}{2}' -f $step.Name, $step.Command, $tag
    }
    exit 0
}

# --- helpers -----------------------------------------------------------------------------

function Update-PathFromRegistry {
    # Appends the machine and user PATH from the registry to this process's PATH, without
    # duplicates: tools installed after this shell started (winget's gitleaks) are found,
    # and entries this process already has (CI's GITHUB_PATH tools) keep precedence.
    $entries = New-Object 'System.Collections.Generic.List[string]'
    $seen = @{}
    $sources = @($env:Path, [Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'))
    foreach ($source in $sources) {
        if (-not $source) { continue }
        foreach ($entry in ($source -split ';')) {
            $e = $entry.Trim()
            if (-not $e) { continue }
            $key = $e.TrimEnd([char]'\').ToLowerInvariant()
            if ($seen.ContainsKey($key)) { continue }
            $seen[$key] = $true
            $entries.Add($e)
        }
    }
    $env:Path = $entries -join ';'
}

function New-Result([string]$Status, [string]$Detail = '') {
    return [pscustomobject]@{ Status = $Status; Detail = $Detail }
}

function Resolve-Tool([string]$Name) {
    # Command discovery for applications only: a bare name in Process.Start or cmd.exe
    # would also search the current directory.
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Invoke-Exe([string]$Exe, [string[]]$Arguments = @()) {
    # Runs a program in the repository root, prints its stdout and stderr as they arrive and
    # returns ExitCode and Lines (the printed output).
    $lines = New-Object 'System.Collections.Generic.List[string]'
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe @Arguments 2>&1 | ForEach-Object {
            $line = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { [string]$_ }
            $lines.Add($line)
            Write-Host $line
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $saved
    }
    return [pscustomobject]@{ ExitCode = $code; Lines = $lines }
}

function Invoke-Tool([string]$Name, [string[]]$Arguments = @(), [string]$Missing = '') {
    $exe = Resolve-Tool $Name
    if (-not $exe) {
        $text = if ($Missing) { $Missing } else { "$Name was not found on PATH" }
        return (New-Result 'FAIL' $text)
    }
    $r = Invoke-Exe $exe $Arguments
    if ($r.ExitCode -eq 0) { return (New-Result 'PASS') }
    return (New-Result 'FAIL' ('{0} exited with {1}' -f $Name, $r.ExitCode))
}

function Test-DesktopScript([string]$Name) {
    $manifest = [IO.File]::ReadAllText((Join-Path $repo 'apps\desktop\package.json')) | ConvertFrom-Json
    $scripts = $manifest.PSObject.Properties['scripts']
    if (-not $scripts -or $null -eq $scripts.Value) { return $false }
    return ($null -ne $scripts.Value.PSObject.Properties[$Name])
}

function Invoke-DesktopScript([string]$Name) {
    if (-not (Test-DesktopScript $Name)) { return (New-Result 'FAIL' "apps/desktop has no '$Name' script") }
    return (Invoke-Tool 'pnpm' @('-C', 'apps/desktop', $Name))
}

function Invoke-CargoTest {
    # build.rs embeds apps/desktop/src-viewers/dist and the desktop tests check what it holds.
    # Built first: a missing or stale dist/ would be tested as if it were this source.
    $pages = Invoke-Tool 'pnpm' @('-C', 'apps/desktop/src-viewers', 'build')
    if ($pages.Status -ne 'PASS') { return (New-Result 'FAIL' ('viewer pages: {0}' -f $pages.Detail)) }
    return (Invoke-Tool 'cargo' @('test', '--workspace'))
}

function Invoke-Deny {
    if (-not (Resolve-Tool 'cargo-deny')) { return (New-Result 'FAIL' 'cargo-deny was not found on PATH (cargo install --locked cargo-deny; it needs rustc 1.95+)') }
    $cargo = Resolve-Tool 'cargo'
    if (-not $cargo) { return (New-Result 'FAIL' 'cargo was not found on PATH') }
    $r = Invoke-Exe $cargo @('deny', 'check')
    if ($r.ExitCode -eq 0) { return (New-Result 'PASS') }
    if (@($r.Lines | Where-Object { $_ -match 'failed to fetch advisory database' }).Count -gt 0) {
        return (New-Result 'FAIL' 'could not fetch the RustSec advisory database (offline or blocked?); the gate does not pass without it')
    }
    return (New-Result 'FAIL' ('cargo deny check exited with {0}' -f $r.ExitCode))
}

function Invoke-NpmLicenses {
    $pnpm = Resolve-Tool 'pnpm'
    if (-not $pnpm) { return (New-Result 'FAIL' 'pnpm was not found on PATH') }
    return (Invoke-Tool 'node' @((Join-Path $repo 'scripts\check-npm-licenses.mjs'), '--pnpm', $pnpm))
}

function Invoke-ScanSensitive {
    $ps = [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    $r = Invoke-Exe $ps @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $repo 'scripts\scan-sensitive.ps1'))
    if ($r.ExitCode -eq 0) { return (New-Result 'PASS') }
    return (New-Result 'FAIL' ('scan-sensitive.ps1 exited with {0}' -f $r.ExitCode))
}

function Invoke-CliDrift {
    # What the installed CLI names against the fixtures of its version (scripts/cli-strings.mjs).
    $node = Resolve-Tool 'node'
    if (-not $node) { return (New-Result 'FAIL' 'node was not found on PATH') }
    $r = Invoke-Exe $node @((Join-Path $repo 'scripts\cli-strings.mjs'), '--check')
    $said = (@($r.Lines) -join ' ').Trim()
    switch ($r.ExitCode) {
        0 { return (New-Result 'PASS' $said) }
        2 { return (New-Result 'SKIP' $said) }
        3 { return (New-Result 'WARN' ($said + '; record its scenarios (scrub-fixtures scenarios)')) }
        default { return (New-Result 'FAIL' ($said + '; run node scripts/cli-strings.mjs')) }
    }
}

function Invoke-PluginValidate {
    # Validate the bridge template with an at-gate CLI. Runs only the `plugin validate`
    # subcommand (never a session) with the docs/constraints.md Appendix B environment, the
    # never-signed-in sandbox profile and a cwd under the dev scratch folder.
    $plugin = Join-Path $repo 'plugins\claude-bridge'
    if (-not (Test-Path -LiteralPath $plugin -PathType Container)) {
        return (New-Result 'SKIP' 'no bridge plugin template at plugins/claude-bridge yet')
    }
    Import-Module (Join-Path $PSScriptRoot 'lib\MonolithDev.psm1') -Force -DisableNameChecking
    $arguments = @('plugin', 'validate', $plugin, '--strict', '--json')
    if ((Get-ClaudeInvocationKind $arguments) -cne 'subcommand') { throw 'claude plugin validate is not classified as a read-only subcommand.' }
    $child = New-MonolithChildEnvironment -ProfileId (Get-SandboxProfileId)
    $null = Initialize-DevProfile $child.ProfileId
    $cwd = Join-Path (Join-Path (Get-MonolithDevRoot) 'scratch') 'check-plugin-validate'
    Assert-ScratchWorkingDirectory $cwd
    if (-not (Test-Path -LiteralPath $cwd -PathType Container)) { New-Item -ItemType Directory -Path $cwd -Force | Out-Null }
    try {
        $selected = Select-ClaudeExecutable -Environment $child.Variables -WorkingDirectory $cwd
    } catch {
        return (New-Result 'SKIP' ('no at-gate Claude CLI: {0}' -f $_.Exception.Message))
    }
    $r = Invoke-ChildProcess -FilePath $selected.Path -Arguments $arguments -Environment $child.Variables -WorkingDirectory $cwd -Capture
    if ($r.StdOut) { Write-Host $r.StdOut.TrimEnd() }
    if ($r.StdErr) { Write-Host $r.StdErr.TrimEnd() }
    if ($r.ExitCode -ne 0) { return (New-Result 'FAIL' ('claude {0} plugin validate exited with {1}' -f $selected.Version, $r.ExitCode)) }
    $report = ConvertFrom-JsonOutput $r.StdOut
    if ($null -eq $report -or (Get-JsonProperty $report 'success') -ne $true) {
        return (New-Result 'FAIL' ('claude {0} plugin validate did not report success' -f $selected.Version))
    }
    return (New-Result 'PASS' ('claude {0}' -f $selected.Version))
}

function Invoke-Step([string]$Name) {
    switch ($Name) {
        'fmt' { return (Invoke-Tool 'cargo' @('fmt', '--all', '--check')) }
        'clippy' { return (Invoke-Tool 'cargo' @('clippy', '--workspace', '--all-targets', '--', '-D', 'warnings')) }
        'cargo-test' { return (Invoke-CargoTest) }
        'deny' { return (Invoke-Deny) }
        'lint' { return (Invoke-DesktopScript 'lint') }
        'svelte-check' { return (Invoke-DesktopScript 'check') }
        'js-test' { return (Invoke-DesktopScript 'test') }
        'script-test' { return (Invoke-Tool 'node' @('--test', 'scripts/*.test.mjs')) }
        'npm-licenses' { return (Invoke-NpmLicenses) }
        'gitleaks' {
            # --config explicitly: a GITLEAKS_CONFIG variable would otherwise replace the repository's rules.
            $gitleaksArgs = @('git', '--redact', '--no-banner', '--config', (Join-Path $repo '.gitleaks.toml'), '.')
            return (Invoke-Tool 'gitleaks' $gitleaksArgs 'gitleaks is not installed; install it, e.g. winget install Gitleaks.Gitleaks')
        }
        'scan-sensitive' { return (Invoke-ScanSensitive) }
        'cli-drift' { return (Invoke-CliDrift) }
        'plugin-validate' { return (Invoke-PluginValidate) }
    }
    throw "No implementation for step '$Name'."
}

function Format-Seconds([double]$Seconds) {
    return ([string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0,7:0.0}s', $Seconds))
}

# --- run ---------------------------------------------------------------------------------

# Tool output (cargo-deny's diagnostics, for one) is UTF-8.
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
Update-PathFromRegistry

$selected = New-Object 'System.Collections.Generic.List[object]'
$notRun = New-Object 'System.Collections.Generic.List[string]'
foreach ($step in $steps) {
    if ($only.Count -gt 0 -and -not $only.Contains($step.Name)) { continue }
    if ($skip.Contains($step.Name)) { $notRun.Add(('{0} (-Skip)' -f $step.Name)); continue }
    if ($fast -and -not $step.InFast) { $notRun.Add(('{0} (-Fast)' -f $step.Name)); continue }
    $selected.Add($step)
}

$results = New-Object 'System.Collections.Generic.List[object]'
$total = [System.Diagnostics.Stopwatch]::StartNew()
Push-Location -LiteralPath $repo
try {
    $n = 0
    foreach ($step in $selected) {
        $n++
        Write-Host ''
        Write-Host ('==> [{0}/{1}] {2}: {3}' -f $n, $selected.Count, $step.Name, $step.Command) -ForegroundColor Cyan
        $watch = [System.Diagnostics.Stopwatch]::StartNew()
        try {
            $result = Invoke-Step $step.Name
        } catch {
            $result = New-Result 'FAIL' ('error: {0}' -f $_.Exception.Message)
        }
        $watch.Stop()
        # Steps that run PowerShell code can leave the location elsewhere.
        Set-Location -LiteralPath $repo
        $entry = [pscustomobject]@{ Name = $step.Name; Status = $result.Status; Detail = $result.Detail; Seconds = $watch.Elapsed.TotalSeconds }
        $results.Add($entry)
        $color = switch ($entry.Status) { 'PASS' { 'Green' } 'SKIP' { 'Yellow' } 'WARN' { 'Yellow' } default { 'Red' } }
        $line = '{0}  {1,-16}{2}' -f $entry.Status, $entry.Name, (Format-Seconds $entry.Seconds)
        if ($entry.Detail) { $line += '  ' + $entry.Detail }
        Write-Host $line -ForegroundColor $color
    }
} finally {
    Pop-Location
}
$total.Stop()

$failed = @($results | Where-Object { $_.Status -eq 'FAIL' })
$passed = @($results | Where-Object { $_.Status -eq 'PASS' })
$skipped = @($results | Where-Object { $_.Status -eq 'SKIP' })
$warned = @($results | Where-Object { $_.Status -eq 'WARN' })

Write-Host ''
Write-Host '==> Summary' -ForegroundColor Cyan
foreach ($entry in $results) {
    $line = '{0}  {1,-16}{2}' -f $entry.Status, $entry.Name, (Format-Seconds $entry.Seconds)
    if ($entry.Detail) { $line += '  ' + $entry.Detail }
    Write-Host $line
}
if ($notRun.Count -gt 0) { Write-Host ('Not run: {0}' -f ($notRun -join ', ')) }
$verdict = if ($failed.Count -gt 0) { 'FAILED' } else { 'PASSED' }
Write-Host ('check: {0} ({1} passed, {2} failed, {3} skipped, {4} warned) in {5}' -f $verdict, $passed.Count, $failed.Count, $skipped.Count, $warned.Count, (Format-Seconds $total.Elapsed.TotalSeconds).Trim()) -ForegroundColor $(if ($failed.Count -gt 0) { 'Red' } else { 'Green' })
if ($failed.Count -gt 0) { exit 1 }
exit 0
