<#
.SYNOPSIS
    Spike S3 (profiles) after U1: isolation of two dev profiles (docs/brief.md 10.2 S3).

.DESCRIPTION
    Uses about 3 short model turns (haiku, one-line canary prompts) through
    scripts\clean-env.ps1. Steps:
      1. claude auth status per profile: authMethod and configDirectory only.
      2. One -p canary turn per profile, both at the same time, each in its own scratch
         folder DARDANUS-CANARY-s3-<profile>.
      3. claude agents --json --all per profile: entries must belong to that profile's
         canary folder only.
      4. Transcripts: each canary's project folder exists under its own profile only.
      5. Long cwd: one -p turn in a scratch folder whose path is about 230 characters.
      6. Leak check by attribution: no DARDANUS-CANARY project folder under
         %USERPROFILE%\.claude\projects and no canary line in %USERPROFILE%\.claude\history.jsonl
         (count only, nothing printed). Never opens %USERPROFILE%\.claude.json.
      7. claude doctor from a neutral folder: only its "Organization policy" line.
    Manual parts (U2): folder trust for <repo>\.dardanus\worktrees\ in the TUI.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s3.ps1 [spike-a] [spike-b]
    Log the runs in docs/research/spikes.md afterwards.
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$cleanEnv = Join-Path $repo 'scripts\clean-env.ps1'
Import-Module (Join-Path $repo 'scripts\lib\DardanusDev.psm1') -Force -DisableNameChecking
$profiles = @($args | ForEach-Object { [string]$_ })
if ($profiles.Count -lt 2) { $profiles = @('spike-a', 'spike-b') }
$scratch = Join-Path (Get-DardanusDevRoot) 'scratch'

function Invoke-Clean([string]$ProfileId, [string]$Cwd, [string[]]$ClaudeArgs) {
    $ErrorActionPreference = 'Continue'
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $cleanEnv -ProfileId $ProfileId -WorkingDirectory $Cwd -- claude @ClaudeArgs 2>&1 | Out-String
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out }
}
function Get-Json([string]$Text) { try { return ($Text | ConvertFrom-Json) } catch { return $null } }

Write-Host '== 1. auth status'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('auth', 'status', '--json')
    $j = Get-Json $r.Out
    $cfg = if ($j) { [string]$j.configDirectory } else { '' }
    Write-Host ("{0}: exit {1}, authMethod={2}, configDirectory={3}" -f $p, $r.Code, $(if ($j) { $j.authMethod } else { '?' }), ($cfg -replace [regex]::Escape($env:USERNAME), '<user>'))
}

Write-Host '== 2. one canary turn per profile, in parallel'
$jobs = foreach ($p in $profiles) {
    $cwd = Join-Path $scratch "DARDANUS-CANARY-s3-$p"
    New-Item -ItemType Directory -Force $cwd | Out-Null
    Start-Job -ArgumentList $cleanEnv, $p, $cwd -ScriptBlock {
        param($cleanEnv, $p, $cwd)
        $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $cleanEnv -ProfileId $p -WorkingDirectory $cwd -- claude -p "Reply with the single word DARDANUS-CANARY-s3-$p" --model haiku --max-turns 1 --max-budget-usd 0.1 --output-format json 2>&1 | Out-String
        [pscustomobject]@{ Profile = $p; Code = $LASTEXITCODE; Out = $out }
    }
}
$results = $jobs | Wait-Job | Receive-Job
$jobs | Remove-Job
foreach ($r in $results) {
    $j = Get-Json $r.Out
    Write-Host ("{0}: exit {1}, session_id={2}, result={3}" -f $r.Profile, $r.Code, $(if ($j) { $j.session_id } else { '?' }), $(if ($j) { ([string]$j.result).Trim() } else { ($r.Out.Trim() -split "`n")[0] }))
}

Write-Host '== 3. claude agents --json --all per profile'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('agents', '--json', '--all')
    $list = @(Get-Json $r.Out)
    $foreign = @($list | Where-Object { $_ -and $_.PSObject.Properties['cwd'] -and ([string]$_.cwd) -notmatch "DARDANUS-CANARY-s3-$p" -and ([string]$_.cwd) -match 'DARDANUS-CANARY' })
    Write-Host ("{0}: {1} entries, entries from other canary folders: {2}" -f $p, $list.Count, $foreign.Count)
}

Write-Host '== 4. transcripts under the right profile'
foreach ($p in $profiles) {
    foreach ($q in $profiles) {
        $proj = Join-Path (Get-DevProfilePaths $q).ConfigDir 'projects'
        $n = @(Get-ChildItem -LiteralPath $proj -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "DARDANUS-CANARY-s3-$p" }).Count
        Write-Host ("canary of {0} found under profile {1}: {2} folder(s)" -f $p, $q, $n)
    }
}

Write-Host '== 5. long cwd'
$long = Join-Path $scratch ('DARDANUS-CANARY-s3-long\' + ('nested-folder-' * 12).TrimEnd('-'))
New-Item -ItemType Directory -Force $long | Out-Null
Write-Host ("cwd length: {0}" -f $long.Length)
$r = Invoke-Clean $profiles[0] $long @('-p', 'Reply with the single word DARDANUS-CANARY-s3-long', '--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.1', '--output-format', 'json')
$j = Get-Json $r.Out
Write-Host ("exit {0}, session_id={1}" -f $r.Code, $(if ($j) { $j.session_id } else { '?' }))
$proj = Join-Path (Get-DevProfilePaths $profiles[0]).ConfigDir 'projects'
Get-ChildItem -LiteralPath $proj -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'long' } | ForEach-Object {
    $f = Get-ChildItem -LiteralPath $_.FullName -Filter *.jsonl -ErrorAction SilentlyContinue | Select-Object -First 1
    Write-Host ("project folder name length {0}; transcript path length {1}" -f $_.Name.Length, $(if ($f) { $f.FullName.Length } else { 0 }))
}

Write-Host '== 6. leak check (count only)'
$home2 = $env:USERPROFILE
$a = @(Get-ChildItem -LiteralPath (Join-Path $home2 '.claude\projects') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'DARDANUS-CANARY' }).Count
$h = Join-Path $home2 '.claude\history.jsonl'
$b = if (Test-Path -LiteralPath $h) { @(Select-String -LiteralPath $h -SimpleMatch 'DARDANUS-CANARY' -ErrorAction SilentlyContinue).Count } else { 0 }
Write-Host ("canary project folders in ~/.claude/projects: {0}; canary lines in ~/.claude/history.jsonl: {1}" -f $a, $b)

Write-Host '== 7. claude doctor: Organization policy line'
foreach ($p in $profiles) {
    $r = Invoke-Clean $p $scratch @('doctor')
    $line = ($r.Out -split "`r?`n" | Where-Object { $_ -match 'Organization policy' } | Select-Object -First 1)
    Write-Host ("{0}: {1}" -f $p, $(if ($line) { $line.Trim() } else { '(no Organization policy line)' }))
}
