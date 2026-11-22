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
    Memory paths and the title are recorded for the S4 notes by listing names only.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s4.ps1 [spike-a] [spike-b]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$cleanEnv = Join-Path $repo 'scripts\clean-env.ps1'
Import-Module (Join-Path $repo 'scripts\lib\DardanusDev.psm1') -Force -DisableNameChecking
$profiles = @($args | ForEach-Object { [string]$_ })
if ($profiles.Count -lt 2) { $profiles = @('spike-a', 'spike-b') }
$a, $b = $profiles[0], $profiles[1]
$cwd = Join-Path (Get-DardanusDevRoot) 'scratch\DARDANUS-CANARY-s4'
New-Item -ItemType Directory -Force $cwd | Out-Null

function Invoke-Claude([string]$ProfileId, [string[]]$ClaudeArgs) {
    $ErrorActionPreference = 'Continue'
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $cleanEnv -ProfileId $ProfileId -WorkingDirectory $cwd -- claude @ClaudeArgs 2>&1 | Out-String
    $json = $null
    try { $json = $out | ConvertFrom-Json } catch { }
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = $out; Json = $json }
}
function Find-Transcript([string]$ProfileId, [string]$SessionId) {
    $proj = Join-Path (Get-DevProfilePaths $ProfileId).ConfigDir 'projects'
    return Get-ChildItem -LiteralPath $proj -Recurse -Filter "$SessionId.jsonl" -ErrorAction SilentlyContinue | Select-Object -First 1
}
$common = @('--model', 'haiku', '--max-turns', '1', '--max-budget-usd', '0.1', '--output-format', 'json')

Write-Host "== 1. synthetic conversation in $a"
$r1 = Invoke-Claude $a (@('-p', 'DARDANUS-CANARY-s4: remember the code word PELICAN for later and reply OK.') + $common)
$sid = if ($r1.Json) { [string]$r1.Json.session_id } else { '' }
Write-Host ("exit {0}, session_id={1}" -f $r1.Code, $sid)
$t = if ($sid) { Find-Transcript $a $sid } else { $null }
if (-not $t) { throw 'Transcript of the first turn not found; stopping.' }
Write-Host ("transcript: {0}" -f ($t.FullName -replace [regex]::Escape($env:USERNAME), '<user>'))

Write-Host "== 2. fork into $b by absolute .jsonl path"
$r2 = Invoke-Claude $b (@('-p', 'What was the code word? Reply with it only.', '--resume', $t.FullName, '--fork-session') + $common)
$sid2 = if ($r2.Json) { [string]$r2.Json.session_id } else { '' }
Write-Host ("exit {0}, new session_id={1}, result={2}, cost_usd={3}" -f $r2.Code, $sid2, $(if ($r2.Json) { ([string]$r2.Json.result).Trim() } else { ($r2.Out.Trim() -split "`n")[0] }), $(if ($r2.Json) { $r2.Json.total_cost_usd } else { '?' }))
if ($r2.Json -and $r2.Json.PSObject.Properties['usage']) { Write-Host ("usage: " + ($r2.Json.usage | ConvertTo-Json -Compress)) }
if ($sid2) {
    $inB = Find-Transcript $b $sid2
    $inA = Find-Transcript $a $sid2
    Write-Host ("new transcript under {0}: {1}; under {2}: {3}" -f $b, [bool]$inB, $a, [bool]$inA)
}

Write-Host "== 3. archive copy-back in $a"
$archive = Join-Path (Get-DardanusDevRoot) ('archive-s4\' + $sid)
New-Item -ItemType Directory -Force $archive | Out-Null
Move-Item -LiteralPath $t.FullName -Destination $archive
$sidecar = Join-Path $t.DirectoryName $sid
if (Test-Path -LiteralPath $sidecar) { Move-Item -LiteralPath $sidecar -Destination $archive }
$r3 = Invoke-Claude $a (@('-p', 'Reply OK.', '--resume', $sid) + $common)
Write-Host ("resume by id with the transcript archived: exit {0}" -f $r3.Code)
Copy-Item -LiteralPath (Join-Path $archive "$sid.jsonl") -Destination $t.DirectoryName
if (Test-Path -LiteralPath (Join-Path $archive $sid)) { Copy-Item -LiteralPath (Join-Path $archive $sid) -Destination $t.DirectoryName -Recurse }
$r4 = Invoke-Claude $a (@('-p', 'What was the code word? Reply with it only.', '--resume', $sid) + $common)
Write-Host ("resume by id after copy-back: exit {0}, result={1}" -f $r4.Code, $(if ($r4.Json) { ([string]$r4.Json.result).Trim() } else { ($r4.Out.Trim() -split "`n")[0] }))
