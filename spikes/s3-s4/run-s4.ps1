<#
.SYNOPSIS
    Spike S4 (cross-account fork) after U1, one attempt with a synthetic conversation
    (docs/brief.md 5.5, 5.6, 10.2 S4).

.DESCRIPTION
    About 4 short model turns (haiku) through scripts\clean-env.ps1:
      1. Profile A starts a synthetic conversation that stores a code word.
      2. Profile B resumes A's transcript by absolute .jsonl path with --fork-session and
         asks for the code word: records whether it works, the new session id, where the
         new transcript lands, and the reported cost of the first turn.
      3. Archive copy-back in profile A: move A's transcript to an archive folder, check
         that --resume by id fails, copy it back, check that --resume by id works.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s4.ps1 [spike-a] [spike-b]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$cleanEnv = Join-Path $repo 'scripts\clean-env.ps1'
Import-Module (Join-Path $repo 'scripts\lib\MonolithDev.psm1') -Force -DisableNameChecking
$profiles = @($args | ForEach-Object { [string]$_ })
if ($profiles.Count -lt 2) { $profiles = @('spike-a', 'spike-b') }
$a, $b = $profiles[0], $profiles[1]
$cwd = Join-Path (Get-MonolithDevRoot) 'scratch\MONOLITH-CANARY-s4'
New-Item -ItemType Directory -Force $cwd | Out-Null

function Invoke-Claude([string]$ProfileId, [string[]]$ClaudeArgs) {
    $r = Invoke-CapturedScript -Script $cleanEnv -Arguments (@('-ProfileId', $ProfileId, '-WorkingDirectory', $cwd, '--', 'claude') + $ClaudeArgs)
    return [pscustomobject]@{ Code = $r.ExitCode; Out = $r.StdOut; Err = $r.StdErr; Json = (ConvertFrom-JsonOutput $r.StdOut) }
}
function Show-Result($R) {
    $res = Get-JsonProperty $R.Json 'result'
    if ($null -ne $res) { return ([string]$res).Trim() }
    if ($R.Json) { return ('subtype={0}, is_error={1}' -f (Get-JsonProperty $R.Json 'subtype'), (Get-JsonProperty $R.Json 'is_error')) }
    return (($R.Out + $R.Err).Trim() -split "`n")[0]
}
function Find-Transcript([string]$ProfileId, [string]$SessionId) {
    $proj = Join-Path (Get-DevProfilePaths $ProfileId).ConfigDir 'projects'
    return Get-ChildItem -LiteralPath $proj -Recurse -Filter "$SessionId.jsonl" -ErrorAction SilentlyContinue | Select-Object -First 1
}
$common = @('--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.1', '--output-format', 'json')

Write-Host "== 1. synthetic conversation in $a"
$r1 = Invoke-Claude $a (@('-p', 'MONOLITH-CANARY-s4: remember the code word PELICAN for later and reply OK.') + $common)
$sid = [string](Get-JsonProperty $r1.Json 'session_id')
Write-Host ("exit {0}, session_id={1}, result={2}" -f $r1.Code, $sid, (Show-Result $r1))
$t = if ($sid) { Find-Transcript $a $sid } else { $null }
if (-not $t) { throw 'Transcript of the first turn not found; stopping.' }
Write-Host ("transcript: {0}" -f ($t.FullName -replace [regex]::Escape($env:USERNAME), '<user>'))

Write-Host "== 2. fork into $b by absolute .jsonl path"
$r2 = Invoke-Claude $b (@('-p', 'What was the code word? Reply with it only.', '--resume', $t.FullName, '--fork-session') + $common)
$sid2 = [string](Get-JsonProperty $r2.Json 'session_id')
Write-Host ("exit {0}, new session_id={1}, result={2}, cost_usd={3}" -f $r2.Code, $sid2, (Show-Result $r2), (Get-JsonProperty $r2.Json 'total_cost_usd'))
$usage = Get-JsonProperty $r2.Json 'usage'
if ($usage) { Write-Host ('usage: ' + ($usage | ConvertTo-Json -Compress)) }
if ($sid2) {
    Write-Host ("new transcript under {0}: {1}; under {2}: {3}" -f $b, [bool](Find-Transcript $b $sid2), $a, [bool](Find-Transcript $a $sid2))
}

Write-Host "== 3. archive copy-back in $a"
$archive = Join-Path (Get-MonolithDevRoot) ('archive-s4\' + $sid)
New-Item -ItemType Directory -Force $archive | Out-Null
Move-Item -LiteralPath $t.FullName -Destination $archive
$sidecar = Join-Path $t.DirectoryName $sid
if (Test-Path -LiteralPath $sidecar) { Move-Item -LiteralPath $sidecar -Destination $archive }
$r3 = Invoke-Claude $a (@('-p', 'Reply OK.', '--resume', $sid) + $common)
Write-Host ("resume by id with the transcript archived: exit {0} ({1})" -f $r3.Code, (Show-Result $r3))
Copy-Item -LiteralPath (Join-Path $archive "$sid.jsonl") -Destination $t.DirectoryName
if (Test-Path -LiteralPath (Join-Path $archive $sid)) { Copy-Item -LiteralPath (Join-Path $archive $sid) -Destination $t.DirectoryName -Recurse }
$r4 = Invoke-Claude $a (@('-p', 'What was the code word? Reply with it only.', '--resume', $sid) + $common)
Write-Host ("resume by id after copy-back: exit {0}, result={1}" -f $r4.Code, (Show-Result $r4))
