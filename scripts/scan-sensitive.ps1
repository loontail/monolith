<#
.SYNOPSIS
    Fail when tracked or staged files contain personal data (docs/brief.md 12.5).

.DESCRIPTION
    Without -Staged: checks the working-tree content of every tracked file.
    With -Staged (the pre-commit hook): checks the staged blobs, read from the index
    (GIT_INDEX_FILE is honored), so the check sees exactly what the commit records.

    Rules:
      - docs/, fixtures/ and top-level *.md files: e-mail addresses (example.com, .org
        and .net, and SSH remotes such as git@host: are allowed); C:\Users\<name>,
        /Users/<name> and sanitized C--Users-<name> paths whose user segment is not the
        placeholder <user>; UTF-16 text (save it as UTF-8: git and gitleaks treat it as
        binary); binary content other than images, PDFs and fonts.
      - every text file (UTF-8 or UTF-16): the current Windows user name and computer
        name, read at run time and never stored in the repository.
    Prints file:line and the rule for each hit. Exit code 1 when anything is found.

.NOTES
    Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\scan-sensitive.ps1 [-Staged]
#>

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

$staged = @($args | Where-Object { $_ -ieq '-Staged' }).Count -gt 0
$repo = Split-Path -Parent $PSScriptRoot
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

$files = @(if ($staged) {
    & git -C $repo -c core.quotepath=false diff --cached --name-only --diff-filter=ACMR
} else {
    & git -C $repo -c core.quotepath=false ls-files
})
if ($LASTEXITCODE -ne 0) { throw 'git failed to list files.' }

function Get-StagedBlob([string]$Path) {
    # Raw bytes of the staged blob ':<path>' from the current index.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'git'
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
    $zeros = 0
    $oddZeros = 0
    for ($k = 0; $k -lt $probe; $k++) {
        if ($Bytes[$k] -eq 0) { $zeros++; if ($k % 2 -eq 1) { $oddZeros++ } }
    }
    if ($zeros -gt 0) {
        if ($probe -ge 4 -and $oddZeros -ge [Math]::Floor($probe / 2) * 0.6) {
            return [pscustomobject]@{ Kind = 'utf16'; Text = [System.Text.Encoding]::Unicode.GetString($Bytes) }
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
$allowedEmailDomains = @('example.com', 'example.org', 'example.net')
$binaryOk = @('.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.bmp', '.pdf', '.woff', '.woff2', '.ttf', '.otf')

$generic = @('user', 'users', 'admin', 'administrator', 'owner', 'dev', 'test', 'home', 'root', 'guest', 'default', 'public', 'desktop', 'pc')
$identityRes = @()
foreach ($value in @($env:USERNAME, $env:COMPUTERNAME)) {
    if ($value -and $value.Length -ge 3 -and ($generic -notcontains $value.ToLowerInvariant())) {
        $identityRes += New-Object regex ('(?i)(?<![\p{L}\p{N}])' + [regex]::Escape($value) + '(?![\p{L}\p{N}])')
    }
}

function Test-InsideUrl([string]$Line, [int]$Index) {
    $start = $Line.LastIndexOfAny([char[]]@(' ', "`t", '"', "'", '(', '<', '['), [Math]::Max(0, $Index - 1))
    $token = $Line.Substring($start + 1, $Index - $start - 1)
    return $token.Contains('://')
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
        }
        continue
    }
    if ($decoded.Kind -eq 'utf16' -and $strict) {
        $hits.Add(('{0}: UTF-16 text; save it as UTF-8 (git and gitleaks treat UTF-16 as binary)' -f $relUnix))
    }
    $lines = $decoded.Text -split "`n"
    for ($n = 0; $n -lt $lines.Count; $n++) {
        $line = $lines[$n]
        if ($strict) {
            foreach ($m in $emailRe.Matches($line)) {
                $domain = $m.Groups[2].Value.ToLowerInvariant()
                $after = $m.Index + $m.Length
                $sshRemote = ($m.Groups[1].Value -ceq 'git') -and $after -lt $line.Length -and $line[$after] -eq [char]':'
                if ($allowedEmailDomains -notcontains $domain -and -not $sshRemote) {
                    $hits.Add(('{0}:{1}: e-mail address: {2}' -f $relUnix, ($n + 1), $m.Value))
                }
            }
            foreach ($m in $winUserRe.Matches($line)) {
                if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant()) {
                    $hits.Add(('{0}:{1}: user path without the <user> placeholder: {2}' -f $relUnix, ($n + 1), $m.Value))
                }
            }
            foreach ($m in $macUserRe.Matches($line)) {
                if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant() -and -not (Test-InsideUrl $line $m.Index)) {
                    $hits.Add(('{0}:{1}: user path without the <user> placeholder: {2}' -f $relUnix, ($n + 1), $m.Value))
                }
            }
            foreach ($m in $sanitizedUserRe.Matches($line)) {
                if ($allowedSegments -notcontains $m.Groups[1].Value.ToLowerInvariant()) {
                    $hits.Add(('{0}:{1}: sanitized user path without the placeholder: {2}' -f $relUnix, ($n + 1), $m.Value))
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
