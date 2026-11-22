<#
.SYNOPSIS
    Fail when tracked files contain personal data (docs/brief.md 12.5).

.DESCRIPTION
    Checks tracked files (or, with -Staged, the staged ones; their working-tree content):
      - docs/, fixtures/ and top-level *.md files: e-mail addresses (example.com, .org and
        .net are allowed) and C:\Users\<name> or /Users/<name> paths whose user segment
        is not the placeholder <user>;
      - every text file: the current Windows user name and computer name, read at run
        time and never stored in the repository.
    Prints file:line and the rule for each hit. Exit code 1 when anything is found.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\scan-sensitive.ps1 [-Staged]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$staged = @($args | Where-Object { $_ -ieq '-Staged' }).Count -gt 0
$repo = Split-Path -Parent $PSScriptRoot
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$files = if ($staged) {
    @(& git -C $repo -c core.quotepath=false diff --cached --name-only --diff-filter=ACMR)
} else {
    @(& git -C $repo -c core.quotepath=false ls-files)
}
if ($LASTEXITCODE -ne 0) { throw 'git failed to list files.' }

$emailRe = New-Object regex '[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})'
$winUserRe = New-Object regex '(?i)\b[a-z]:(?:\\{1,2}|/)users(?:\\{1,2}|/)(?!<user>)([a-z0-9][^\\/\s"''<>`*]*)'
$macUserRe = New-Object regex '/Users/(?!<user>)([A-Za-z0-9][^/\s"''<>`*]*)'
$allowedSegments = @('public', 'default', 'all')
$allowedEmailDomains = @('example.com', 'example.org', 'example.net')

$generic = @('user', 'users', 'admin', 'administrator', 'owner', 'dev', 'test', 'home', 'root', 'guest', 'default', 'public', 'desktop', 'pc')
$identityRes = @()
foreach ($value in @($env:USERNAME, $env:COMPUTERNAME)) {
    if ($value -and $value.Length -ge 3 -and ($generic -notcontains $value.ToLowerInvariant())) {
        $identityRes += New-Object regex ('(?i)(?<![A-Za-z0-9])' + [regex]::Escape($value) + '(?![A-Za-z0-9])')
    }
}

$hits = New-Object 'System.Collections.Generic.List[string]'
foreach ($rel in $files) {
    if (-not $rel) { continue }
    $path = Join-Path $repo $rel
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    $info = Get-Item -LiteralPath $path
    if ($info.Length -gt 8MB) { continue }
    $bytes = [IO.File]::ReadAllBytes($path)
    $probe = [Math]::Min($bytes.Length, 8192)
    if ($probe -gt 0 -and [Array]::IndexOf($bytes, [byte]0, 0, $probe) -ge 0) { continue }
    $text = (New-Object System.Text.UTF8Encoding($false)).GetString($bytes)
    $relUnix = $rel -replace '\\', '/'
    $strict = $relUnix -match '^(docs|fixtures)/' -or $relUnix -match '^[^/]+\.md$'
    $lines = $text -split "`n"
    for ($n = 0; $n -lt $lines.Count; $n++) {
        $line = $lines[$n]
        if ($strict) {
            foreach ($m in $emailRe.Matches($line)) {
                if ($allowedEmailDomains -notcontains $m.Groups[1].Value.ToLowerInvariant()) {
                    $hits.Add(('{0}:{1}: e-mail address: {2}' -f $relUnix, ($n + 1), $m.Value))
                }
            }
            foreach ($re in @($winUserRe, $macUserRe)) {
                foreach ($m in $re.Matches($line)) {
                    if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant()) {
                        $hits.Add(('{0}:{1}: user path without the <user> placeholder: {2}' -f $relUnix, ($n + 1), $m.Value))
                    }
                }
            }
        }
        foreach ($re in $identityRes) {
            if ($re.IsMatch($line)) {
                $hits.Add(('{0}:{1}: contains this machine''s user or computer name' -f $relUnix, ($n + 1)))
            }
        }
    }
}

if ($hits.Count -gt 0) {
    $hits | ForEach-Object { Write-Host $_ }
    Write-Host ('scan-sensitive: {0} finding(s). Replace personal data with placeholders such as <user>.' -f $hits.Count) -ForegroundColor Red
    exit 1
}
Write-Host ('scan-sensitive: OK ({0} files).' -f $files.Count)
exit 0
