<#
.SYNOPSIS
    Spike S4: a conversation continued in another account, as Monolith does it
    (docs/design/redesign/accounts-settings.md 6.6.8; ADR 0033).

.DESCRIPTION
    About eight short haiku turns through scripts\clean-env.ps1 with two signed-in dev accounts
    (default spike-a and spike-b) in a scratch folder. Log the run in docs/research/spikes.md (S4).

      1. A: a conversation that stores a code word, with thinking on and one tool call (signed
         thinking blocks may be refused under another organization).
      2. Mechanism B, what Monolith ships: the transcript and its side folders copied into B's own
         projects folder under the same folder name; B runs
         --resume <id> --fork-session --session-id <new> in stream-json: the init names <new>, the
         answer knows the code word, A's file is unchanged by hash, the new file is under B.
      3. The copy deleted; B resumes <new> by id: a fork's transcript that resumes without the file
         it came from sets STAGED_COPY_SELF_CONTAINED (crates/monolith-adapter-claude/src/stage.rs).
      4. Mechanism A: B resumes A's transcript by its absolute path with --fork-session.
      5. get_usage in an empty chat of B, before any message (the Check of the limits): a control
         request on stdin, then stdin closes; no model call.
      6. Back: B's conversation copied into A's folder and forked there.

    The verdict at the end: 2 passes, B ships as built. 2 fails and 4 passes: the first launch is to
    fork the source file by its path instead of a copy (not built: ADR 0033). Both fail: same-account
    rows become "New chat with a summary" and the move ships as hand-off only.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File spikes\s3-s4\run-s4.ps1 [spike-a] [spike-b]
    Never run by an agent without the user's signed-in dev accounts (plan R11).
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
Set-Content -LiteralPath (Join-Path $cwd 'notes.txt') -Value 'The canary file of S4.' -Encoding ascii

function Hide-User([string]$Text) { return ($Text -replace [regex]::Escape($env:USERNAME), '<user>') }

function Invoke-Claude([string]$ProfileId, [string[]]$ClaudeArgs, [string]$InputText = '') {
    $r = Invoke-CapturedScript -Script $cleanEnv -Arguments (@('-ProfileId', $ProfileId, '-WorkingDirectory', $cwd, '--', 'claude') + $ClaudeArgs) -InputText $InputText
    return [pscustomobject]@{ Code = $r.ExitCode; Out = $r.StdOut; Err = $r.StdErr; Json = (ConvertFrom-JsonOutput $r.StdOut) }
}

# The lines of a stream-json run, parsed (the ones that do not parse are left out).
function Get-StreamLines($R) {
    return @(($R.Out -split "`r?`n") | Where-Object { $_ -match '^\s*\{' } | ForEach-Object {
        try { $_ | ConvertFrom-Json } catch { $null }
    } | Where-Object { $null -ne $_ })
}

function Get-InitId($Lines) {
    $init = $Lines | Where-Object { (Get-JsonProperty $_ 'type') -eq 'system' -and (Get-JsonProperty $_ 'subtype') -eq 'init' } | Select-Object -First 1
    if ($null -eq $init) { return $null }
    return [string](Get-JsonProperty $init 'session_id')
}

function Get-ResultText($Lines) {
    $result = $Lines | Where-Object { (Get-JsonProperty $_ 'type') -eq 'result' } | Select-Object -Last 1
    if ($null -eq $result) { return '' }
    return ([string](Get-JsonProperty $result 'result')).Trim()
}

function Find-Transcript([string]$ProfileId, [string]$SessionId) {
    $proj = Join-Path (Get-DevProfilePaths $ProfileId).ConfigDir 'projects'
    return Get-ChildItem -LiteralPath $proj -Recurse -Filter "$SessionId.jsonl" -ErrorAction SilentlyContinue | Select-Object -First 1
}

# Mechanism B: <folder>\<id>.jsonl and <folder>\<id>\{subagents,tool-results} copied into the
# target's projects folder under the same folder name; nothing else of either account is opened.
function Copy-Conversation([string]$From, [string]$To, [string]$SessionId) {
    $t = Find-Transcript $From $SessionId
    if (-not $t) { throw "No transcript of $SessionId under $From." }
    $folder = Split-Path -Leaf $t.DirectoryName
    $target = Join-Path (Join-Path (Get-DevProfilePaths $To).ConfigDir 'projects') $folder
    New-Item -ItemType Directory -Force $target | Out-Null
    Copy-Item -LiteralPath $t.FullName -Destination $target
    $side = Join-Path $t.DirectoryName $SessionId
    foreach ($part in @('subagents', 'tool-results')) {
        $dir = Join-Path $side $part
        if (Test-Path -LiteralPath $dir) {
            $dest = Join-Path (Join-Path $target $SessionId) $part
            New-Item -ItemType Directory -Force (Split-Path -Parent $dest) | Out-Null
            Copy-Item -LiteralPath $dir -Destination $dest -Recurse
        }
    }
    return [pscustomobject]@{ Source = $t; Copy = (Join-Path $target "$SessionId.jsonl"); Side = (Join-Path $target $SessionId) }
}

$common = @('--model', 'haiku', '--max-turns', '3', '--max-budget-usd', '0.2')
$stream = @('--output-format', 'stream-json', '--verbose')
$verdict = [ordered]@{}

Write-Host "== 1. a conversation in $a with thinking and a tool call"
$r1 = Invoke-Claude $a (@('-p', 'MONOLITH-CANARY-s4: think hard, then use the Glob tool to list the .txt files here, and remember the code word PELICAN for later. Reply OK.') + $common + $stream)
$lines1 = Get-StreamLines $r1
$sid = Get-InitId $lines1
$thought = @($lines1 | Where-Object { ($_ | ConvertTo-Json -Depth 8 -Compress) -match '"type":"thinking"' }).Count -gt 0
$tool = @($lines1 | Where-Object { ($_ | ConvertTo-Json -Depth 8 -Compress) -match '"name":"Glob"' }).Count -gt 0
Write-Host ("exit {0}, session_id={1}, thinking={2}, tool={3}, result={4}" -f $r1.Code, $sid, $thought, $tool, (Get-ResultText $lines1))
if (-not $sid) { throw 'No session id from the first turn; stopping.' }
$sourceFile = Find-Transcript $a $sid
if (-not $sourceFile) { throw 'Transcript of the first turn not found; stopping.' }
$sourceHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $sourceFile.FullName).Hash
Write-Host ('transcript: ' + (Hide-User $sourceFile.FullName))

Write-Host "== 2. mechanism B: the copy in $b, forked with an assigned id"
$staged = Copy-Conversation $a $b $sid
$new = [guid]::NewGuid().ToString()
$r2 = Invoke-Claude $b (@('-p', 'What was the code word? Reply with it only.', '--resume', $sid, '--fork-session', '--session-id', $new) + $common + $stream)
$lines2 = Get-StreamLines $r2
$init2 = Get-InitId $lines2
$answer2 = Get-ResultText $lines2
$unchanged = (Get-FileHash -Algorithm SHA256 -LiteralPath $sourceFile.FullName).Hash -eq $sourceHash
$underB = [bool](Find-Transcript $b $new)
$underA = [bool](Find-Transcript $a $new)
Write-Host ("exit {0}, init={1} (assigned {2}), answer={3}, A unchanged={4}, new under B={5}, under A={6}" -f $r2.Code, $init2, $new, $answer2, $unchanged, $underB, $underA)
$verdict['2 mechanism B'] = ($r2.Code -eq 0 -and $init2 -eq $new -and $answer2 -match 'PELICAN' -and $unchanged -and $underB -and -not $underA)

Write-Host '== 3. the copy deleted; the fork resumed by its id'
Remove-Item -LiteralPath $staged.Copy
if (Test-Path -LiteralPath $staged.Side) { Remove-Item -LiteralPath $staged.Side -Recurse }
$r3 = Invoke-Claude $b (@('-p', 'And the code word once more? Reply with it only.', '--resume', $new) + $common + $stream)
$lines3 = Get-StreamLines $r3
$answer3 = Get-ResultText $lines3
Write-Host ("exit {0}, answer={1}" -f $r3.Code, $answer3)
$verdict['3 self-contained'] = ($r3.Code -eq 0 -and $answer3 -match 'PELICAN')

Write-Host '== 4. mechanism A: the source file by its path, forked'
$r4 = Invoke-Claude $b (@('-p', 'What was the code word? Reply with it only.', '--resume', $sourceFile.FullName, '--fork-session') + $common + $stream)
$lines4 = Get-StreamLines $r4
$answer4 = Get-ResultText $lines4
$unchanged4 = (Get-FileHash -Algorithm SHA256 -LiteralPath $sourceFile.FullName).Hash -eq $sourceHash
Write-Host ("exit {0}, init={1}, answer={2}, A unchanged={3}" -f $r4.Code, (Get-InitId $lines4), $answer4, $unchanged4)
$verdict['4 mechanism A'] = ($r4.Code -eq 0 -and $answer4 -match 'PELICAN' -and $unchanged4)

Write-Host "== 5. get_usage in an empty chat of $b, before any message"
$request = '{"type":"control_request","request_id":"s4-usage","request":{"subtype":"get_usage"}}' + "`n"
$r5 = Invoke-Claude $b (@('-p', '--input-format', 'stream-json', '--session-id', ([guid]::NewGuid().ToString())) + $common + $stream) $request
$lines5 = Get-StreamLines $r5
$usage = $lines5 | Where-Object { (Get-JsonProperty $_ 'type') -eq 'control_response' } | Select-Object -First 1
$assistant = @($lines5 | Where-Object { (Get-JsonProperty $_ 'type') -eq 'assistant' }).Count
Write-Host ("exit {0}, control_response={1}, assistant messages={2}" -f $r5.Code, $(if ($usage) { $usage | ConvertTo-Json -Depth 6 -Compress } else { 'none' }), $assistant)
$verdict['5 get_usage'] = ($null -ne $usage -and $assistant -eq 0)

Write-Host "== 6. back: the conversation of $b copied into $a and forked there"
$back = Copy-Conversation $b $a $new
$newA = [guid]::NewGuid().ToString()
$r6 = Invoke-Claude $a (@('-p', 'Which code word did we agree on? Reply with it only.', '--resume', $new, '--fork-session', '--session-id', $newA) + $common + $stream)
$lines6 = Get-StreamLines $r6
$answer6 = Get-ResultText $lines6
Write-Host ("exit {0}, init={1} (assigned {2}), answer={3}" -f $r6.Code, (Get-InitId $lines6), $newA, $answer6)
$verdict['6 back'] = ($r6.Code -eq 0 -and (Get-InitId $lines6) -eq $newA -and $answer6 -match 'PELICAN')
Remove-Item -LiteralPath $back.Copy -ErrorAction SilentlyContinue
if (Test-Path -LiteralPath $back.Side) { Remove-Item -LiteralPath $back.Side -Recurse }

Write-Host '== verdict'
foreach ($k in $verdict.Keys) { Write-Host ('{0}: {1}' -f $k, $(if ($verdict[$k]) { 'pass' } else { 'FAIL' })) }
if ($verdict['2 mechanism B']) {
    Write-Host 'Mechanism B ships as built.'
    if ($verdict['3 self-contained']) { Write-Host 'Set STAGED_COPY_SELF_CONTAINED = true in crates/monolith-adapter-claude/src/stage.rs.' }
} elseif ($verdict['4 mechanism A']) {
    Write-Host 'Only mechanism A works: the first launch is to fork the source file by its path in place of a copy.'
} else {
    Write-Host 'Neither works: same-account rows become "New chat with a summary"; the move ships as hand-off only.'
}
