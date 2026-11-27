# Shared helpers for Monolith development scripts (Windows PowerShell 5.1 and PowerShell 7).
#
# Implements docs/brief.md Appendix B (spawn environment) and the real-CLI run protocol
# of brief 10.1 for every real `claude` (and the dev app) started during development.
# Children are started with an explicit environment block and an explicitly quoted
# command line; this process's own environment and location are never changed.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI.

Set-StrictMode -Version 3.0

# Brief A.12: hard version gate for every claude.exe Monolith launches. Raised from
# 2.1.327 to 2.1.330 after B2 (CLN-14, CLN-102, CLN-103, CLN-121, CLN-44: known defects
# fixed in 2.1.328-2.1.330 that the chats depend on).
$script:GateVersion = [version]'2.1.330'

# Appendix B.2: removed from the base environment (names compared case-insensitively).
$script:RemovePrefixes = @('CLAUDE_', 'ANTHROPIC_', 'OTEL_', 'VSCODE_', 'TERM_PROGRAM', 'CCR_')
$script:RemoveNames = @(
    'CLAUDECODE', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID',
    # B2 (OTEL-24, ENV-86): beta tracing and trace-context variables that export or link
    # telemetry outside Monolith's control; CCR_* hosting variables (above) carry identity.
    'ENABLE_BETA_TRACING_DETAILED', 'BETA_TRACING_ENDPOINT', 'ENABLE_ENHANCED_TELEMETRY_BETA', 'TRACEPARENT', 'TRACESTATE'
)
# Kept from the user's own environment (the app's env.rs KEEP_FROM_BASE): the choice to keep no
# transcripts (B2 SET-20), where Git Bash is, and a corporate proxy's mTLS files (B2 ENV-59, ENV-86).
$script:KeepFromBase = @(
    'CLAUDE_CODE_SKIP_PROMPT_HISTORY', 'CLAUDE_CODE_GIT_BASH_PATH',
    'CLAUDE_CODE_CLIENT_CERT', 'CLAUDE_CODE_CLIENT_KEY', 'CLAUDE_CODE_CLIENT_KEY_PASSPHRASE'
)

# Appendix B.4: must never be present in a child environment. DISABLE_AUTOUPDATER is
# the only one B.2's prefixes do not already strip, so it is stripped explicitly
# (brief A.12: never set it) instead of aborting the run.
$script:NeverSet = @(
    'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_AGENT_SDK_VERSION', 'ANTHROPIC_CUSTOM_HEADERS',
    'CLAUDE_CODE_ATTRIBUTION_HEADER', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
    'CLAUDE_CODE_FORCE_SESSION_PERSISTENCE', 'DISABLE_AUTOUPDATER'
)
$script:StripFromBase = @('DISABLE_AUTOUPDATER')
# Dev hand-over variables that only clean-env.ps1 sets, after its own checks (-Harness, or
# a MONOLITH_DEV_CLAUDE_EXE=<fake-claude> or MONOLITH_DEV_GIT_TOOLS=<folder> assignment);
# never taken from the user's environment.
$script:CleanEnvOnlyNames = @(
    'MONOLITH_DEV_CLAUDE_EXE', 'MONOLITH_DEV_CLAUDE_SETTINGS', 'MONOLITH_DEV_SCRATCH_ROOT', 'MONOLITH_DEV_GIT_TOOLS'
)
# fake-claude's knobs (crates/fake-claude): clean-env.ps1 passes FAKE_CLAUDE_<NAME>=value
# assignments only next to a checked MONOLITH_DEV_CLAUDE_EXE=<fake-claude>; every name with
# this prefix is stripped from the user's environment, so only those assignments reach a child.
$script:FakeClaudeKnobPrefix = 'FAKE_CLAUDE_'

# Markers a parent Claude Code session or IDE terminal exports (Appendix B.2); asserted absent.
$script:ParentMarkers = @(
    'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED',
    'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_SSE_PORT',
    'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
    'CLAUDE_PID', 'AI_AGENT', 'ENABLE_IDE_INTEGRATION', 'TERMINAL_EMULATOR', 'WT_SESSION', 'WT_PROFILE_ID'
)

# Appendix B.3: extra variables come from an allowlist of non-secret names only.
$script:AssignAllowNames = @(
    'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CODE_BS_AS_CTRL_BACKSPACE', 'CLAUDE_CODE_NO_FLICKER',
    'CLAUDE_CODE_DISABLE_TERMINAL_TITLE', 'CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS', 'CLAUDE_CODE_ENABLE_TELEMETRY',
    'OTEL_METRICS_EXPORTER', 'OTEL_LOGS_EXPORTER', 'OTEL_EXPORTER_OTLP_PROTOCOL', 'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_METRIC_EXPORT_INTERVAL', 'OTEL_LOGS_EXPORT_INTERVAL', 'OTEL_METRICS_INCLUDE_ENTRYPOINT',
    'OTEL_LOG_MANAGED_SETTINGS', 'RUST_LOG', 'RUST_BACKTRACE', 'MONOLITH_HOME', 'MONOLITH_DEV_CDP',
    'MONOLITH_DEV_CAPTURE',
    # Dev-loop ports for a second app beside the user's (scripts/dev.mjs, roadmap 2.1).
    'MONOLITH_DEV_PORT', 'MONOLITH_DEV_CDP_PORT',
    # W3-07: debug builds launch chats without the Elicitation hook (ADR 0016) when it is 0.
    'MONOLITH_DEV_ELICITATION_HOOK'
)

# Appendix B.5: provider variables blanked through the per-session --settings file.
$script:ProviderGuardNames = @(
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
    'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
    # B2 (ENV-60..64, CLO-30): provider switches and header injection the brief's list missed.
    'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD', 'CLAUDE_CODE_USE_MANTLE'
)

# Subcommands of claude 2.1.330 (`claude --help` plus documented daemon/remote-control).
$script:ClaudeSubcommands = @(
    'agents', 'attach', 'auth', 'auto-mode', 'daemon', 'doctor', 'gateway', 'import', 'install', 'kill',
    'logs', 'mcp', 'plugin', 'plugins', 'purge', 'rc', 'remote-control', 'respawn', 'rm', 'setup-token',
    'stop', 'ultrareview', 'update', 'upgrade'
)

# Settings keys that run commands for credentials or force a login method; a caller's
# --settings must not bring them into a dev session (brief 3.2, 3.3, 5.3).
$script:ForbiddenSettingsKeys = @(
    'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper',
    'forceLoginMethod', 'forceLoginOrgUUID',
    # B2 (SET-13, CLI-25): keys that auto-answer, skip or expire CLI dialogs or override
    # the user's usage-limit choice (brief 3.4).
    'skipDangerousModePermissionPrompt', 'skipAutoPermissionPrompt', 'askUserQuestionTimeout',
    'dialogExpiry', 'autoContinueAtUsageLimit'
)
# Keys under "permissions" that a caller's --settings may not set (SET-13, CLM-17).
$script:ForbiddenPermissionKeys = @('denyInsteadOfPrompting', 'allowDangerouslySkipPermissions')

# A real claude.exe is a large native binary; launchers and shims (bun, scoop,
# chocolatey) are small executables that start it as a grandchild.
$script:MinimumClaudeExeBytes = 20MB

# Profile id used for CLAUDE_CONFIG_DIR when no -ProfileId is given, so that a claude
# started indirectly (by a harness or a wrapper) never lands in the default ~/.claude.
$script:SandboxProfileId = 'sandbox'

function Get-GateVersion { return $script:GateVersion }
function Get-SandboxProfileId { return $script:SandboxProfileId }

function Get-MonolithRepoRoot {
    # scripts\lib\MonolithDev.psm1 -> repository root
    return (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
}

function Get-MonolithDevRoot {
    # Brief 0.3: all dev and test data lives under %LOCALAPPDATA%\Monolith-dev.
    $base = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
    if (-not $base) { throw 'The LocalApplicationData folder could not be resolved.' }
    return (Join-Path $base 'Monolith-dev')
}

function Get-MapValue($Map, [string]$Name) {
    $value = $null
    if ($Map.TryGetValue($Name, [ref]$value)) { return $value }
    return $null
}

function Get-JsonProperty($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($property) { return $property.Value }
    return $null
}

function Initialize-NativeHelpers {
    if ('Monolith.Dev.Native' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace Monolith.Dev {
    public static class Native {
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

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);

        private const uint TokenQuery = 0x0008;
        private const uint TokenDuplicate = 0x0002;

        // The user's default environment block: what a fresh Explorer-launched process gets.
        public static Dictionary<string, string> GetDefaultEnvironment() {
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

        // While a console child runs, this process ignores Ctrl+C so the child alone
        // decides what Ctrl+C means. Set only after the child has started: the flag is
        // inherited by processes created while it is on.
        public static void IgnoreCtrlC(bool ignore) {
            SetConsoleCtrlHandler(IntPtr.Zero, ignore);
        }
    }
}
'@
}

function Assert-DevProfileId([string]$Id) {
    if ($Id -cnotmatch '^[a-z0-9][a-z0-9-]{0,31}$') {
        throw "Invalid dev profile id '$Id': use 1-32 lowercase letters, digits or dashes."
    }
}

function Get-DevProfilePaths([string]$Id) {
    Assert-DevProfileId $Id
    $root = Join-Path (Join-Path (Get-MonolithDevRoot) 'profiles') $Id
    return [pscustomobject]@{
        Id        = $Id
        Root      = $root
        ConfigDir = Join-Path $root 'claude'
        TmpDir    = Join-Path $root 'tmp'
    }
}

function Test-ProtectedDirectoryAcl([string]$Path) {
    # True when the DACL is protected and holds exactly: current user and SYSTEM,
    # Allow, FullControl, inherited by subfolders and files.
    $acl = Get-Acl -LiteralPath $Path
    if (-not $acl.AreAccessRulesProtected) { return $false }
    $expected = @([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18')
    $rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
    if ($rules.Count -ne 2) { return $false }
    $full = [System.Security.AccessControl.FileSystemRights]::FullControl
    $inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    $seen = @()
    foreach ($rule in $rules) {
        if ($rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { return $false }
        if ($expected -notcontains $rule.IdentityReference.Value) { return $false }
        if (($rule.FileSystemRights -band $full) -ne $full) { return $false }
        if ($rule.InheritanceFlags -ne $inherit) { return $false }
        if ($rule.PropagationFlags -ne [System.Security.AccessControl.PropagationFlags]::None) { return $false }
        $seen += $rule.IdentityReference.Value
    }
    return (@($seen | Sort-Object -Unique).Count -eq 2)
}

function Initialize-ProtectedDirectory([string]$Path) {
    # Brief 9.4: the current user SID and SYSTEM with full control, inheritance off.
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
    if (Test-ProtectedDirectoryAcl $Path) { return }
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
    if (-not (Test-ProtectedDirectoryAcl $Path)) { throw "Could not apply the protected DACL to $Path." }
}

function Initialize-DevProfile([string]$Id) {
    # Creates %LOCALAPPDATA%\Monolith-dev\profiles\<id>\{claude,tmp} under a protected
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
    # Appendix B.1: never this shell's environment.
    Initialize-NativeHelpers
    Write-Output -NoEnumerate ([Monolith.Dev.Native]::GetDefaultEnvironment())
}

function Test-RemovedName([string]$Name) {
    $upper = $Name.ToUpperInvariant()
    if ($script:KeepFromBase -contains $upper) { return $false }
    foreach ($prefix in $script:RemovePrefixes) {
        if ($upper.StartsWith($prefix, [StringComparison]::Ordinal)) { return $true }
    }
    if ($script:RemoveNames -contains $upper) { return $true }
    if ($script:CleanEnvOnlyNames -contains $upper) { return $true }
    if ($upper.StartsWith($script:FakeClaudeKnobPrefix, [StringComparison]::Ordinal)) { return $true }
    return ($script:StripFromBase -contains $upper)
}

function Test-AssignmentAllowed([string]$Name) {
    return ($script:AssignAllowNames -contains $Name.ToUpperInvariant())
}

function Test-FakeClaudeKnobName([string]$Name) {
    # FAKE_CLAUDE_<NAME>: letters, digits and underscores after the prefix (any case).
    return ($Name -match '^FAKE_CLAUDE_[A-Z0-9_]+\z')
}

function Split-FakeClaudeKnobs {
    # Splits NAME=VALUE assignments into Assignments (everything else, still subject to the
    # Appendix B.3 allowlist in New-MonolithChildEnvironment) and Knobs (FAKE_CLAUDE_* names
    # as given, with their values, in order). Knobs drive fake-claude only, so they are
    # refused unless -FakeClaudeAccepted says the same invocation carries a
    # MONOLITH_DEV_CLAUDE_EXE that Resolve-DevFakeClaudeExe accepted.
    param([string[]]$Assignments = @(), [switch]$FakeClaudeAccepted)
    $rest = New-Object 'System.Collections.Generic.List[string]'
    $knobs = New-Object 'System.Collections.Specialized.OrderedDictionary' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($assignment in @($Assignments)) {
        $eq = $assignment.IndexOf('=')
        $name = if ($eq -ge 1) { $assignment.Substring(0, $eq) } else { '' }
        if (-not (Test-FakeClaudeKnobName $name)) { $rest.Add($assignment); continue }
        if (-not $FakeClaudeAccepted) {
            throw ("Refusing to set {0}: FAKE_CLAUDE_* knobs are only for the dev app with the workspace-built fake-claude; pass them together with MONOLITH_DEV_CLAUDE_EXE=target\debug\fake-claude.exe (cargo build -p fake-claude)." -f $name)
        }
        if ($knobs.Contains($name)) { throw "Pass $name at most once." }
        $knobs.Add($name, $assignment.Substring($eq + 1))
    }
    return [pscustomobject]@{ Assignments = $rest.ToArray(); Knobs = $knobs }
}

function Assert-MonolithChildEnvironment($Vars) {
    foreach ($name in ($script:NeverSet + $script:ParentMarkers)) {
        if ($Vars.ContainsKey($name)) { throw "The child environment must not contain $name (brief Appendix B)." }
    }
    foreach ($name in @($Vars.Keys)) {
        if ($name -match '^(ANTHROPIC_|VSCODE_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_|CLAUDE_AGENT_SDK_)') {
            throw "The child environment must not contain $name (brief Appendix B)."
        }
    }
    if ((Get-MapValue $Vars 'TERM_PROGRAM') -cne 'Monolith') {
        throw 'TERM_PROGRAM must be Monolith (brief 3.3).'
    }
}

function New-MonolithChildEnvironment {
    # Builds the child environment per Appendix B. Returns Variables (case-insensitive
    # dictionary), Removed (names dropped from the user's default environment) and
    # ProfileId (the dev profile whose CLAUDE_CONFIG_DIR is set).
    param(
        [string]$ProfileId,
        [string[]]$Assignments = @(),
        [string]$TermProgramVersion = '0.0.0-dev'
    )
    if (-not $ProfileId) { $ProfileId = $script:SandboxProfileId }
    $base = Get-UserDefaultEnvironment
    $vars = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([StringComparer]::OrdinalIgnoreCase)
    $removed = New-Object 'System.Collections.Generic.List[string]'
    foreach ($name in $base.Keys) {
        if (Test-RemovedName $name) { $removed.Add($name) } else { $vars[$name] = $base[$name] }
    }
    $paths = Get-DevProfilePaths $ProfileId
    $vars['CLAUDE_CONFIG_DIR'] = $paths.ConfigDir
    $vars['CLAUDE_CODE_TMPDIR'] = $paths.TmpDir
    $vars['TERM'] = 'xterm-256color'
    $vars['COLORTERM'] = 'truecolor'
    $vars['TERM_PROGRAM'] = 'Monolith'
    $vars['TERM_PROGRAM_VERSION'] = $TermProgramVersion
    foreach ($assignment in @($Assignments)) {
        $eq = $assignment.IndexOf('=')
        if ($eq -lt 1) { throw "Expected NAME=VALUE, got '$assignment'." }
        $name = $assignment.Substring(0, $eq)
        if (-not (Test-AssignmentAllowed $name)) {
            throw ("Refusing to set {0}: only these non-secret names may be added (brief Appendix B.3): {1}" -f $name, ($script:AssignAllowNames -join ', '))
        }
        $vars[$name] = $assignment.Substring($eq + 1)
    }
    Assert-MonolithChildEnvironment $vars
    return [pscustomobject]@{ Variables = $vars; Removed = $removed.ToArray(); ProfileId = $ProfileId }
}

function Write-ProviderVariableNotice([string[]]$Removed) {
    # Notices go to stderr so that a caller parsing the child's stdout (JSON) is not disturbed.
    $provider = @($Removed | Where-Object { $_ -match '^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_)' })
    if ($provider.Count -gt 0) {
        [Console]::Error.WriteLine(('WARNING: Your user environment defines {0}; Monolith does not pass these to sessions.' -f ($provider -join ', ')))
    }
    if (@($Removed | Where-Object { $_ -ieq 'DISABLE_AUTOUPDATER' }).Count -gt 0) {
        [Console]::Error.WriteLine('WARNING: Your user environment defines DISABLE_AUTOUPDATER; Monolith never sets it, so it is not passed on (brief A.12).')
    }
}

function Test-ClaudeLauncher([string]$Exe) {
    # True when $Exe is not the real native claude.exe: not an .exe, an app execution
    # alias (reparse point, WindowsApps), a small launcher, or a scoop/bun shim (brief 6.5, A.12).
    if ([IO.Path]::GetExtension($Exe) -ine '.exe') { return $true }
    $item = Get-Item -LiteralPath $Exe -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $true }
    $windowsApps = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)) 'Microsoft\WindowsApps'
    if (Test-PathInside $Exe $windowsApps) { return $true }
    if ($item.Length -lt $script:MinimumClaudeExeBytes) { return $true }
    $dir = Split-Path -Parent $Exe
    return ((Test-Path -LiteralPath (Join-Path $dir 'claude.shim')) -or (Test-Path -LiteralPath (Join-Path $dir 'claude.bunx')))
}

function Get-HardLinkPaths([string]$Path) {
    # Every path (on the same volume) under which the file at $Path is hard-linked,
    # $Path included. A separate type, so a session that loaded an older module keeps working.
    if (-not ('Monolith.Dev.HardLinks' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace Monolith.Dev {
    public static class HardLinks {
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr FindFirstFileNameW(string fileName, uint flags, ref uint length, StringBuilder linkName);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool FindNextFileNameW(IntPtr findStream, ref uint length, StringBuilder linkName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FindClose(IntPtr findFile);

        private const int ErrorHandleEof = 38;

        // Volume-relative names (\dir\file.exe) of every hard link of the file.
        public static string[] GetNames(string path) {
            var names = new List<string>();
            var buffer = new StringBuilder(32768);
            uint length = (uint)buffer.Capacity;
            IntPtr find = FindFirstFileNameW(path, 0, ref length, buffer);
            if (find == new IntPtr(-1)) { throw new Win32Exception(Marshal.GetLastWin32Error()); }
            try {
                while (true) {
                    names.Add(buffer.ToString());
                    length = (uint)buffer.Capacity;
                    if (!FindNextFileNameW(find, ref length, buffer)) {
                        int error = Marshal.GetLastWin32Error();
                        if (error == ErrorHandleEof) { break; }
                        throw new Win32Exception(error);
                    }
                }
            } finally {
                FindClose(find);
            }
            return names.ToArray();
        }
    }
}
'@
    }
    # .NET resolves relative paths against its own current directory, not this location.
    if (-not [IO.Path]::IsPathRooted($Path)) { throw "Get-HardLinkPaths needs an absolute path, got '$Path'." }
    $full = [IO.Path]::GetFullPath($Path)
    $volume = [IO.Path]::GetPathRoot($full).TrimEnd([char[]]@('\', '/'))
    return @([Monolith.Dev.HardLinks]::GetNames($full) | ForEach-Object { $volume + $_ })
}

function Resolve-DevFakeClaudeExe {
    # Validates the value of a MONOLITH_DEV_CLAUDE_EXE=<path> assignment for the dev app
    # (debug builds run sessions with that executable instead of the installed CLI) and
    # returns its full path. Only the workspace-built fake-claude passes: a regular file
    # named fake-claude.exe directly in <repo>\target\debug or \release (or the same under
    # CARGO_TARGET_DIR), reached without symbolic links or junctions, hard-linked only
    # inside that target folder (cargo links it to deps\), and smaller than any real
    # claude.exe. A real claude install or a launcher never passes (brief 10.1).
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Path,
        [Parameter(Mandatory = $true)][string]$BaseDirectory
    )
    $separators = [char[]]@('\', '/')
    $roots = @([IO.Path]::GetFullPath((Join-Path (Get-MonolithRepoRoot) 'target')).TrimEnd($separators))
    if ($env:CARGO_TARGET_DIR) {
        $roots += [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $env:CARGO_TARGET_DIR)).TrimEnd($separators)
    }
    $allowed = @(foreach ($r in $roots) { foreach ($p in @('debug', 'release')) { Join-Path $r $p } })
    $refuse = {
        param([string]$Reason)
        throw ("Refusing MONOLITH_DEV_CLAUDE_EXE={0}: {1}. It may only name the workspace-built fake-claude (cargo build -p fake-claude): fake-claude.exe in {2}." -f $Path, $Reason, ($allowed -join ' or '))
    }
    if (-not $Path) { & $refuse 'the value is empty' }
    $full = $null
    try { $full = [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $Path)) } catch { & $refuse 'it is not a valid path' }
    if ([IO.Path]::GetFileName($full) -ine 'fake-claude.exe') { & $refuse "the file name is not fake-claude.exe ($full)" }
    $parent = [IO.Path]::GetDirectoryName($full).TrimEnd($separators)
    $root = $null
    foreach ($r in $roots) {
        foreach ($p in @('debug', 'release')) {
            if ($parent -ieq (Join-Path $r $p)) { $root = $r }
        }
    }
    if (-not $root) { & $refuse "$full is not directly in a target\debug or target\release folder of this workspace" }
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { & $refuse "$full does not exist" }
    foreach ($p in @($full, $parent, $root)) {
        $item = Get-Item -LiteralPath $p -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { & $refuse "$p is a symbolic link, junction or other reparse point" }
    }
    if ((Get-Item -LiteralPath $full -Force).Length -ge $script:MinimumClaudeExeBytes) {
        & $refuse "$full is as large as a real claude.exe"
    }
    $links = @()
    try { $links = @(Get-HardLinkPaths $full) } catch { & $refuse "its hard links cannot be listed ($($_.Exception.Message))" }
    foreach ($link in $links) {
        if (-not (Test-PathInside $link $root)) { & $refuse "it is hard-linked to $link, outside $root" }
    }
    return $full
}

function Resolve-DevGitToolsFolder {
    # Validates the value of a MONOLITH_DEV_GIT_TOOLS=<folder> assignment for the dev app
    # (debug builds take the programs beside git from it, and from nowhere else) and returns its
    # full path. Only the build output of this workspace passes: <repo>\target\debug or
    # \release (or the same under CARGO_TARGET_DIR) with the workspace-built fake-gcm.exe in it,
    # reached without symbolic links or junctions.
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Path,
        [Parameter(Mandatory = $true)][string]$BaseDirectory
    )
    $separators = [char[]]@('\', '/')
    $roots = @([IO.Path]::GetFullPath((Join-Path (Get-MonolithRepoRoot) 'target')).TrimEnd($separators))
    if ($env:CARGO_TARGET_DIR) {
        $roots += [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $env:CARGO_TARGET_DIR)).TrimEnd($separators)
    }
    $allowed = @(foreach ($r in $roots) { foreach ($p in @('debug', 'release')) { Join-Path $r $p } })
    $refuse = {
        param([string]$Reason)
        throw ("Refusing MONOLITH_DEV_GIT_TOOLS={0}: {1}. It may only name the folder of the workspace-built stand-ins (cargo build -p fake-git-tools): {2}." -f $Path, $Reason, ($allowed -join ' or '))
    }
    if (-not $Path) { & $refuse 'the value is empty' }
    $full = $null
    try { $full = [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $Path)).TrimEnd($separators) } catch { & $refuse 'it is not a valid path' }
    $known = @($allowed | Where-Object { $_ -ieq $full })
    if ($known.Count -eq 0) { & $refuse "$full is not a target\debug or target\release folder of this workspace" }
    $tool = Join-Path $full 'fake-gcm.exe'
    if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { & $refuse "$tool does not exist" }
    foreach ($p in @($tool, $full, [IO.Path]::GetDirectoryName($full))) {
        $item = Get-Item -LiteralPath $p -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { & $refuse "$p is a symbolic link, junction or other reparse point" }
    }
    return $full
}

function Invoke-CapturedScript {
    # Runs a PowerShell script in a child powershell.exe with this process's environment and
    # returns ExitCode, StdOut and StdErr separately (for scripts that parse JSON output).
    # -InputText is written to its stdin before stdin closes (a stream-json control request of
    # a spike; never a prompt into an interactive session).
    param([Parameter(Mandatory = $true)][string]$Script, [string[]]$Arguments = @(), [string]$WorkingDirectory = (Get-Location).ProviderPath, [string]$InputText = '')
    $envMap = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([StringComparer]::OrdinalIgnoreCase)
    $current = [Environment]::GetEnvironmentVariables([EnvironmentVariableTarget]::Process)
    foreach ($k in $current.Keys) { $envMap[[string]$k] = [string]$current[$k] }
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    return Invoke-ChildProcess -FilePath $ps -Arguments (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $Script) + @($Arguments)) -Environment $envMap -WorkingDirectory $WorkingDirectory -Capture -InputText $InputText
}

function ConvertFrom-JsonOutput([string]$Text) {
    # Parses CLI JSON output that may be preceded by other lines: starts at the first line
    # that begins with '{' or '['. Returns $null when nothing parses.
    if (-not $Text) { return $null }
    $lines = $Text -split "`r?`n"
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^\s*[\{\[]') {
            try { return (($lines[$i..($lines.Count - 1)] -join "`n") | ConvertFrom-Json) } catch { return $null }
        }
    }
    return $null
}

function Show-MonolithChildEnvironment($Child) {
    # Values are printed only for the names Monolith itself sets.
    $visible = @('TERM', 'COLORTERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_TMPDIR', 'MONOLITH_DEV_CLAUDE_EXE', 'MONOLITH_DEV_GIT_TOOLS')
    'Child environment: {0} variables, dev profile {1} (values shown only for names Monolith sets)' -f $Child.Variables.Count, $Child.ProfileId
    foreach ($name in @($Child.Variables.Keys | Sort-Object)) {
        if ($visible -contains $name) { '  {0}={1}' -f $name, $Child.Variables[$name] } else { '  {0}' -f $name }
    }
    $removedText = if ($Child.Removed.Count -gt 0) { (@($Child.Removed | Sort-Object)) -join ', ' } else { '(none)' }
    'Removed from the user environment: {0}' -f $removedText
}

function ConvertTo-CommandLineArgument([string]$Argument) {
    # Quotes one argument for CommandLineToArgvW / the MSVC runtime.
    if ($Argument.Length -gt 0 -and $Argument -notmatch '[\s"]') { return $Argument }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    $backslashes = 0
    foreach ($ch in $Argument.ToCharArray()) {
        if ($ch -eq [char]'\') { $backslashes++; continue }
        if ($ch -eq [char]'"') {
            [void]$sb.Append([char]'\', 2 * $backslashes + 1)
            [void]$sb.Append([char]'"')
            $backslashes = 0
            continue
        }
        if ($backslashes -gt 0) { [void]$sb.Append([char]'\', $backslashes); $backslashes = 0 }
        [void]$sb.Append($ch)
    }
    if ($backslashes -gt 0) { [void]$sb.Append([char]'\', 2 * $backslashes) }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Join-CommandLine([string[]]$Arguments) {
    return ((@($Arguments) | ForEach-Object { ConvertTo-CommandLineArgument $_ }) -join ' ')
}

function Invoke-ChildProcess {
    # Starts FilePath with exactly $Environment (no inheritance from this process) and a
    # correctly quoted command line. Interactive by default (shares this console; returns
    # the exit code); -Capture redirects stdin/stdout/stderr and returns them.
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [Parameter(Mandatory = $true)]$Environment,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [switch]$Capture,
        # With -Capture: written to stdin before it closes.
        [string]$InputText = ''
    )
    Initialize-NativeHelpers
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = Join-CommandLine $Arguments
    $psi.UseShellExecute = $false
    $psi.WorkingDirectory = $WorkingDirectory
    # .NET Framework throws on the first read of the environment when this process has
    # two names that differ only in case (e.g. http_proxy and HTTP_PROXY); the backing
    # dictionary is assigned before that, so a second read returns it.
    try { $null = $psi.EnvironmentVariables } catch { }
    $envMap = $psi.Environment
    if ($null -eq $envMap) { throw 'Cannot build the child environment block.' }
    $envMap.Clear()
    foreach ($name in $Environment.Keys) { $envMap[$name] = $Environment[$name] }
    if ($Capture) {
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        $psi.RedirectStandardInput = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.StandardOutputEncoding = $utf8
        $psi.StandardErrorEncoding = $utf8
        $psi.CreateNoWindow = $true
    }
    $process = [System.Diagnostics.Process]::Start($psi)
    try {
        if ($Capture) {
            if ($InputText) { $process.StandardInput.Write($InputText) }
            $process.StandardInput.Close()
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            $process.WaitForExit()
            return [pscustomobject]@{ ExitCode = $process.ExitCode; StdOut = $stdout.Result; StdErr = $stderr.Result }
        }
        [Monolith.Dev.Native]::IgnoreCtrlC($true)
        try { $process.WaitForExit() } finally { [Monolith.Dev.Native]::IgnoreCtrlC($false) }
        return $process.ExitCode
    } finally {
        $process.Dispose()
    }
}

function Resolve-CommandOnPath([string]$Name, $Environment, [string]$BaseDirectory) {
    # Resolves a command like CreateProcess/cmd would, against the child's Path and
    # PATHEXT (relative paths against $BaseDirectory), and accepts only .exe, .com,
    # .cmd and .bat targets.
    $pathext = @(((Get-MapValue $Environment 'PATHEXT') -split ';') | Where-Object { $_ })
    if ($pathext.Count -eq 0) { $pathext = @('.COM', '.EXE', '.BAT', '.CMD') }
    $ext = [IO.Path]::GetExtension($Name)
    $suffixes = @()
    if ($ext -and ($pathext -contains $ext)) { $suffixes = @('') } else { $suffixes = @('') + $pathext }
    $dirs = @()
    if ($Name.IndexOfAny([char[]]@('\', '/')) -ge 0) {
        $dirs = @('')
    } else {
        $dirs = @(((Get-MapValue $Environment 'Path') -split ';') | ForEach-Object { $_.Trim().Trim('"') } | Where-Object { $_ })
    }
    foreach ($dir in $dirs) {
        foreach ($suffix in $suffixes) {
            try {
                $candidate = if ($dir) { [IO.Path]::Combine($dir, $Name + $suffix) } else { [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $Name + $suffix)) }
            } catch { continue }
            if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
            $candidateExt = [IO.Path]::GetExtension($candidate).ToLowerInvariant()
            if (@('.exe', '.com', '.cmd', '.bat') -notcontains $candidateExt) {
                if ($suffix -eq '' -and $ext) {
                    throw "Refusing to run '$candidate': only .exe, .com, .cmd and .bat can be started (run scripts as 'powershell -NoProfile -File <script>')."
                }
                continue
            }
            return $candidate
        }
    }
    throw "'$Name' was not found on the user's PATH."
}

function Assert-BatchSafeArguments([string[]]$Arguments) {
    # cmd.exe re-parses the arguments of .cmd/.bat targets; refuse its metacharacters.
    foreach ($a in @($Arguments)) {
        if ($a -match '[&|<>^%!"\r\n]') {
            throw "Refusing to pass '$a' to a .cmd/.bat target: cmd.exe would interpret its special characters."
        }
    }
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

function Assert-ScratchWorkingDirectory([string]$Path) {
    # Brief 10.1: real claude runs only in throwaway folders under
    # %LOCALAPPDATA%\Monolith-dev\scratch, reached without junctions or symlinks.
    $devRoot = Get-MonolithDevRoot
    $scratch = Join-Path $devRoot 'scratch'
    $full = [IO.Path]::GetFullPath($Path)
    if (-not (Test-PathInside $full $scratch)) {
        throw "Refusing to run claude in '$full': use a throwaway folder under $scratch (brief 10.1)."
    }
    $dir = $full
    while ($dir) {
        if (Test-Path -LiteralPath $dir) {
            $item = Get-Item -LiteralPath $dir -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Refusing to run claude in '$full': '$dir' is a junction or symbolic link."
            }
        }
        if ($dir.TrimEnd([char]'\') -ieq $devRoot.TrimEnd([char]'\')) { break }
        $parent = Split-Path -Parent $dir
        if (-not $parent -or $parent -eq $dir) { break }
        $dir = $parent
    }
}

function Get-ClaudeInstallCandidates($Environment) {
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
    foreach ($dir in ((Get-MapValue $Environment 'Path') -split ';')) {
        $dir = $dir.Trim().Trim('"')
        if (-not $dir) { continue }
        try {
            & $add ([IO.Path]::Combine($dir, 'claude.exe'))
            if (Test-Path -LiteralPath ([IO.Path]::Combine($dir, 'claude.cmd')) -PathType Leaf) {
                & $add ([IO.Path]::Combine($dir, 'node_modules\@anthropic-ai\claude-code\bin\claude.exe'))
            }
        } catch { continue }
    }
    $userProfile = Get-MapValue $Environment 'USERPROFILE'
    if ($userProfile) { & $add ([IO.Path]::Combine($userProfile, '.local\bin\claude.exe')) }
    return $result.ToArray()
}

function Get-ClaudeVersion {
    param([string]$Exe, $Environment, [string]$WorkingDirectory)
    $r = Invoke-ChildProcess -FilePath $Exe -Arguments @('--version') -Environment $Environment -WorkingDirectory $WorkingDirectory -Capture
    if ($r.ExitCode -eq 0 -and $r.StdOut -match '(\d+)\.(\d+)\.(\d+)') {
        return [version]('{0}.{1}.{2}' -f $Matches[1], $Matches[2], $Matches[3])
    }
    throw "Could not read the version of $Exe (exit $($r.ExitCode))."
}

function Select-ClaudeExecutable {
    # Auto-detect: the first install at or above the gate. -AllowBelowGate (for
    # --version/--help only) falls back to the first readable install below it.
    param($Environment, [string]$Preferred, [switch]$AllowBelowGate, [string]$WorkingDirectory, [string]$BaseDirectory)
    $explicit = [bool]$Preferred
    if (-not $BaseDirectory) { $BaseDirectory = $WorkingDirectory }
    $candidates = @(if ($explicit) { [IO.Path]::GetFullPath([IO.Path]::Combine($BaseDirectory, $Preferred)) } else { Get-ClaudeInstallCandidates $Environment })
    if ($candidates.Count -eq 0) {
        throw 'No claude.exe found (PATH, the npm package, %USERPROFILE%\.local\bin).'
    }
    $below = New-Object 'System.Collections.Generic.List[object]'
    $report = New-Object 'System.Collections.Generic.List[string]'
    foreach ($exe in $candidates) {
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "File not found: $exe" }
        if ([IO.Path]::GetExtension($exe) -ine '.exe') {
            throw "Refusing to launch '$exe': start the real claude.exe, not a shim (brief 6.5)."
        }
        if (Test-ClaudeLauncher $exe) {
            if ($explicit) { throw "Refusing to launch '$exe': it is a launcher shim, not the real claude.exe (brief 6.5)." }
            $report.Add(('{0} (launcher shim, skipped)' -f $exe))
            continue
        }
        try {
            $version = Get-ClaudeVersion -Exe $exe -Environment $Environment -WorkingDirectory $WorkingDirectory
        } catch {
            if ($explicit) { throw }
            $report.Add(('{0} (unreadable)' -f $exe))
            continue
        }
        $report.Add(('{0} ({1})' -f $exe, $version))
        $entry = [pscustomobject]@{ Path = $exe; Version = $version }
        if ($version -ge $script:GateVersion) { return $entry }
        $below.Add($entry)
    }
    if ($AllowBelowGate -and $below.Count -gt 0) { return $below[0] }
    throw ('No claude.exe at or above {0}. Found: {1}. Update Claude Code first (brief A.12).' -f $script:GateVersion, ($report -join '; '))
}

function Get-ClaudeInvocationKind([string[]]$Arguments) {
    # 'info' (--version, or [subcommand ...] --help), 'subcommand' (an allowlisted
    # read-only or dev-profile maintenance subcommand), 'refused' (sign-in, install,
    # update, session-hosting or cloud subcommands: those run only by the user or through
    # a harness, brief 0.3/0.4), or 'session'.
    $a = @($Arguments)
    if ($a.Count -eq 1 -and @('--version', '-v') -ccontains $a[0]) { return 'info' }
    if ($a.Count -ge 1 -and @('--help', '-h') -ccontains $a[$a.Count - 1]) {
        $words = @()
        if ($a.Count -gt 1) { $words = @($a[0..($a.Count - 2)]) }
        if (@($words | Where-Object { $_ -cnotmatch '^[a-z][a-z-]*$' }).Count -eq 0) { return 'info' }
    }
    if ($a.Count -ge 1 -and $script:ClaudeSubcommands -ccontains $a[0]) {
        $second = if ($a.Count -ge 2) { $a[1] } else { '' }
        switch -CaseSensitive ($a[0]) {
            'auth' { if ($second -ceq 'status') { return 'subcommand' } }
            'agents' { if ($a -ccontains '--json') { return 'subcommand' } }
            { $_ -ceq 'plugin' -or $_ -ceq 'plugins' } { if (@('validate', 'details', 'test', 'list') -ccontains $second) { return 'subcommand' } }
            'mcp' { if (@('list', 'get') -ccontains $second) { return 'subcommand' } }
            { @('doctor', 'purge', 'logs', 'stop', 'kill', 'rm') -ccontains $_ } { return 'subcommand' }
        }
        return 'refused'
    }
    return 'session'
}

function ConvertFrom-JsonToDictionary([string]$Json) {
    if ($PSVersionTable.PSVersion.Major -ge 6) { return (ConvertFrom-Json -InputObject $Json -AsHashtable) }
    Add-Type -AssemblyName System.Web.Extensions
    $serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $serializer.MaxJsonLength = 8MB
    $value = $serializer.DeserializeObject($Json)
    if ($value -isnot [System.Collections.IDictionary]) { throw 'Settings JSON must be an object.' }
    return $value
}

function Format-JsonValue($Value) {
    # Minimal JSON writer for dictionaries, lists, strings, numbers, booleans and null.
    # PowerShell stores its own objects in object-typed collections as PSObject
    # wrappers, which JavaScriptSerializer cannot serialize, so values are unwrapped here.
    if ($null -eq $Value) { return 'null' }
    $v = $Value.PSObject.BaseObject
    if ($v -is [string] -or $v -is [char]) {
        $sb = New-Object System.Text.StringBuilder
        [void]$sb.Append('"')
        foreach ($ch in ([string]$v).ToCharArray()) {
            $code = [int]$ch
            if ($ch -eq [char]'"') { [void]$sb.Append('\"') }
            elseif ($ch -eq [char]'\') { [void]$sb.Append('\\') }
            elseif ($code -lt 0x20) { [void]$sb.Append(('\u{0:x4}' -f $code)) }
            else { [void]$sb.Append($ch) }
        }
        [void]$sb.Append('"')
        return $sb.ToString()
    }
    if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
    if ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal] -or $v -is [single] -or
        $v -is [int16] -or $v -is [byte] -or $v -is [uint32] -or $v -is [uint64]) {
        return [Convert]::ToString($v, [Globalization.CultureInfo]::InvariantCulture)
    }
    if ($v -is [System.Collections.IDictionary]) {
        $items = foreach ($key in @($v.Keys)) { (Format-JsonValue ([string]$key)) + ':' + (Format-JsonValue $v[$key]) }
        return '{' + (@($items) -join ',') + '}'
    }
    if ($v -is [System.Collections.IEnumerable]) {
        $items = foreach ($item in $v) { Format-JsonValue $item }
        return '[' + (@($items) -join ',') + ']'
    }
    throw ("Cannot write a {0} as JSON." -f $v.GetType().FullName)
}

function ConvertTo-JsonText($Value) {
    if ($PSVersionTable.PSVersion.Major -ge 6) { return (ConvertTo-Json -InputObject $Value -Depth 64 -Compress) }
    return (Format-JsonValue $Value)
}

function Split-SettingsArgument([string[]]$Arguments, [string]$BaseDirectory) {
    # Removes one --settings <value> / --settings=<value> from the claude arguments.
    # Returns Rest (remaining arguments) and Settings (JSON text, or $null).
    $rest = New-Object 'System.Collections.Generic.List[string]'
    $settings = $null
    $a = @($Arguments)
    $i = 0
    while ($i -lt $a.Count) {
        $value = $null
        if ($a[$i] -ceq '--settings') {
            if ($i + 1 -ge $a.Count) { throw '--settings needs a value.' }
            $value = $a[$i + 1]
            $i += 2
        } elseif ($a[$i].StartsWith('--settings=', [StringComparison]::Ordinal)) {
            $value = $a[$i].Substring(11)
            $i++
        } else {
            $rest.Add($a[$i])
            $i++
            continue
        }
        if ($null -ne $settings) { throw 'Pass --settings at most once.' }
        if ($value.TrimStart().StartsWith('{')) {
            $settings = $value
        } else {
            $file = if ([IO.Path]::IsPathRooted($value)) { $value } else { Join-Path $BaseDirectory $value }
            $settings = [IO.File]::ReadAllText($file)
        }
    }
    return [pscustomobject]@{ Rest = $rest.ToArray(); Settings = $settings }
}

function New-DevSettingsGuardJson([string]$UserSettingsJson) {
    # Appendix B.5 and A.1 for dev sessions: inline --settings JSON that pins retention
    # and blanks provider variables, merged over any --settings the caller passed. Inline
    # (not a file) because background sessions re-read --settings when the supervisor
    # restarts them. The caller's env block passes the same allowlist as NAME=VALUE
    # (Appendix B.3) and credential/login keys are refused, so --settings cannot
    # reintroduce what the environment rules remove. It holds no secrets.
    $settings = if ($UserSettingsJson) { ConvertFrom-JsonToDictionary $UserSettingsJson } else { @{} }
    foreach ($key in @($settings.Keys)) {
        foreach ($forbidden in $script:ForbiddenSettingsKeys) {
            if ([string]$key -ieq $forbidden) { throw "Refusing --settings with '$key' (credential, login or dialog-answering key; brief 3.2, 3.4, 5.3)." }
        }
    }
    $permKey = @($settings.Keys | Where-Object { [string]$_ -ieq 'permissions' })
    foreach ($pk in $permKey) {
        $perms = $settings[$pk]
        if ($perms -is [System.Collections.IDictionary]) {
            foreach ($key in @($perms.Keys)) {
                if ($script:ForbiddenPermissionKeys -contains [string]$key) { throw "Refusing --settings with permissions.$key (brief 3.4, 3.7)." }
                if ([string]$key -ieq 'defaultMode' -and [string]$perms[$key] -ieq 'bypassPermissions') { throw 'Refusing --settings with permissions.defaultMode bypassPermissions (brief 3.7).' }
            }
        }
    }
    $envKey = @($settings.Keys | Where-Object { [string]$_ -ieq 'env' })
    if ($envKey.Count -gt 1) { throw 'Refusing --settings with more than one env block.' }
    $guarded = New-Object 'System.Collections.Generic.Dictionary[string,object]'
    if ($envKey.Count -eq 1) {
        $userEnv = $settings[$envKey[0]]
        if ($userEnv -isnot [System.Collections.IDictionary]) { throw 'The env block in --settings must be an object.' }
        foreach ($name in @($userEnv.Keys)) {
            if (-not (Test-AssignmentAllowed ([string]$name))) {
                throw ("Refusing --settings env name {0}: only these may be added (brief Appendix B.3): {1}" -f $name, ($script:AssignAllowNames -join ', '))
            }
            if (@($guarded.Keys | Where-Object { $_ -ieq [string]$name }).Count -gt 0) { throw "Refusing --settings: env name $name appears twice." }
            $guarded[[string]$name] = $userEnv[$name]
        }
        [void]$settings.Remove($envKey[0])
    }
    foreach ($name in $script:ProviderGuardNames) { $guarded[$name] = '' }
    $settings['env'] = $guarded
    $settings['cleanupPeriodDays'] = 3650
    $json = ConvertTo-JsonText $settings
    if ($json.Length -gt 30000) { throw 'The merged --settings JSON is too long for a command line; keep caller settings small.' }
    return $json
}

function Assert-NoProjectSettings([string]$WorkingDirectory) {
    # Scratch folders must not carry their own Claude Code settings: they could switch
    # billing or endpoints around the guard (brief 4.4, Appendix B.5).
    foreach ($name in @('settings.json', 'settings.local.json')) {
        if (Test-Path -LiteralPath (Join-Path (Join-Path $WorkingDirectory '.claude') $name)) {
            throw "Refusing to run claude in '$WorkingDirectory': it contains .claude\$name."
        }
    }
}

function Test-BareFlag([string[]]$Arguments) {
    foreach ($a in @($Arguments)) {
        if ($a -ceq '--bare' -or $a.StartsWith('--bare=', [StringComparison]::Ordinal)) { return $true }
    }
    return $false
}

function Assert-DevProfileSignedIn {
    # Brief 5.3 / Appendix B.6 for dev sessions: `claude auth status` with the exact
    # child environment must report a claude.ai login in this profile's config folder.
    # Only authMethod and configDirectory are read; nothing from the output is printed.
    param([string]$Exe, $Environment, $Paths, [string]$WorkingDirectory)
    $r = Invoke-ChildProcess -FilePath $Exe -Arguments @('auth', 'status', '--json') -Environment $Environment -WorkingDirectory $WorkingDirectory -Capture
    $status = ConvertFrom-JsonOutput $r.StdOut
    if ($r.ExitCode -ne 0 -or $null -eq $status) {
        throw ("Dev profile '{0}' is not signed in (claude auth status exit {1}). The user signs it in with scripts\login-profile.ps1 {0}." -f $Paths.Id, $r.ExitCode)
    }
    $method = [string](Get-JsonProperty $status 'authMethod')
    $configDir = [string](Get-JsonProperty $status 'configDirectory')
    if ($method -cne 'claude.ai') {
        throw ("Dev profile '{0}' uses authMethod '{1}', not claude.ai; refusing to start (brief 5.3)." -f $Paths.Id, $method)
    }
    $separators = [char[]]@('\', '/')
    $want = [IO.Path]::GetFullPath($Paths.ConfigDir).TrimEnd($separators)
    $got = if ($configDir) { [IO.Path]::GetFullPath($configDir).TrimEnd($separators) } else { '' }
    if ($got -ine $want) {
        throw ("claude auth status reports configDirectory '{0}', expected '{1}'; refusing to start (brief 5.3)." -f $got, $want)
    }
}

Export-ModuleMember -Function Get-GateVersion, Get-SandboxProfileId, Get-MonolithRepoRoot, Get-MonolithDevRoot,
    Get-MapValue, Get-JsonProperty, Assert-DevProfileId, Get-DevProfilePaths, Test-ProtectedDirectoryAcl,
    Initialize-ProtectedDirectory, Initialize-DevProfile, Get-UserDefaultEnvironment, Test-RemovedName,
    Test-AssignmentAllowed, Assert-MonolithChildEnvironment, New-MonolithChildEnvironment,
    Write-ProviderVariableNotice, Show-MonolithChildEnvironment, ConvertTo-CommandLineArgument, Join-CommandLine,
    Invoke-ChildProcess, Resolve-CommandOnPath, Assert-BatchSafeArguments, Test-IsClaudeCommand, Test-PathInside,
    Assert-ScratchWorkingDirectory, Get-ClaudeInstallCandidates, Get-ClaudeVersion, Select-ClaudeExecutable,
    Get-ClaudeInvocationKind, Split-SettingsArgument, New-DevSettingsGuardJson, Assert-NoProjectSettings,
    Test-BareFlag, Assert-DevProfileSignedIn, Test-ClaudeLauncher, Invoke-CapturedScript, ConvertFrom-JsonOutput,
    Get-HardLinkPaths, Resolve-DevFakeClaudeExe, Resolve-DevGitToolsFolder, Test-FakeClaudeKnobName,
    Split-FakeClaudeKnobs
