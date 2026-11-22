<#
.SYNOPSIS
    Fail when tracked or staged files contain personal data (docs/brief.md 12.5).

.DESCRIPTION
    Without -Staged: checks the working-tree content of every tracked file.
    With -Staged (the pre-commit hook): checks the staged blobs, read from the index
    (GIT_INDEX_FILE is honored), so the check sees exactly what the commit records.
    Submodule entries (gitlinks) are skipped.

    Rules:
      - docs/, fixtures/ and top-level *.md files: e-mail addresses (reserved example
        domains, SSH remotes such as git@host: or ssh://git@host/ and @2x-style asset
        names are allowed); C:\Users\<name>, /Users/<name> and sanitized C--Users-<name>
        paths whose user segment is not the placeholder <user>; UTF-16 text (save it as
        UTF-8: git and gitleaks treat it as binary); binary content other than images and
        fonts (PDFs and other binaries cannot be checked reliably). Images and fonts are
        scanned for the same rules in their raw bytes (metadata).
      - every file: the current Windows user name, profile folder name, computer name and
        DNS host name, read at run time and never stored in the repository. Binary files
        are checked in their raw bytes.
    Prints file:line (or file) and the rule for each hit. Exit code 1 when anything is found.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\scan-sensitive.ps1 [-Staged]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$staged = @($args | Where-Object { $_ -ieq '-Staged' }).Count -gt 0
$repo = Split-Path -Parent $PSScriptRoot
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

# Resolve git through command discovery: a bare 'git' in Process.Start would also search
# the current directory, where a planted git.exe could sit.
$gitExe = (Get-Command git -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source

$files = @()
if ($staged) {
    $raw = (& $gitExe -C $repo -c core.quotepath=false diff --cached --raw -z --no-renames --diff-filter=ACM) -join "`n"
    if ($LASTEXITCODE -ne 0) { throw 'git failed to list staged files.' }
    $parts = $raw -split "`0"
    for ($k = 0; $k + 1 -lt $parts.Count; $k += 2) {
        $meta = $parts[$k].Trim()
        $path = $parts[$k + 1]
        if (-not $meta -or -not $path) { continue }
        $fields = $meta.TrimStart(':') -split ' '
        if ($fields.Count -ge 2 -and $fields[1] -eq '160000') { continue }
        $files += $path
    }
} else {
    $files = @(& $gitExe -C $repo -c core.quotepath=false ls-files)
    if ($LASTEXITCODE -ne 0) { throw 'git failed to list files.' }
}

function Get-StagedBlob([string]$Path) {
    # Raw bytes of the staged blob ':<path>' from the current index.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $gitExe
    $quotedRepo = '"' + $repo.TrimEnd([char]'\') + '"'
    $quotedSpec = '":' + $Path.Replace('"', '\"') + '"'
    $psi.Arguments = "-C $quotedRepo cat-file blob $quotedSpec"
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $process = [System.Diagnostics.Process]::Start($psi)
    try {
        $stderr = $process.StandardError.ReadToEndAsync()
        $buffer = New-Object System.IO.MemoryStream
        $process.StandardOutput.BaseStream.CopyTo($buffer)
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw ("git cat-file failed for {0}: {1}" -f $Path, $stderr.Result) }
        return , $buffer.ToArray()
    } finally {
        $process.Dispose()
    }
}

function ConvertFrom-FileBytes([byte[]]$Bytes) {
    # Returns Kind (utf8 | utf16 | binary) and Text.
    $n = $Bytes.Length
    if ($n -ge 2 -and $Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xFE) {
        return [pscustomobject]@{ Kind = 'utf16'; Text = [System.Text.Encoding]::Unicode.GetString($Bytes, 2, $n - 2) }
    }
    if ($n -ge 2 -and $Bytes[0] -eq 0xFE -and $Bytes[1] -eq 0xFF) {
        return [pscustomobject]@{ Kind = 'utf16'; Text = [System.Text.Encoding]::BigEndianUnicode.GetString($Bytes, 2, $n - 2) }
    }
    $probe = [Math]::Min($n, 8192)
    $evenZeros = 0
    $oddZeros = 0
    $zeroPairs = 0
    for ($k = 0; $k -lt $probe; $k++) {
        if ($Bytes[$k] -eq 0) {
            if ($k % 2 -eq 1) { $oddZeros++ } else { $evenZeros++ }
            if ($k % 2 -eq 0 -and $k + 1 -lt $probe -and $Bytes[$k + 1] -eq 0) { $zeroPairs++ }
        }
    }
    $zeros = $evenZeros + $oddZeros
    if ($zeros -gt 0) {
        # BOM-less UTF-16: NULs on one parity only, and few aligned 00 00 pairs.
        $fewPairs = $zeroPairs -le [Math]::Max(1, [Math]::Floor($probe / 2) * 0.05)
        if ($fewPairs -and $oddZeros -ge 0.9 * $zeros -and $zeros -ge 2) {
            return [pscustomobject]@{ Kind = 'utf16'; Text = [System.Text.Encoding]::Unicode.GetString($Bytes) }
        }
        if ($fewPairs -and $evenZeros -ge 0.9 * $zeros -and $zeros -ge 2) {
            return [pscustomobject]@{ Kind = 'utf16'; Text = [System.Text.Encoding]::BigEndianUnicode.GetString($Bytes) }
        }
        return [pscustomobject]@{ Kind = 'binary'; Text = '' }
    }
    $offset = 0
    if ($n -ge 3 -and $Bytes[0] -eq 0xEF -and $Bytes[1] -eq 0xBB -and $Bytes[2] -eq 0xBF) { $offset = 3 }
    return [pscustomobject]@{ Kind = 'utf8'; Text = (New-Object System.Text.UTF8Encoding($false)).GetString($Bytes, $offset, $n - $offset) }
}

$emailRe = New-Object regex '(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})'
$winUserRe = New-Object regex '(?i)(?<![\p{L}\p{N}])[a-z]:(?:\\{1,4}|/)+users(?:\\{1,4}|/)+([\p{L}\p{N}][^\\/\s"''<>`*|:]*)'
$macUserRe = New-Object regex '/Users/([\p{L}\p{N}][^/\s"''<>`*|:]*)'
$sanitizedUserRe = New-Object regex '(?i)(?<![\p{L}\p{N}])[a-z]--users-([\p{L}\p{N}]+)'
$allowedSegments = @('public', 'default', 'all')
$binaryOk = @('.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.bmp', '.woff', '.woff2', '.ttf', '.otf')

$generic = @('user', 'users', 'admin', 'administrator', 'owner', 'dev', 'test', 'home', 'root', 'guest', 'default', 'public', 'desktop', 'pc', 'localhost')
$identityValues = New-Object 'System.Collections.Generic.List[string]'
$candidates = @($env:USERNAME, $env:COMPUTERNAME)
if ($env:USERPROFILE) { $candidates += (Split-Path -Leaf $env:USERPROFILE) }
try {
    $dns = [System.Net.Dns]::GetHostName()
    if ($dns) { $candidates += $dns; if ($dns.Contains('.')) { $candidates += $dns.Split('.')[0] } }
} catch { }
foreach ($value in $candidates) {
    if (-not $value -or $value.Length -lt 3 -or ($generic -contains $value.ToLowerInvariant())) { continue }
    if (@($identityValues | Where-Object { $_ -ieq $value }).Count -gt 0) { continue }
    $identityValues.Add($value)
}
$identityRes = @($identityValues | ForEach-Object { New-Object regex ('(?i)(?<![\p{L}\p{N}])' + [regex]::Escape($_) + '(?![\p{L}\p{N}])') })

function Test-InsideHttpUrl([string]$Line, [int]$Index) {
    # Only http(s) URLs with a host are exempt; file:// and editor URLs are not.
    $start = $Line.LastIndexOfAny([char[]]@(' ', "`t", '"', "'", '(', '<', '['), [Math]::Max(0, $Index - 1))
    $token = $Line.Substring($start + 1, $Index - $start - 1)
    return ($token -match '(?i)^https?://[^/]+')
}

function Get-StrictHits([string]$Line) {
    # Returns rule descriptions for e-mail addresses and user paths in one line.
    $found = New-Object 'System.Collections.Generic.List[string]'
    foreach ($m in $emailRe.Matches($Line)) {
        $domain = $m.Groups[2].Value.ToLowerInvariant()
        $after = $m.Index + $m.Length
        $before = $Line.Substring(0, $m.Index)
        $isGit = $m.Groups[1].Value -ceq 'git'
        $sshRemote = $isGit -and (($after -lt $Line.Length -and $Line[$after] -eq [char]':') -or $before -match '(?i)(^|[^A-Za-z0-9+.-])(git\+)?ssh(\+git)?://$')
        $reserved = $domain -match '(^|\.)example\.(com|org|net)$'
        $scaleSuffix = $domain -match '^\d+(\.\d+)?x\.[a-z0-9]+$'
        if (-not ($sshRemote -or $reserved -or $scaleSuffix)) { $found.Add(('e-mail address: {0}' -f $m.Value)) }
    }
    foreach ($m in $winUserRe.Matches($Line)) {
        if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant()) { $found.Add(('user path without the <user> placeholder: {0}' -f $m.Value)) }
    }
    foreach ($m in $macUserRe.Matches($Line)) {
        if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant() -and -not (Test-InsideHttpUrl $Line $m.Index)) {
            $found.Add(('user path without the <user> placeholder: {0}' -f $m.Value))
        }
    }
    foreach ($m in $sanitizedUserRe.Matches($Line)) {
        if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant()) { $found.Add(('sanitized user path without the placeholder: {0}' -f $m.Value)) }
    }
    return , $found
}

function Test-Identity([string]$Text) {
    foreach ($re in $identityRes) { if ($re.IsMatch($Text)) { return $true } }
    return $false
}

$hits = New-Object 'System.Collections.Generic.List[string]'
foreach ($rel in $files) {
    if (-not $rel) { continue }
    $relUnix = $rel -replace '\\', '/'
    $strict = $relUnix -match '^(docs|fixtures)/' -or $relUnix -match '^[^/]+\.md$'
    if ($staged) {
        $bytes = Get-StagedBlob $relUnix
    } else {
        $path = Join-Path $repo $rel
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        $bytes = [IO.File]::ReadAllBytes($path)
    }
    $decoded = ConvertFrom-FileBytes $bytes
    if ($decoded.Kind -eq 'binary') {
        $ext = [IO.Path]::GetExtension($relUnix).ToLowerInvariant()
        if ($strict -and $binaryOk -notcontains $ext) {
            $hits.Add(('{0}: binary content in docs/ or fixtures/ cannot be scanned; store text as UTF-8' -f $relUnix))
            continue
        }
        # Raw-byte views catch metadata (PNG text chunks, EXIF/XMP, font names).
        $views = @([System.Text.Encoding]::GetEncoding(28591).GetString($bytes), [System.Text.Encoding]::Unicode.GetString($bytes), [System.Text.Encoding]::BigEndianUnicode.GetString($bytes))
        foreach ($view in $views) {
            if ($strict) { foreach ($h in (Get-StrictHits $view)) { $hits.Add(('{0}: (binary metadata) {1}' -f $relUnix, $h)) } }
            if (Test-Identity $view) { $hits.Add(('{0}: (binary) contains this machine''s user or computer name' -f $relUnix)) }
        }
        continue
    }
    if ($decoded.Kind -eq 'utf16' -and $strict) {
        $hits.Add(('{0}: UTF-16 text; save it as UTF-8 (git and gitleaks treat UTF-16 as binary)' -f $relUnix))
    }
    $lines = $decoded.Text -split "`n"
    for ($n = 0; $n -lt $lines.Count; $n++) {
        $line = $lines[$n]
        if ($strict) { foreach ($h in (Get-StrictHits $line)) { $hits.Add(('{0}:{1}: {2}' -f $relUnix, ($n + 1), $h)) } }
        if (Test-Identity $line) { $hits.Add(('{0}:{1}: contains this machine''s user or computer name' -f $relUnix, ($n + 1))) }
    }
}

if ($hits.Count -gt 0) {
    $hits | Select-Object -Unique | ForEach-Object { Write-Host $_ }
    Write-Host ('scan-sensitive: {0} finding(s). Replace personal data with placeholders such as <user>.' -f @($hits | Select-Object -Unique).Count) -ForegroundColor Red
    exit 1
}
Write-Host ('scan-sensitive: OK ({0} files).' -f $files.Count)
exit 0
