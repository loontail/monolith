<#
.SYNOPSIS
    Spike S3 (profiles) after U1: isolation of two dev profiles (docs/brief.md 10.2 S3).

.DESCRIPTION
    Uses about 3 short model turns (haiku, one-line canary prompts) through
    scripts\clean-env.ps1. Steps:
      1. claude auth status per profile: authMethod and configDirectory only.
      2. One -p canary turn per profile, both at the same time, each in its own scratch
         folder MONOLITH-CANARY-s3-<profile>.
      3. claude agents --json --all per profile: no entry from the other profile's canary
         folder. (-p sessions end before this step; the positive control with a live
         interactive session is part of U2.)
      4. Transcripts: each canary's project folder exists under its own profile only.
      5. Long cwd: one -p turn in a scratch folder whose path is about 230 characters.
      6. Leak check by attribution: no MONOLITH-CANARY project folder under
         %USERPROFILE%\.claude\projects and no canary line in %USERPROFILE%\.claude\history.jsonl
         (count only, nothing printed). Never opens %USERPROFILE%\.claude.json.
      7. claude doctor from a neutral folder: only its "Organization policy" line.
    Prints PASS/FAIL per check. Manual parts (U2): folder trust for <repo>\.monolith\worktrees\.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s3.ps1 [spike-a] [spike-b]
    Log the runs in docs/research/spikes.md afterwards.
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$cleanEnv = Join-Path $repo 'scripts\clean-env.ps1'
Import-Module (Join-Path $repo 'scripts\lib\MonolithDev.psm1') -Force -DisableNameChecking
$profiles = @($args | ForEach-Object { [string]$_ })
if ($profiles.Count -lt 2) { $profiles = @('spike-a', 'spike-b') }
$scratch = Join-Path (Get-MonolithDevRoot) 'scratch'
$failures = 0
function Check([bool]$Ok, [string]$Text) {
    if ($Ok) { Write-Host "PASS  $Text" -ForegroundColor Green } else { Write-Host "FAIL  $Text" -ForegroundColor Red; $script:failures++ }
}
function Invoke-Clean([string]$ProfileId, [string]$Cwd, [string[]]$ClaudeArgs) {
    $r = Invoke-CapturedScript -Script $cleanEnv -Arguments (@('-ProfileId', $ProfileId, '-WorkingDirectory', $Cwd, '--', 'claude') + $ClaudeArgs)
    return [pscustomobject]@{ Code = $r.ExitCode; Out = $r.StdOut; Err = $r.StdErr; Json = (ConvertFrom-JsonOutput $r.StdOut) }
}
function Redact([string]$Text) { return ($Text -replace [regex]::Escape($env:USERNAME), '<user>') }

Write-Host '== 1. auth status'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('auth', 'status', '--json')
    $method = [string](Get-JsonProperty $r.Json 'authMethod')
    $cfg = [string](Get-JsonProperty $r.Json 'configDirectory')
    $want = (Get-DevProfilePaths $p).ConfigDir
    Check ($r.Code -eq 0 -and $method -ceq 'claude.ai' -and $cfg.TrimEnd('\') -ieq $want) ("{0}: authMethod={1}, configDirectory={2}" -f $p, $method, (Redact $cfg))
}

Write-Host '== 2. one canary turn per profile, in parallel'
$runs = foreach ($p in $profiles) {
    $cwd = Join-Path $scratch "MONOLITH-CANARY-s3-$p"
    New-Item -ItemType Directory -Force $cwd | Out-Null
    # Each run is a separate powershell process; start them together and wait for both.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $psi.Arguments = Join-CommandLine @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $cleanEnv, '-ProfileId', $p, '-WorkingDirectory', $cwd, '--', 'claude', '-p', "Reply with the single word MONOLITH-CANARY-s3-$p", '--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.1', '--output-format', 'json')
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.RedirectStandardInput = $true
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.StandardInput.Close()
    [pscustomobject]@{ Profile = $p; Proc = $proc; Out = $proc.StandardOutput.ReadToEndAsync(); Err = $proc.StandardError.ReadToEndAsync() }
}
foreach ($run in $runs) {
    $run.Proc.WaitForExit()
    $json = ConvertFrom-JsonOutput $run.Out.Result
    $sid = [string](Get-JsonProperty $json 'session_id')
    $res = Get-JsonProperty $json 'result'
    Check ($run.Proc.ExitCode -eq 0 -and $sid) ("{0}: exit {1}, session_id={2}, result={3}" -f $run.Profile, $run.Proc.ExitCode, $sid, $(if ($null -ne $res) { ([string]$res).Trim() } else { 'subtype=' + (Get-JsonProperty $json 'subtype') }))
}

Write-Host '== 3. claude agents --json --all per profile'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('agents', '--json', '--all')
    if ($r.Code -ne 0 -or $null -eq $r.Json) {
        Check $false ("{0}: agents --json failed (exit {1}): {2}" -f $p, $r.Code, (($r.Out + $r.Err).Trim() -split "`n")[0])
        continue
    }
    $list = @($r.Json)
    $foreign = @($list | Where-Object { $_ -and ([string](Get-JsonProperty $_ 'cwd')) -match 'MONOLITH-CANARY-s3-' -and ([string](Get-JsonProperty $_ 'cwd')) -notmatch "MONOLITH-CANARY-s3-$p" })
    Check ($foreign.Count -eq 0) ("{0}: {1} entries, entries from the other profile's canary folder: {2}" -f $p, $list.Count, $foreign.Count)
}

Write-Host '== 4. transcripts under the right profile'
foreach ($p in $profiles) {
    foreach ($q in $profiles) {
        $proj = Join-Path (Get-DevProfilePaths $q).ConfigDir 'projects'
        $n = @(Get-ChildItem -LiteralPath $proj -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "MONOLITH-CANARY-s3-$p" }).Count
        $expected = if ($p -eq $q) { $n -ge 1 } else { $n -eq 0 }
        Check $expected ("canary of {0} under profile {1}: {2} folder(s)" -f $p, $q, $n)
    }
}

Write-Host '== 5. long cwd'
$long = Join-Path $scratch ('MONOLITH-CANARY-s3-long\' + ('nested-folder-' * 12).TrimEnd('-'))
New-Item -ItemType Directory -Force $long | Out-Null
$r = Invoke-Clean $profiles[0] $long @('-p', 'Reply with the single word MONOLITH-CANARY-s3-long', '--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.1', '--output-format', 'json')
$sid = [string](Get-JsonProperty $r.Json 'session_id')
Check ($r.Code -eq 0 -and $sid) ("cwd length {0}: exit {1}, session_id={2}" -f $long.Length, $r.Code, $sid)
$proj = Join-Path (Get-DevProfilePaths $profiles[0]).ConfigDir 'projects'
$t = if ($sid) { Get-ChildItem -LiteralPath $proj -Recurse -Filter "$sid.jsonl" -ErrorAction SilentlyContinue | Select-Object -First 1 } else { $null }
Check ([bool]$t) ("transcript written; folder name length {0}; full path length {1}" -f $(if ($t) { $t.Directory.Name.Length } else { 0 }), $(if ($t) { $t.FullName.Length } else { 0 }))

Write-Host '== 6. leak check (count only)'
$a = @(Get-ChildItem -LiteralPath (Join-Path $env:USERPROFILE '.claude\projects') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'MONOLITH-CANARY' }).Count
$h = Join-Path $env:USERPROFILE '.claude\history.jsonl'
$b = if (Test-Path -LiteralPath $h) { @(Select-String -LiteralPath $h -SimpleMatch 'MONOLITH-CANARY' -ErrorAction SilentlyContinue).Count } else { 0 }
Check ($a -eq 0 -and $b -eq 0) ("canary project folders in ~/.claude/projects: {0}; canary lines in ~/.claude/history.jsonl: {1}" -f $a, $b)

Write-Host '== 7. claude doctor: Organization policy line'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('doctor')
    $line = (($r.Out + "`n" + $r.Err) -split "`r?`n" | Where-Object { $_ -match 'Organization policy' } | Select-Object -First 1)
    Write-Host ("INFO  {0}: {1}" -f $p, $(if ($line) { $line.Trim() } else { '(no Organization policy line)' }))
}

Write-Host ("S3 done: {0} failure(s)." -f $failures)
if ($failures -gt 0) { exit 1 }
