<#
.SYNOPSIS
  S-IDE-2 follow-up (W2-14): does a watcher make `pnpm install` fail with a sharing
  violation? Uses the clone that watch-run.ps1 left in <scratch>\watch\repo. For each round
  and watcher mode (none, raw, deb-nocache, deb-fileid, or all3 = those three at once, as in
  watch-run.ps1), removes node_modules (rmdir, which does not follow junctions), starts the
  probes, runs `pnpm install` with the scratch store and records the exit code, the time and
  whether the error was os error 32.
#>
param(
    [int]$Rounds = 3,
    [string[]]$Modes = @('none', 'raw', 'deb-nocache', 'deb-fileid'),
    [string]$Tag = ''
)
$ErrorActionPreference = 'Stop'
# `-File` passes "a,b" as one string.
$Modes = @($Modes | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
$scratch = Join-Path $env:LOCALAPPDATA 'Monolith-dev\scratch\w2-14'
$run = Join-Path $scratch 'watch'
$repo = Join-Path $run 'repo'
$out = Join-Path $run 'contention'
if (-not (Test-Path $repo)) { throw "no clone at $repo; run watch-run.ps1 first" }
New-Item -ItemType Directory -Force $out | Out-Null
$probe = Join-Path $PSScriptRoot '..\src-tauri\target\release\watch_probe.exe' | Resolve-Path
$pnpm = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue).Source
if (-not $pnpm) { $pnpm = (Get-Command pnpm).Source }
$probeArgs = @{
    'raw'         = @()
    'deb-nocache' = @('--debounce-ms', '100', '--cache', 'none')
    'deb-fileid'  = @('--debounce-ms', '100', '--cache', 'fileid')
}
$sets = @{ 'none' = @(); 'all3' = @('raw', 'deb-nocache', 'deb-fileid') }
$rows = New-Object System.Collections.ArrayList
for ($r = 1; $r -le $Rounds; $r++) {
    foreach ($mode in $Modes) {
        foreach ($nm in @((Join-Path $repo 'node_modules'), (Join-Path $repo 'apps\desktop\node_modules'))) {
            if (Test-Path $nm) { & cmd.exe /d /c "rmdir /s /q `"$nm`"" }
        }
        $pout = Join-Path $out "$mode$Tag-$r"
        New-Item -ItemType Directory -Force $pout | Out-Null
        $members = if ($sets.ContainsKey($mode)) { $sets[$mode] } else { @($mode) }
        $ps = @()
        foreach ($m in $members) {
            $argv = @('--out', $pout, '--root', $repo, '--label', "$m-$r", '--secs', '900') + $probeArgs[$m]
            $ps += Start-Process -FilePath $probe -ArgumentList $argv -NoNewWindow -PassThru -RedirectStandardError (Join-Path $pout "probe-$m.err.txt")
        }
        if ($ps.Count) { Start-Sleep -Seconds 2 }
        $err = Join-Path $pout 'pnpm.err.txt'
        $t0 = Get-Date
        $ip = Start-Process -FilePath $pnpm -ArgumentList @('install', '--frozen-lockfile', '--store-dir', (Join-Path $run 'pnpm-store')) `
            -WorkingDirectory $repo -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $pout 'pnpm.out.txt') -RedirectStandardError $err
        # Windows PowerShell 5.1 reports ExitCode only if the handle was read before the exit.
        $null = $ip.Handle
        $ip.WaitForExit()
        $secs = ((Get-Date) - $t0).TotalSeconds
        $text = (Get-Content $err -Raw -ErrorAction SilentlyContinue) + (Get-Content (Join-Path $pout 'pnpm.out.txt') -Raw -ErrorAction SilentlyContinue)
        if ($ps.Count) {
            New-Item -ItemType File (Join-Path $pout 'stop') -Force | Out-Null
            $ps | ForEach-Object { $_.WaitForExit(120000) | Out-Null }
        }
        $row = [ordered]@{ round = $r; mode = $mode; exitCode = $ip.ExitCode; done = [bool]($text -match 'Done in'); secs = [math]::Round($secs, 1); osError32 = [bool]($text -match 'os error 32') }
        [void]$rows.Add($row)
        Write-Host ("{0:HH:mm:ss} round {1} {2,-12} exit {3} done {4} {5,6:N1} s os-error-32 {6}" -f (Get-Date), $r, $mode, $row.exitCode, $row.done, $row.secs, $row.osError32)
    }
}
$rows | ConvertTo-Json -Depth 3 | Set-Content -Encoding utf8 (Join-Path $out "contention$Tag.json")
