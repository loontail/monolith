// The user's default environment (Appendix B.1): what a fresh process of the user gets, never
// this process's own environment (it may run inside a Claude Code shell or an IDE terminal).
//
// Windows: the default environment block CreateEnvironmentBlock builds (windows.mjs).
// macOS and Linux: the environment of the user's login shell, as a terminal window gets it.
// The shell (the account record's, not $SHELL; /bin/sh when it names none) starts from a
// launchd-like environment (HOME, USER, LOGNAME, SHELL, TMPDIR, PATH=/usr/bin:/bin:/usr/sbin:/sbin,
// LANG=en_US.UTF-8 as a terminal sets one, and SSH_AUTH_SOCK as this process has it, when it looks
// like a socket)
// in a session of its own, runs as `-l -i -c` and prints its environment between two markers;
// after a timeout, or when it fails, the launchd-like environment itself is the base. The app
// builds the same base in crates/monolith-adapter-claude/src/env/login.rs.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { userInfo } from 'node:os';

import { EnvMap } from './dev-env.mjs';
import { windowsDefaultEnvironment } from './windows.mjs';

/** The PATH of a process launchd starts. */
export const LAUNCHD_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
/** How long the login shell may take to print its environment. */
export const LOGIN_SHELL_TIMEOUT_MS = 10_000;
/** The most bytes of the shell's output that are read. */
const MAX_OUTPUT = 4 * 1024 * 1024;
/** Variables that describe the shell that printed the environment, not the user's environment. */
export const SHELL_SESSION_NAMES = ['PWD', 'OLDPWD', 'SHLVL', '_'];
/**
 * Names of this process's environment the launchd-like one takes over, as launchd hands it to
 * every process of the user: the user's SSH agent socket. It says nothing about a client.
 */
export const FROM_OWN_PROCESS = ['SSH_AUTH_SOCK'];

/**
 * The locale the login shell starts with, as a terminal sets one: English, as the app speaks, in
 * UTF-8, so a shell edits and shows any text. The user's own shell files may set another.
 */
export const SHELL_LANG = 'en_US.UTF-8';

/** A value of FROM_OWN_PROCESS that may pass: an absolute socket path. */
export function plausible(name, value) {
  if (name === 'SSH_AUTH_SOCK') return value.startsWith('/') && !value.includes('\n');
  return false;
}

/** The user's temporary folder as launchd gives it (macOS); undefined elsewhere or on failure. */
function darwinUserTempDir() {
  if (process.platform !== 'darwin') return undefined;
  const r = spawnSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], {
    encoding: 'utf8',
    env: { PATH: LAUNCHD_PATH },
    timeout: 5000,
  });
  const dir = r.status === 0 ? r.stdout.trim() : '';
  return isAbsolute(dir) ? dir : undefined;
}

/** The account record of the current user: name, home folder and login shell (/bin/sh when none). */
export function account() {
  const info = userInfo();
  return { username: info.username, homedir: info.homedir, shell: info.shell || '/bin/sh' };
}

/** The launchd-like environment the login shell starts from, and the base when it fails. */
export function minimalEnvironment({ user = account(), tmpdir = darwinUserTempDir(), own = process.env } = {}) {
  const env = new EnvMap([], { caseInsensitive: false });
  env.set('HOME', user.homedir);
  env.set('USER', user.username);
  env.set('LOGNAME', user.username);
  env.set('SHELL', user.shell);
  if (tmpdir) env.set('TMPDIR', tmpdir);
  env.set('PATH', LAUNCHD_PATH);
  env.set('LANG', SHELL_LANG);
  for (const name of FROM_OWN_PROCESS) {
    const value = own[name];
    if (typeof value === 'string' && plausible(name, value)) env.set(name, value);
  }
  return env;
}

/** True when `path` is an absolute path to an executable file. */
function executable(path) {
  if (!isAbsolute(path)) return false;
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The NUL-separated NAME=VALUE entries printed between `begin` and `end` in `stdout` (a
 * Buffer or string), or null when the markers are not both there.
 */
export function parseMarkedEnvironment(stdout, begin, end) {
  const text = Buffer.isBuffer(stdout) ? stdout.toString('utf8') : String(stdout);
  const from = text.indexOf(begin);
  if (from < 0) return null;
  const to = text.indexOf(end, from + begin.length);
  if (to < 0) return null;
  const entries = [];
  for (const item of text.slice(from + begin.length, to).split('\0')) {
    const eq = item.indexOf('=');
    if (eq < 1) continue;
    const name = item.slice(0, eq);
    if (/[\s]/.test(name)) continue;
    entries.push([name, item.slice(eq + 1)]);
  }
  return entries;
}

/**
 * The environment of the user's login shell (macOS, Linux). Resolves to { env, warning }:
 * `warning` names why the minimal environment was taken instead, else it is null.
 * `shell`, `minimal` and `timeoutMs` are for tests.
 */
export function loginShellEnvironment({ shell, minimal, timeoutMs = LOGIN_SHELL_TIMEOUT_MS } = {}) {
  const base = minimal ?? minimalEnvironment();
  const program = shell ?? base.get('SHELL') ?? '';
  const fallback = (why) => ({ env: base.clone(), warning: `could not read the login shell's environment (${why}); using a minimal one` });
  if (!executable(program)) return Promise.resolve(fallback(`the login shell '${program}' is not an executable file`));
  const token = randomBytes(12).toString('hex');
  const begin = `__MONOLITH_ENV_BEGIN_${token}__`;
  const end = `__MONOLITH_ENV_END_${token}__`;
  // Absolute programs: no alias or function of the startup files stands in for them. The words
  // parse the same in sh, bash, zsh and fish.
  const command = `/usr/bin/printf '%s' '${begin}'; /usr/bin/env -0; /usr/bin/printf '%s' '${end}'`;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, ['-l', '-i', '-c', command], {
        cwd: base.get('HOME'),
        env: base.toObject(),
        stdio: ['ignore', 'pipe', 'ignore'],
        // A session of its own: no controlling terminal, and a process group to end as a whole.
        detached: true,
      });
    } catch (e) {
      resolve(fallback(e.message));
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    let exit = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Whatever the startup files left running in the group would hold the pipe open.
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
      child.stdout.destroy();
      child.unref();
      resolve(result);
    };
    const parsed = () => {
      const entries = parseMarkedEnvironment(Buffer.concat(chunks), begin, end);
      if (!entries) return null;
      const env = new EnvMap([], { caseInsensitive: false });
      for (const [name, value] of entries) if (!SHELL_SESSION_NAMES.includes(name)) env.set(name, value);
      return { env, warning: null };
    };
    const timer = setTimeout(() => finish(fallback(`${program} printed nothing within ${timeoutMs} ms`)), timeoutMs);
    child.stdout.on('data', (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      const result = Buffer.concat(chunks).includes(end) ? parsed() : null;
      if (result) finish(result);
      else if (size > MAX_OUTPUT) finish(fallback(`${program} printed more than ${MAX_OUTPUT} bytes`));
    });
    child.on('error', (e) => finish(fallback(e.message)));
    child.on('exit', (code, signal) => {
      exit = code ?? signal;
    });
    // After the exit and the end of its output (a process it left behind holding the pipe runs
    // into the timeout instead).
    child.on('close', () => finish(parsed() ?? fallback(`${program} ended (${exit}) without printing its environment`)));
  });
}

/**
 * The user's default environment: { env, warning } as loginShellEnvironment resolves it
 * (Windows: never a warning).
 */
export async function userDefaultEnvironment() {
  if (process.platform === 'win32') return { env: windowsDefaultEnvironment(), warning: null };
  return loginShellEnvironment();
}
