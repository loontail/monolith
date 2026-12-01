// Windows calls of the development scripts: the user's default environment block as
// CreateEnvironmentBlock builds it, the user's LocalApplicationData known folder, a registry
// value, and the protected DACL of the dev profiles folder. The programs are Windows' own
// (Windows PowerShell 5.1 for the Win32 and .NET calls, reg.exe), started by absolute path. The
// parsers are pure and run (in tests) on any OS.

import { spawnSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

import { EnvMap } from './dev-env.mjs';

/** The Windows folder. */
export function systemRoot() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  if (!isAbsolute(root)) throw new Error(`SystemRoot is not an absolute path: ${root}`);
  return root;
}

/** A program of System32, by absolute path. */
export const system32 = (name) => join(systemRoot(), 'System32', name);

/** Windows PowerShell 5.1, part of every Windows 10 and 11. */
export const windowsPowerShell = () => system32(join('WindowsPowerShell', 'v1.0', 'powershell.exe'));

// --- Windows PowerShell ---------------------------------------------------------------------

// A helper script prints one line: a marker and the base64 of its UTF-8 result (or of why it
// failed), so the console's code page never touches the text.
const RESULT = 'MONOLITH-RESULT';
const FAILURE = 'MONOLITH-FAILURE';

/**
 * The whole script for `body`: PowerShell lines that leave a string in $result. They stand at
 * the start of their lines, so a here-string's closing '@ may be among them.
 */
export function powerShellScript(body) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'function Write-MonolithLine([string]$Marker, [string]$Text) {',
    "  [Console]::Out.Write($Marker + ' ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text)) + [char]10)",
    '}',
    'try {',
    '$result = $null',
    body,
    `Write-MonolithLine '${RESULT}' ([string]$result)`,
    '} catch {',
    `Write-MonolithLine '${FAILURE}' ($_.Exception.Message)`,
    'exit 1',
    '}',
  ].join('\n');
}

/** { ok, text } of the marked line in a helper's output, or null when there is none. */
export function parsePowerShellOutput(stdout) {
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const m = /^(MONOLITH-RESULT|MONOLITH-FAILURE)(?: ([A-Za-z0-9+/]*={0,2}))?$/.exec(line.trim());
    if (m) return { ok: m[1] === RESULT, text: Buffer.from(m[2] ?? '', 'base64').toString('utf8') };
  }
  return null;
}

/** The error text of PowerShell's stderr, which it writes as CLIXML when started this way. */
export function powerShellErrorText(stderr) {
  const text = String(stderr ?? '');
  if (!text.startsWith('#< CLIXML')) return text.trim();
  return [...text.matchAll(/<S S="Error">([^<]*)<\/S>/g)]
    .map((m) => m[1])
    .join('')
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/** A string as a PowerShell expression, through base64: none of its characters is parsed. */
export const powerShellString = (text) =>
  `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(String(text), 'utf8').toString('base64')}'))`;

/**
 * This process's environment for the helper, without PSModulePath: a PowerShell 7 shell sets
 * one whose modules Windows PowerShell cannot load. Nothing else of it reaches what the helpers
 * report: CreateEnvironmentBlock (bInherit FALSE) and the known folders do not read it.
 */
function helperEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PSMODULEPATH'));
}

/** Runs `body` (see powerShellScript) in Windows PowerShell and returns its $result. */
export function runPowerShell(body, what) {
  // Encoded, so no quoting of the command line can change the script.
  const encoded = Buffer.from(powerShellScript(body), 'utf16le').toString('base64');
  const r = spawnSync(windowsPowerShell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    env: helperEnvironment(),
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
    windowsHide: true,
  });
  if (r.error) throw new Error(`cannot run Windows PowerShell (${windowsPowerShell()}) for ${what}: ${r.error.message}`);
  const out = parsePowerShellOutput(r.stdout);
  // The result line is printed only after the whole body ran.
  if (out?.ok) return out.text;
  const why = out && !out.ok ? out.text : powerShellErrorText(r.stderr) || `exit ${r.status ?? r.signal}`;
  throw new Error(`Windows PowerShell failed for ${what}: ${why}`);
}

// --- The user's default environment ---------------------------------------------------------

// The block CreateEnvironmentBlock builds for this process's user with bInherit FALSE: what a
// fresh Explorer-started process gets, never this process's environment. Its entries come back
// joined by NUL, as the block holds them.
const DEFAULT_BLOCK_SCRIPT = `Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace MonolithDev {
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

        public static string DefaultBlock() {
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
                    var text = new StringBuilder();
                    IntPtr cursor = block;
                    while (true) {
                        string entry = Marshal.PtrToStringUni(cursor);
                        if (string.IsNullOrEmpty(entry)) { break; }
                        text.Append(entry).Append('\\0');
                        cursor = new IntPtr(cursor.ToInt64() + (entry.Length + 1) * 2);
                    }
                    return text.ToString();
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
$result = [MonolithDev.UserEnvironment]::DefaultBlock()`;

/**
 * An environment block's NUL-separated NAME=VALUE entries as an EnvMap (names without case).
 * A name ends at the first '=' after its first character, as in "=C:=C:\\".
 */
export function parseEnvironmentBlock(text) {
  const env = new EnvMap([], { caseInsensitive: true });
  for (const entry of String(text).split('\0')) {
    const eq = entry.indexOf('=', 1);
    if (eq < 1) continue;
    env.set(entry.slice(0, eq), entry.slice(eq + 1));
  }
  return env;
}

/** Names every default environment block holds; a block without one of them is refused. */
export const DEFAULT_BLOCK_NAMES = ['SystemRoot', 'Path', 'USERPROFILE', 'USERNAME'];

/** `env` (from parseEnvironmentBlock), when it holds every name of DEFAULT_BLOCK_NAMES. */
export function assertDefaultBlock(env) {
  const missing = DEFAULT_BLOCK_NAMES.filter((name) => !env.get(name));
  if (missing.length > 0) {
    throw new Error(`the user's default environment block has no ${missing.join(', ')}; refusing to build a child environment from it`);
  }
  return env;
}

let defaultEnvironment = null;

/** The user's default environment (Appendix B.1), read once per process; a copy each call. */
export function windowsDefaultEnvironment() {
  defaultEnvironment ??= assertDefaultBlock(parseEnvironmentBlock(runPowerShell(DEFAULT_BLOCK_SCRIPT, "the user's default environment block")));
  return defaultEnvironment.clone();
}

// --- The user's LocalApplicationData folder -------------------------------------------------

/** The known folder's path, when it is a full Windows path (a drive's or a share's). */
export function parseKnownFolder(text) {
  if (!/^(?:[A-Za-z]:\\|\\\\[^\\])/.test(text)) throw new Error(`the LocalApplicationData folder could not be resolved (got '${text}')`);
  return text;
}

/** The user's LocalApplicationData known folder, read now (no process's %LOCALAPPDATA%). */
export function readKnownLocalAppData() {
  return parseKnownFolder(
    runPowerShell('$result = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)', "the user's LocalApplicationData folder"),
  );
}

let localAppData = null;

/** The user's LocalApplicationData known folder, read once per process. */
export function knownLocalAppData() {
  localAppData ??= readKnownLocalAppData();
  return localAppData;
}

// --- The registry ---------------------------------------------------------------------------

/**
 * The values of the key `reg query <key>` printed (its subkeys are left out), as a Map of name
 * to { type: 'sz' | 'expand' | 'other', value }. Only for values of plain ASCII text: reg.exe
 * prints in the console's code page.
 */
export function parseRegQuery(text) {
  const values = new Map();
  let keys = 0;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^HKEY_/.test(line)) {
      keys += 1;
      if (keys > 1) break;
      continue;
    }
    const m = /^ {4}(.+?) {4}(REG_[A-Z0-9_]+)(?: {4}(.*))?$/.exec(line);
    if (!m || keys !== 1 || m[1] === '(Default)') continue;
    const type = m[2] === 'REG_SZ' ? 'sz' : m[2] === 'REG_EXPAND_SZ' ? 'expand' : 'other';
    values.set(m[1], { type, value: m[3] ?? '' });
  }
  return values;
}

/** Values of a key through `reg query` (ASCII values only); an empty Map when the key is missing. */
export function regQueryValues(key) {
  const r = spawnSync(system32('reg.exe'), ['query', key], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw new Error(`cannot run reg.exe: ${r.error.message}`);
  return r.status === 0 ? parseRegQuery(r.stdout) : new Map();
}

// --- The protected DACL ---------------------------------------------------------------------

/**
 * The script that gives `path` the protected DACL: inheritance off and exactly two rules, the
 * current user and SYSTEM, Allow, full control, inherited by subfolders and files. A DACL that
 * already is that is kept; any other is replaced in one write (the DACL alone, owner untouched)
 * and read back. Rules are compared by SID, never by an account's name.
 */
export function protectedDaclScript(path) {
  return `$path = ${powerShellString(path)}
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$system = 'S-1-5-18'
$full = [System.Security.AccessControl.FileSystemRights]::FullControl
$inherit = [System.Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
function Test-MonolithDacl {
$acl = [System.IO.Directory]::GetAccessControl($path)
if (-not $acl.AreAccessRulesProtected) { return $false }
$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
if ($rules.Count -ne 2) { return $false }
$seen = @()
foreach ($rule in $rules) {
if ($rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { return $false }
if (@($user, $system) -notcontains $rule.IdentityReference.Value) { return $false }
if (($rule.FileSystemRights -band $full) -ne $full) { return $false }
if ($rule.InheritanceFlags -ne $inherit) { return $false }
if ($rule.PropagationFlags -ne [System.Security.AccessControl.PropagationFlags]::None) { return $false }
$seen += $rule.IdentityReference.Value
}
return (($seen -contains $user) -and ($seen -contains $system))
}
if (Test-MonolithDacl) {
$result = 'kept'
} else {
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @($user, $system)) {
$identity = New-Object System.Security.Principal.SecurityIdentifier($sid)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, $full, $inherit, [System.Security.AccessControl.PropagationFlags]::None, [System.Security.AccessControl.AccessControlType]::Allow)
$acl.AddAccessRule($rule)
}
[System.IO.Directory]::SetAccessControl($path, $acl)
if (-not (Test-MonolithDacl)) { throw ('Could not apply the protected DACL to ' + $path + '.') }
$result = 'set'
}`;
}

/** The current user and SYSTEM with full control of `path`, inheritance off. Returns 'kept' or 'set'. */
export function ensureProtectedDacl(path) {
  return runPowerShell(protectedDaclScript(path), `the protected DACL of ${path}`);
}
