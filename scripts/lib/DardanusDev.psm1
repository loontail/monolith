# Shared helpers for Dardanus development scripts (Windows PowerShell 5.1 and PowerShell 7).
#
# Implements the spawn-environment rules of docs/brief.md Appendix B for every real
# `claude` (and the dev app) started during development, plus dev-profile paths.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.

Set-StrictMode -Version 3.0

# Brief A.12: hard version gate for every claude.exe Dardanus launches.
$script:GateVersion = [version]'2.1.327'

# Appendix B.2: removed from the base environment (names compared case-insensitively).
$script:RemovePrefixes = @('CLAUDE_', 'ANTHROPIC_', 'OTEL_', 'VSCODE_', 'TERM_PROGRAM')
$script:RemoveNames = @('CLAUDECODE', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID')

# Appendix B.4: must never be present in a child environment.
$script:NeverSet = @(
    'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_AGENT_SDK_VERSION', 'ANTHROPIC_CUSTOM_HEADERS',
    'CLAUDE_CODE_ATTRIBUTION_HEADER', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
    'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE', 'DISABLE_AUTOUPDATER'
)

# Markers a parent Claude Code session or IDE terminal exports (Appendix B.2); asserted absent.
$script:ParentMarkers = @(
    'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED',
    'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SSE_PORT',
    'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
    'CLAUDE_PID', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID'
)

# Extra NAME=VALUE assignments must not reintroduce markers, credentials, provider or
# endpoint switches, or OTEL content logging (Appendix B.3/B.4, brief A.6 and 9.3:
# tokens never travel on command lines).
$script:AssignDenyPatterns = @(
    '^ANTHROPIC_', '^CLAUDECODE$', '^CLAUDE_CODE_OAUTH_', '^CLAUDE_CODE_USE_',
    '^CLAUDE_CODE_ENTRYPOINT$', '^CLAUDE_CODE_CHILD_', '^CLAUDE_CODE_SESSION_',
    '^CLAUDE_CODE_MESSAGING_', '^CLAUDE_CODE_SSE_PORT$', '^CLAUDE_CODE_EXECPATH$',
    '^CLAUDE_CODE_ENABLE_TASKS$', '^CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING$',
    '^CLAUDE_AGENT_SDK_', '^CLAUDE_PID$', '^CLAUDE_CONFIG_DIR$', '^CLAUDE_CODE_TMPDIR$',
    '^VSCODE_', '^TERM_PROGRAM', '^TERMINAL_EMULATOR$', '^WT_', '^AI_AGENT$', '^ENABLE_IDE_INTEGRATION$',
    '^OTEL_LOG_(USER_PROMPTS|ASSISTANT_RESPONSES|TOOL_DETAILS|TOOL_CONTENT|RAW_API_BODIES)$',
    '^OTEL_EXPORTER_OTLP_(.+_)?HEADERS$',
    '(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|KEY)($|_)'
)

function Get-GateVersion { return $script:GateVersion }

function Get-DardanusRepoRoot {
    # scripts\lib\DardanusDev.psm1 -> repository root
    return (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
}

function Get-DardanusDevRoot {
    # Brief 0.3: all dev and test data lives under %LOCALAPPDATA%\Dardanus-dev.
    $base = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
    if (-not $base) { throw 'The LocalApplicationData folder could not be resolved.' }
    return (Join-Path $base 'Dardanus-dev')
}

function Get-MapValue($Map, [string]$Name) {
    $value = $null
    if ($Map.TryGetValue($Name, [ref]$value)) { return $value }
    return $null
}

function Assert-DevProfileId([string]$Id) {
    if ($Id -cnotmatch '^[a-z0-9][a-z0-9-]{0,31}$') {
        throw "Invalid dev profile id '$Id': use 1-32 lowercase letters, digits or dashes."
    }
}

function Get-DevProfilePaths([string]$Id) {
    Assert-DevProfileId $Id
    $root = Join-Path (Join-Path (Get-DardanusDevRoot) 'profiles') $Id
    return [pscustomobject]@{
        Id        = $Id
        Root      = $root
        ConfigDir = Join-Path $root 'claude'
        TmpDir    = Join-Path $root 'tmp'
    }
}

function Initialize-ProtectedDirectory([string]$Path) {
    # Brief 9.4: the current user SID and SYSTEM with full control, inheritance off.
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
    if ((Get-Acl -LiteralPath $Path).AreAccessRulesProtected) { return }
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $system = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-18')
    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    foreach ($sid in @($user, $system)) {
        $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
            $sid,
            [System.Security.AccessControl.FileSystemRights]::FullControl,
            $inherit,
            [System.Security.AccessControl.PropagationFlags]::None,
            [System.Security.AccessControl.AccessControlType]::Allow)
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Initialize-DevProfile([string]$Id) {
    # Creates %LOCALAPPDATA%\Dardanus-dev\profiles\<id>\{claude,tmp} under a protected
    # profiles\ folder and the profile's settings.json (brief 5.2 steps 1-2). Never
    # writes .claude.json or anything credential-related.
    $paths = Get-DevProfilePaths $Id
    Initialize-ProtectedDirectory (Split-Path -Parent $paths.Root)
    foreach ($dir in @($paths.Root, $paths.ConfigDir, $paths.TmpDir)) {
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
    }
    $settings = Join-Path $paths.ConfigDir 'settings.json'
    if (-not (Test-Path -LiteralPath $settings)) {
        # Keep transcripts: the CLI's own startup sweep would delete old ones (brief 5.6).
        $json = "{`n  `"cleanupPeriodDays`": 3650`n}`n"
        [IO.File]::WriteAllText($settings, $json, (New-Object System.Text.UTF8Encoding($false)))
    }
    return $paths
}

function Get-UserDefaultEnvironment {
    # Appendix B.1: the user's default environment block, i.e. what a fresh
    # Explorer-launched process gets (CreateEnvironmentBlock with bInherit = FALSE),
    # never this shell's environment.
    if (-not ('Dardanus.Dev.UserEnvironment' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Dardanus.Dev {
    public static class UserEnvironment {
        [DllImport("userenv.dll", SetLastError = true)]
        private static extern bool CreateEnvironmentBlock(out IntPtr environment, IntPtr token, bool inherit);

        [DllImport("userenv.dll", SetLastError = true)]
        private static extern bool DestroyEnvironmentBlock(IntPtr environment);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        private const uint TokenQuery = 0x0008;
        private const uint TokenDuplicate = 0x0002;

        public static Dictionary<string, string> GetDefault() {
            IntPtr token;
            if (!OpenProcessToken(GetCurrentProcess(), TokenQuery | TokenDuplicate, out token)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            try {
                IntPtr block;
                if (!CreateEnvironmentBlock(out block, token, false)) {
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                }
                try {
                    var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    IntPtr cursor = block;
                    while (true) {
                        string entry = Marshal.PtrToStringUni(cursor);
                        if (string.IsNullOrEmpty(entry)) { break; }
                        int eq = entry.IndexOf('=', 1);
                        if (eq > 0) { result[entry.Substring(0, eq)] = entry.Substring(eq + 1); }
                        cursor = new IntPtr(cursor.ToInt64() + (entry.Length + 1) * 2);
                    }
                    return result;
                } finally {
                    DestroyEnvironmentBlock(block);
                }
            } finally {
                CloseHandle(token);
            }
        }
    }
}
'@
    }
    Write-Output -NoEnumerate ([Dardanus.Dev.UserEnvironment]::GetDefault())
}

function Test-RemovedName([string]$Name) {
    $upper = $Name.ToUpperInvariant()
    foreach ($prefix in $script:RemovePrefixes) {
        if ($upper.StartsWith($prefix, [StringComparison]::Ordinal)) { return $true }
    }
    return ($script:RemoveNames -contains $upper)
}

function Test-AssignmentDenied([string]$Name) {
    $upper = $Name.ToUpperInvariant()
    if ($script:NeverSet -contains $upper) { return $true }
    foreach ($pattern in $script:AssignDenyPatterns) {
        if ($upper -match $pattern) { return $true }
    }
    return $false
}

function Assert-DardanusChildEnvironment($Vars) {
    foreach ($name in ($script:NeverSet + $script:ParentMarkers)) {
        if ($Vars.ContainsKey($name)) { throw "The child environment must not contain $name (brief Appendix B)." }
    }
    foreach ($name in @($Vars.Keys)) {
        if ($name -match '^(?i)(ANTHROPIC_|VSCODE_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_|CLAUDE_AGENT_SDK_)') {
            throw "The child environment must not contain $name (brief Appendix B)."
        }
    }
    if ((Get-MapValue $Vars 'TERM_PROGRAM') -cne 'Dardanus') {
        throw 'TERM_PROGRAM must be Dardanus (brief 3.3).'
    }
}

function New-DardanusChildEnvironment {
    # Builds the child environment per Appendix B. Returns Variables (case-insensitive
    # dictionary) and Removed (names dropped from the user's default environment).
    param(
        [string]$ProfileId,
        [string[]]$Assignments = @(),
        [string]$TermProgramVersion = '0.0.0-dev'
    )
    $base = Get-UserDefaultEnvironment
    $vars = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([StringComparer]::OrdinalIgnoreCase)
    $removed = New-Object 'System.Collections.Generic.List[string]'
    foreach ($name in $base.Keys) {
        if (Test-RemovedName $name) { $removed.Add($name) } else { $vars[$name] = $base[$name] }
    }
    if ($ProfileId) {
        $paths = Get-DevProfilePaths $ProfileId
        $vars['CLAUDE_CONFIG_DIR'] = $paths.ConfigDir
        $vars['CLAUDE_CODE_TMPDIR'] = $paths.TmpDir
    }
    $vars['TERM'] = 'xterm-256color'
    $vars['COLORTERM'] = 'truecolor'
    $vars['TERM_PROGRAM'] = 'Dardanus'
    $vars['TERM_PROGRAM_VERSION'] = $TermProgramVersion
    foreach ($assignment in $Assignments) {
        $eq = $assignment.IndexOf('=')
        if ($eq -lt 1) { throw "Expected NAME=VALUE, got '$assignment'." }
        $name = $assignment.Substring(0, $eq)
        if ($name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw "Invalid variable name '$name'." }
        if (Test-AssignmentDenied $name) {
            throw "Refusing to set $name (marker, credential, provider, token or content-logging variable; brief Appendix B)."
        }
        $vars[$name] = $assignment.Substring($eq + 1)
    }
    Assert-DardanusChildEnvironment $vars
    return [pscustomobject]@{ Variables = $vars; Removed = $removed.ToArray() }
}

function Write-ProviderVariableNotice([string[]]$Removed) {
    $provider = @($Removed | Where-Object { $_ -match '^(?i)(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_)' })
    if ($provider.Count -gt 0) {
        Write-Warning ('Your user environment defines {0}; Dardanus does not pass these to sessions.' -f ($provider -join ', '))
    }
}

function Show-DardanusChildEnvironment($Child) {
    # Values are printed only for the names Dardanus itself sets.
    $visible = @('TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR')
    'Child environment: {0} variables (values shown only for names Dardanus sets)' -f $Child.Variables.Count
    foreach ($name in ($Child.Variables.Keys | Sort-Object)) {
        if ($visible -contains $name) { '  {0}={1}' -f $name, $Child.Variables[$name] } else { '  {0}' -f $name }
    }
    $removedText = if ($Child.Removed.Count -gt 0) { ($Child.Removed | Sort-Object) -join ', ' } else { '(none)' }
    'Removed from the user environment: {0}' -f $removedText
}

function Set-ProcessEnvironment($Vars) {
    # Replaces this process's environment so that children inherit exactly $Vars.
    # Only for dedicated script processes (powershell -NoProfile -File ...).
    $current = [Environment]::GetEnvironmentVariables([EnvironmentVariableTarget]::Process)
    foreach ($key in @($current.Keys)) {
        $name = [string]$key
        if (-not $Vars.ContainsKey($name)) {
            [Environment]::SetEnvironmentVariable($name, $null, [EnvironmentVariableTarget]::Process)
        }
    }
    foreach ($name in $Vars.Keys) {
        [Environment]::SetEnvironmentVariable($name, $Vars[$name], [EnvironmentVariableTarget]::Process)
    }
}

function Resolve-CommandOnPath([string]$Name, $Vars) {
    # Resolves a command against the child environment's Path and PATHEXT.
    if ($Name.IndexOfAny([char[]]@('\', '/')) -ge 0) {
        $full = [IO.Path]::GetFullPath($Name)
        if (Test-Path -LiteralPath $full -PathType Leaf) { return $full }
        throw "File not found: $Name"
    }
    $extensions = @('')
    if (-not [IO.Path]::HasExtension($Name)) {
        $pathext = Get-MapValue $Vars 'PATHEXT'
        $extensions = @(($pathext -split ';') | Where-Object { $_ })
        if ($extensions.Count -eq 0) { $extensions = @('.COM', '.EXE', '.BAT', '.CMD') }
    }
    foreach ($dir in ((Get-MapValue $Vars 'Path') -split ';')) {
        $dir = $dir.Trim().Trim('"')
        if (-not $dir) { continue }
        foreach ($ext in $extensions) {
            try { $candidate = [IO.Path]::Combine($dir, $Name + $ext) } catch { continue }
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }
    throw "'$Name' was not found on the user's PATH."
}

function Test-IsClaudeCommand([string]$Name) {
    return ([IO.Path]::GetFileNameWithoutExtension($Name) -ieq 'claude')
}

function Test-PathInside([string]$Child, [string]$Parent) {
    $separators = [char[]]@('\', '/')
    $c = [IO.Path]::GetFullPath($Child).TrimEnd($separators) + '\'
    $p = [IO.Path]::GetFullPath($Parent).TrimEnd($separators) + '\'
    return $c.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)
}

function Get-ClaudeInstallCandidates($Vars) {
    # Brief A.12 detection: PATH order (real claude.exe files; npm claude.cmd shims are
    # mapped to the package's claude.exe), then the native install. Never returns shims.
    $result = New-Object 'System.Collections.Generic.List[string]'
    $seen = @{}
    $add = {
        param([string]$Path)
        if ($Path -and (Test-Path -LiteralPath $Path -PathType Leaf)) {
            $full = [IO.Path]::GetFullPath($Path)
            $key = $full.ToLowerInvariant()
            if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; $result.Add($full) }
        }
    }
    foreach ($dir in ((Get-MapValue $Vars 'Path') -split ';')) {
        $dir = $dir.Trim().Trim('"')
        if (-not $dir) { continue }
        try {
            & $add ([IO.Path]::Combine($dir, 'claude.exe'))
            if (Test-Path -LiteralPath ([IO.Path]::Combine($dir, 'claude.cmd')) -PathType Leaf) {
                & $add ([IO.Path]::Combine($dir, 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'))
            }
        } catch { continue }
    }
    $userProfile = Get-MapValue $Vars 'USERPROFILE'
    if ($userProfile) { & $add ([IO.Path]::Combine($userProfile, '.local\bin\claude.exe')) }
    return $result.ToArray()
}

function Get-ClaudeVersion([string]$Exe) {
    # Runs '<exe> --version' with the current process environment; call
    # Set-ProcessEnvironment first so the probe itself runs clean.
    # Windows PowerShell 5.1 turns redirected native stderr into terminating errors under 'Stop'.
    $ErrorActionPreference = 'Continue'
    $output = (& $Exe --version 2>$null | Out-String)
    if ($output -match '(\d+)\.(\d+)\.(\d+)') {
        return [version]('{0}.{1}.{2}' -f $Matches[1], $Matches[2], $Matches[3])
    }
    throw "Could not read the version of $Exe."
}

function Select-ClaudeExecutable {
    # Picks the first candidate at or above the gate (or the -Preferred path).
    param($Vars, [string]$Preferred, [switch]$AllowBelowGate)
    $candidates = @(if ($Preferred) { [IO.Path]::GetFullPath($Preferred) } else { Get-ClaudeInstallCandidates $Vars })
    if ($candidates.Count -eq 0) {
        throw 'No claude.exe found (PATH, the npm package, %USERPROFILE%\.local\bin).'
    }
    $seen = @()
    foreach ($exe in $candidates) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "File not found: $exe" }
        if ([IO.Path]::GetExtension($exe) -ine '.exe') {
            throw "Refusing to launch '$exe': start the real claude.exe, not a shim (brief 6.5)."
        }
        $version = Get-ClaudeVersion $exe
        $seen += ('{0} ({1})' -f $exe, $version)
        if ($AllowBelowGate -or $version -ge $script:GateVersion) {
            return [pscustomobject]@{ Path = $exe; Version = $version }
        }
    }
    throw ('No claude.exe at or above {0}. Found: {1}. Update Claude Code first (brief A.12).' -f $script:GateVersion, ($seen -join '; '))
}

Export-ModuleMember -Function Get-GateVersion, Get-DardanusRepoRoot, Get-DardanusDevRoot, Get-MapValue,
    Assert-DevProfileId, Get-DevProfilePaths, Initialize-ProtectedDirectory, Initialize-DevProfile,
    Get-UserDefaultEnvironment, Test-RemovedName, Test-AssignmentDenied, Assert-DardanusChildEnvironment,
    New-DardanusChildEnvironment, Write-ProviderVariableNotice, Show-DardanusChildEnvironment,
    Set-ProcessEnvironment, Resolve-CommandOnPath, Test-IsClaudeCommand, Test-PathInside,
    Get-ClaudeInstallCandidates, Get-ClaudeVersion, Select-ClaudeExecutable
