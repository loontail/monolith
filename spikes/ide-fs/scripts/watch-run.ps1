<#
.SYNOPSIS
  S-IDE-2 watcher storm (W2-14). Clones the repository into scratch, watches the clone with
  three watch_probe processes while `pnpm install` and `cargo build --workspace` run in it,
  then measures idle CPU with three watched roots. Writes phases.json and one JSON file per
  probe under <scratch>\watch\out\; scripts/analyze-watch.mjs summarises them.

.NOTES
  Only the clone and scratch folders are written; the source repository is only read by
  git clone. pnpm uses a store inside scratch. Delete <scratch>\watch afterwards (or pass
  -Cleanup to a later run).
#>
param(
    [string]$Source = 'E:\workspace\dardanus',
    [int]$IdleSecs = 60,
    [int]$IdleRootsSecs = 90,
    [switch]$Cleanup
)
$ErrorActionPreference = 'Stop'
$scratch = Join-Path $env:LOCALAPPDATA 'Dardanus-dev\scratch\w2-14'
$run = Join-Path $scratch 'watch'
# rmdir does not follow junctions (pnpm's node_modules is full of them); Remove-Item in
# Windows PowerShell 5.1 can.
function Remove-Tree([string]$dir) { if (Test-Path $dir) { & cmd.exe /d /c "rmdir /s /q `"$dir`"" } }
if ($Cleanup) {
    Remove-Tree $run
    Write-Host "removed $run"
    return
}
$probe = Join-Path $PSScriptRoot '..\src-tauri\target\release\watch_probe.exe' | Resolve-Path
$repo = Join-Path $run 'repo'
$out = Join-Path $run 'out'
$logs = Join-Path $run 'logs'
Remove-Tree $run
New-Item -ItemType Directory -Force $out, $logs | Out-Null

function Now-Ms { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
$phases = New-Object System.Collections.ArrayList
function Mark([string]$name, [scriptblock]$body) {
    $p = [ordered]@{ name = $name; startMs = (Now-Ms) }
    Write-Host ("{0:HH:mm:ss} phase {1}" -f (Get-Date), $name)
    $code = & $body
    $p.endMs = Now-Ms
    $p.exitCode = $code
    [void]$phases.Add($p)
}
function Run-Logged([string]$name, [string]$exe, [string[]]$argv, [string]$cwd) {
    $p = Start-Process -FilePath $exe -ArgumentList $argv -WorkingDirectory $cwd -NoNewWindow -PassThru `
        -RedirectStandardOutput (Join-Path $logs "$name.out.txt") -RedirectStandardError (Join-Path $logs "$name.err.txt")
    # Windows PowerShell 5.1 reports ExitCode only if the handle was read before the exit.
    $null = $p.Handle
    $p.WaitForExit()
    return $p.ExitCode
}

Write-Host "clone $Source -> $repo"
& git clone --quiet --no-hardlinks $Source $repo
if ($LASTEXITCODE -ne 0) { throw 'git clone failed' }
$commit = (& git -C $repo rev-parse --short HEAD).Trim()

# Three probes on the same clone: raw only; raw + debouncer (FileIdMap, the crate's Windows
# default); raw + debouncer (NoCache). Only the second writes latency marker files.
$probes = @(
    @('--label', 'raw'),
    @('--label', 'deb-fileid', '--debounce-ms', '100', '--cache', 'fileid', '--probe-every', '5'),
    @('--label', 'deb-nocache', '--debounce-ms', '100', '--cache', 'none')
) | ForEach-Object {
    $argv = @('--out', $out, '--root', $repo) + $_
    Start-Process -FilePath $probe -ArgumentList $argv -NoNewWindow -PassThru -RedirectStandardError (Join-Path $logs "probe-$($_[1]).err.txt")
}
Start-Sleep -Seconds 2

$pnpm = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue).Source
if (-not $pnpm) { $pnpm = (Get-Command pnpm).Source }
$cargo = (Get-Command cargo).Source
$git = (Get-Command git).Source
Mark 'idle-before' { Start-Sleep -Seconds ([int]($IdleSecs / 2)); 0 }
Mark 'pnpm-install' { Run-Logged 'pnpm-install' $pnpm @('install', '--frozen-lockfile', '--store-dir', (Join-Path $run 'pnpm-store')) $repo }
Mark 'idle-between' { Start-Sleep -Seconds 20; 0 }
Mark 'cargo-build' { Run-Logged 'cargo-build' $cargo @('build', '--workspace') $repo }
Mark 'idle-after' { Start-Sleep -Seconds $IdleSecs; 0 }
Mark 'git-status' { Run-Logged 'git-status' $git @('status', '--short') $repo }
Mark 'tail' { Start-Sleep -Seconds 5; 0 }
New-Item -ItemType File (Join-Path $out 'stop') -Force | Out-Null
$probes | ForEach-Object { $_.WaitForExit(60000) | Out-Null }
Remove-Item (Join-Path $out 'stop') -Force

# Idle CPU with three watched roots: the built clone plus two small trees.
$a = Join-Path $run 'roots\a'
$b = Join-Path $run 'roots\b'
foreach ($r in @($a, $b)) {
    New-Item -ItemType Directory -Force $r | Out-Null
    Copy-Item -Recurse -Force (Join-Path $repo 'crates') $r
}
$roots = @('--root', $repo, '--root', $a, '--root', $b)
$idle = @(
    @('--label', 'idle3-raw'),
    @('--label', 'idle3-deb-fileid', '--debounce-ms', '100', '--cache', 'fileid'),
    @('--label', 'idle3-deb-nocache', '--debounce-ms', '100', '--cache', 'none')
) | ForEach-Object {
    $argv = @('--out', $out, '--secs', "$IdleRootsSecs") + $roots + $_
    Start-Process -FilePath $probe -ArgumentList $argv -NoNewWindow -PassThru -RedirectStandardError (Join-Path $logs "probe-$($_[1]).err.txt")
}
Mark 'idle-three-roots' { $idle | ForEach-Object { $_.WaitForExit(($IdleRootsSecs + 600) * 1000) | Out-Null }; 0 }

$meta = [ordered]@{ commit = $commit; cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1).Name; logical = [Environment]::ProcessorCount; phases = $phases }
$meta | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 (Join-Path $out 'phases.json')
Write-Host "done: $out"
