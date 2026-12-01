// Windows calls of the development scripts: the user's default environment rebuilt from the
// registry, the user's SID, and the protected DACL of the dev profiles folder. The programs
// are Windows' own (reg.exe, whoami.exe, icacls.exe), started by absolute path. The parsers
// are pure and run (in tests) on any OS.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

/** Text of a file Windows tools write: UTF-16LE (with or without a BOM) or UTF-8. */
export function decodeToolFile(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  let oddZeros = 0;
  for (let i = 1; i < Math.min(bytes.length, 512); i += 2) if (bytes[i] === 0) oddZeros++;
  if (bytes.length >= 4 && oddZeros >= Math.min(bytes.length, 512) / 4) return new TextDecoder('utf-16le').decode(bytes);
  const text = new TextDecoder('utf-8').decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const unescapeRegString = (s) => s.replace(/\\(.)/g, '$1');

/** A REG_SZ or REG_EXPAND_SZ held as hex(1)/hex(2) bytes: UTF-16LE up to its terminating NUL. */
function hexString(hex) {
  const bytes = Uint8Array.from(
    hex
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean)
      .map((b) => Number.parseInt(b, 16)),
  );
  const text = new TextDecoder('utf-16le').decode(bytes);
  const nul = text.indexOf('\0');
  return nul >= 0 ? text.slice(0, nul) : text;
}

/**
 * The values of the first key of a `reg export` file (its subkeys are left out), as a Map of
 * name to { type: 'sz' | 'expand' | 'other', value }. The default value (@) is left out.
 */
export function parseRegExport(text) {
  const joined = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const last = joined.length - 1;
    if (last >= 0 && joined[last].endsWith('\\') && /^\s/.test(raw)) joined[last] = joined[last].slice(0, -1) + raw.trim();
    else joined.push(raw);
  }
  const values = new Map();
  let sections = 0;
  for (const line of joined) {
    if (line.startsWith('[')) {
      sections += 1;
      if (sections > 1) break;
      continue;
    }
    if (sections !== 1) continue;
    const m = /^"((?:[^"\\]|\\.)*)"=(.*)$/.exec(line);
    if (!m) continue;
    const name = unescapeRegString(m[1]);
    const data = m[2];
    let entry;
    const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(data);
    if (quoted) entry = { type: 'sz', value: unescapeRegString(quoted[1]) };
    else if (data.startsWith('hex(2):')) entry = { type: 'expand', value: hexString(data.slice(7)) };
    else if (data.startsWith('hex(1):')) entry = { type: 'sz', value: hexString(data.slice(7)) };
    else entry = { type: 'other', value: data };
    values.set(name, entry);
  }
  return values;
}

/**
 * The values of the key `reg query <key>` printed (its subkeys are left out), as parseRegExport
 * returns them. Only for values of plain ASCII text: reg.exe prints in the console's code page.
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

/** ExpandEnvironmentStrings over an EnvMap: %NAME% of a known name becomes its value. */
export function expandVariables(value, env) {
  return value.replace(/%([^%]+)%/g, (match, name) => (env.has(name) ? env.get(name) : match));
}

const PATH_LISTS = ['PATH', 'LIBPATH', 'OS2LIBPATH'];

/** Sets a key's string values on `env`: plain ones first, then the expanded ones. */
function applyValues(env, values, { appendLists = false } = {}) {
  for (const pass of ['sz', 'expand']) {
    for (const [name, { type, value }] of values) {
      if (type !== pass) continue;
      const text = type === 'expand' ? expandVariables(value, env) : value;
      const known = env.get(name);
      if (appendLists && PATH_LISTS.includes(name.toUpperCase()) && known) env.set(name, `${known};${text}`);
      else env.set(name, text);
    }
  }
}

// The machine's folders CreateEnvironmentBlock names, by the CurrentVersion value they come from.
const PROGRAM_FOLDERS = [
  ['ProgramFiles', 'ProgramFilesDir'],
  ['CommonProgramFiles', 'CommonFilesDir'],
  ['ProgramFiles(x86)', 'ProgramFilesDir (x86)'],
  ['CommonProgramFiles(x86)', 'CommonFilesDir (x86)'],
  ['ProgramW6432', 'ProgramW6432Dir'],
  ['CommonProgramW6432', 'CommonW6432Dir'],
];

/**
 * The user's default environment block as CreateEnvironmentBlock (bInherit FALSE) builds it,
 * from the registry: the machine's folders and name, the user's identity, the system
 * variables, the user's variables (PATH appended to the system's) and the volatile ones.
 * `parts` holds the values of each key (Maps as parseRegExport returns them) and the machine's
 * SystemRoot and computer name.
 */
export function composeDefaultEnvironment(parts) {
  const env = new EnvMap([], { caseInsensitive: true });
  const value = (map, name) => map?.get(name)?.value;
  const expanded = (map, name) => {
    const entry = map?.get(name);
    if (!entry || entry.type === 'other') return undefined;
    return entry.type === 'expand' ? expandVariables(entry.value, env) : entry.value;
  };
  if (parts.systemRoot) {
    env.set('SystemRoot', parts.systemRoot);
    env.set('SystemDrive', parts.systemRoot.slice(0, 2));
  }
  const programData = expanded(parts.profileList, 'ProgramData');
  if (programData) {
    env.set('ALLUSERSPROFILE', programData);
    env.set('ProgramData', programData);
  }
  const publicFolder = expanded(parts.profileList, 'Public');
  if (publicFolder) env.set('PUBLIC', publicFolder);
  if (parts.computerName) env.set('COMPUTERNAME', parts.computerName);
  for (const [name, source] of PROGRAM_FOLDERS) {
    const folder = expanded(parts.currentVersion, source);
    if (folder) env.set(name, folder);
  }
  for (const name of ['USERPROFILE', 'USERNAME', 'USERDOMAIN']) {
    const known = value(parts.volatile, name);
    if (known) env.set(name, known);
  }
  applyValues(env, parts.system ?? new Map());
  applyValues(env, parts.user ?? new Map(), { appendLists: true });
  applyValues(env, parts.volatile ?? new Map());
  return env;
}

/** Values of a key through `reg export` (lossless: UTF-16); an empty Map when the key is missing. */
export function regExportValues(key) {
  const dir = mkdtempSync(join(tmpdir(), 'monolith-reg-'));
  try {
    const file = join(dir, 'key.reg');
    const r = spawnSync(system32('reg.exe'), ['export', key, file, '/y'], { encoding: 'utf8', windowsHide: true });
    if (r.error) throw new Error(`cannot run reg.exe: ${r.error.message}`);
    if (r.status !== 0) return new Map();
    return parseRegExport(decodeToolFile(readFileSync(file)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Values of a key through `reg query` (ASCII values only); an empty Map when the key is missing. */
export function regQueryValues(key) {
  const r = spawnSync(system32('reg.exe'), ['query', key], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw new Error(`cannot run reg.exe: ${r.error.message}`);
  return r.status === 0 ? parseRegQuery(r.stdout) : new Map();
}

/** The user's default environment (Appendix B.1), read from the registry. */
export function windowsDefaultEnvironment() {
  const nt = regQueryValues('HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion');
  const name = regQueryValues('HKLM\\SYSTEM\\CurrentControlSet\\Control\\ComputerName\\ActiveComputerName');
  return composeDefaultEnvironment({
    systemRoot: nt.get('SystemRoot')?.value,
    computerName: name.get('ComputerName')?.value,
    profileList: regQueryValues('HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList'),
    currentVersion: regQueryValues('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion'),
    system: regExportValues('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'),
    user: regExportValues('HKCU\\Environment'),
    volatile: regExportValues('HKCU\\Volatile Environment'),
  });
}

/** The current user's SID (S-1-5-21-...). */
export function currentUserSid() {
  const r = spawnSync(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const sid = /"(S-1-\d+(?:-\d+)+)"/.exec(r.stdout ?? '')?.[1];
  if (r.status !== 0 || !sid) throw new Error(`whoami /user did not name the current user's SID (exit ${r.status}).`);
  return sid;
}

/** The DACL of an SDDL text (`D:PAI(A;OICI;FA;;;SY)...`): its flags and its ACEs' fields. */
export function parseSddlDacl(sddl) {
  const m = /D:([A-Z]*)((?:\([^)]*\))*)/.exec(sddl);
  if (!m) return null;
  const aces = [...m[2].matchAll(/\(([^)]*)\)/g)].map((a) => {
    const [type, flags, rights, , , sid] = a[1].split(';');
    return { type, flags, rights, sid };
  });
  return { flags: m[1], aces };
}

/**
 * True when the DACL is protected and holds exactly: `userSid` and SYSTEM, Allow, full control,
 * inherited by subfolders and files.
 */
export function isProtectedDacl(dacl, userSid) {
  if (!dacl || !dacl.flags.includes('P') || dacl.aces.length !== 2) return false;
  const seen = new Set();
  for (const ace of dacl.aces) {
    if (ace.type !== 'A' || ace.flags !== 'OICI') return false;
    if (!['FA', '0x1f01ff'].includes(ace.rights)) return false;
    const sid = ace.sid === 'SY' ? 'S-1-5-18' : ace.sid;
    if (sid !== userSid && sid !== 'S-1-5-18') return false;
    seen.add(sid);
  }
  return seen.size === 2;
}

function readDacl(path) {
  const dir = mkdtempSync(join(tmpdir(), 'monolith-acl-'));
  try {
    const file = join(dir, 'acl.txt');
    const r = spawnSync(system32('icacls.exe'), [path, '/save', file, '/Q'], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`icacls could not read the DACL of ${path} (exit ${r.status}).`);
    return parseSddlDacl(decodeToolFile(readFileSync(file)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The current user and SYSTEM with full control of `path`, inheritance off. */
export function ensureProtectedDacl(path) {
  const sid = currentUserSid();
  if (isProtectedDacl(readDacl(path), sid)) return;
  const icacls = system32('icacls.exe');
  const run = (args) => {
    const r = spawnSync(icacls, [path, ...args, '/Q'], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`icacls ${args.join(' ')} failed for ${path} (exit ${r.status}): ${r.stdout}${r.stderr}`);
  };
  run(['/reset']);
  run(['/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', `*${sid}:(OI)(CI)F`]);
  if (!isProtectedDacl(readDacl(path), sid)) throw new Error(`Could not apply the protected DACL to ${path}.`);
}
