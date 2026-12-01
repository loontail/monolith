// Starting programs from the development scripts: with exactly the environment given (nothing
// inherited from this process), found on a PATH without searching the current folder, and on
// Windows with .cmd/.bat targets handed to cmd.exe with arguments it cannot misread.

import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path';

import { EnvMap } from './dev-env.mjs';
import { system32 } from './windows.mjs';

const windows = () => process.platform === 'win32';
const BATCH = ['.cmd', '.bat'];
const WINDOWS_RUNNABLE = ['.exe', '.com', '.cmd', '.bat'];

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isExecutable = (path) => {
  if (!isFile(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The entries of a PATH value: trimmed, unquoted, absolute only (never the current folder). */
export function pathEntries(value, platform = process.platform) {
  const separator = platform === 'win32' ? ';' : ':';
  return String(value ?? '')
    .split(separator)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry && isAbsolute(entry));
}

/** `name` as `env` would find it on its PATH (Windows: PATHEXT; elsewhere: executable files). */
function searchPath(name, env) {
  const value = env instanceof EnvMap ? env.get('PATH') : env.PATH ?? env.Path;
  if (!windows()) {
    for (const dir of pathEntries(value)) if (isExecutable(join(dir, name))) return join(dir, name);
    return null;
  }
  const exts = pathext(env);
  const hasExt = exts.includes(extname(name).toUpperCase());
  for (const dir of pathEntries(value)) {
    for (const suffix of hasExt ? [''] : exts) {
      const candidate = join(dir, name + suffix);
      if (isFile(candidate) && WINDOWS_RUNNABLE.includes(extname(candidate).toLowerCase())) return candidate;
    }
  }
  return null;
}

function pathext(env) {
  const value = env instanceof EnvMap ? env.get('PATHEXT') : env.PATHEXT;
  const list = String(value ?? '')
    .split(';')
    .map((e) => e.trim().toUpperCase())
    .filter(Boolean);
  return list.length > 0 ? list : ['.COM', '.EXE', '.BAT', '.CMD'];
}

/**
 * A tool on this process's PATH as an absolute path, or null. Never the current folder: a bare
 * name given to spawn would also search it on Windows.
 */
export function which(name, env = process.env) {
  return searchPath(name, env);
}

/**
 * Resolves a command against the child's PATH (relative paths against `baseDirectory`). On
 * Windows like CreateProcess/cmd would, with PATHEXT, accepting only .exe, .com, .cmd and .bat
 * targets; elsewhere an executable file.
 */
export function resolveCommandOnPath(name, env, baseDirectory) {
  const hasSeparator = /[\\/]/.test(name);
  if (!windows()) {
    if (hasSeparator) {
      const candidate = resolve(baseDirectory, name);
      if (isExecutable(candidate)) return candidate;
      if (isFile(candidate)) throw new Error(`Refusing to run '${candidate}': it is not executable.`);
      throw new Error(`'${name}' was not found.`);
    }
    const found = searchPath(name, env);
    if (found) return found;
    throw new Error(`'${name}' was not found on the user's PATH.`);
  }
  const exts = pathext(env);
  const ext = extname(name);
  const suffixes = ext && exts.includes(ext.toUpperCase()) ? [''] : ['', ...exts];
  const dirs = hasSeparator ? [''] : pathEntries(env.get('PATH'));
  for (const dir of dirs) {
    for (const suffix of suffixes) {
      const candidate = dir ? join(dir, name + suffix) : resolve(baseDirectory, name + suffix);
      if (!isFile(candidate)) continue;
      if (!WINDOWS_RUNNABLE.includes(extname(candidate).toLowerCase())) {
        if (suffix === '' && ext) {
          throw new Error(
            `Refusing to run '${candidate}': only .exe, .com, .cmd and .bat can be started (run scripts as 'node <script>').`,
          );
        }
        continue;
      }
      return candidate;
    }
  }
  throw new Error(`'${name}' was not found on the user's PATH.`);
}

/** cmd.exe re-parses the arguments of .cmd/.bat targets; refuse its metacharacters. */
export function assertBatchSafeArguments(args) {
  for (const a of args) {
    if (/[&|<>^%!"\r\n]/.test(a)) {
      throw new Error(`Refusing to pass '${a}' to a .cmd/.bat target: cmd.exe would interpret its special characters.`);
    }
  }
}

export const isBatchFile = (file) => windows() && BATCH.includes(extname(file).toLowerCase());

/**
 * One argument as CommandLineToArgvW and the C runtime read it back: as it is without a space,
 * tab or quote, else in quotes, each quote escaped and the backslashes before a quote or before
 * the closing quote doubled. A program a .cmd hands `"C:\dir\\"` to gets C:\dir\ back.
 */
export function quoteWindowsArgument(arg) {
  if (arg.length > 0 && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === '\\') {
      backslashes += 1;
      continue;
    }
    out += ch === '"' ? `${'\\'.repeat(2 * backslashes + 1)}"` : `${'\\'.repeat(backslashes)}${ch}`;
    backslashes = 0;
  }
  return `${out}${'\\'.repeat(2 * backslashes)}"`;
}

/**
 * What spawn gets for `file` with `args`: the file itself, or on Windows cmd.exe for a
 * .cmd/.bat target (Node refuses to start those directly), with a command line built here from
 * arguments checked by assertBatchSafeArguments.
 */
export function spawnPlan(file, args) {
  if (!isBatchFile(file)) return { file, args, options: {} };
  assertBatchSafeArguments(args);
  const line = [`"${file}"`, ...args.map(quoteWindowsArgument)].join(' ');
  return { file: system32('cmd.exe'), args: ['/d', '/s', '/c', `"${line}"`], options: { windowsVerbatimArguments: true } };
}

const envObject = (env) => (env instanceof EnvMap ? env.toObject() : env);

/**
 * Names Node (libuv) adds to a Windows child's environment from this process's own when the
 * environment it is given lacks them.
 */
export const WINDOWS_FILLED_IN_NAMES = [
  'HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'PATH', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME',
  'USERPROFILE', 'WINDIR',
];

/**
 * Throws when a child started with `env` on Windows would get a value of this process's
 * environment: a name of WINDOWS_FILLED_IN_NAMES that `env` lacks and this process has. The
 * child gets exactly `env`, or it is not started.
 */
export function assertNothingFilledIn(env, { platform = process.platform, own = process.env } = {}) {
  if (platform !== 'win32' || env == null) return;
  // Node leaves out a name whose value is undefined.
  const given = new Set(
    Object.entries(envObject(env))
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name.toUpperCase()),
  );
  const ownNames = new Set(Object.keys(own).map((name) => name.toUpperCase()));
  const missing = WINDOWS_FILLED_IN_NAMES.filter((name) => !given.has(name) && ownNames.has(name));
  if (missing.length > 0) {
    throw new Error(
      `The child environment has no ${missing.join(', ')}: Windows would copy ${missing.length === 1 ? 'it' : 'them'} from this process's environment, so nothing is started.`,
    );
  }
}

/** The exit code of a child that ended by a signal (POSIX: 128 + its number). */
export const signalExitCode = (signal) => 128 + (osConstants.signals[signal] ?? 0);

/**
 * Starts `file` with exactly `env` in `cwd`, sharing this console, and resolves to its exit
 * code. While it runs, this process ignores Ctrl+C so the child alone decides what it means.
 */
export function runInteractive(file, args, { env, cwd }) {
  assertNothingFilledIn(env);
  const plan = spawnPlan(file, args);
  return new Promise((resolvePromise, reject) => {
    const ignore = () => {};
    let child;
    try {
      child = spawn(plan.file, plan.args, { ...plan.options, env: envObject(env), cwd, stdio: 'inherit' });
    } catch (e) {
      reject(e);
      return;
    }
    process.on('SIGINT', ignore);
    child.on('error', (e) => {
      process.off('SIGINT', ignore);
      reject(new Error(`cannot start ${file}: ${e.message}`));
    });
    child.on('exit', (code, signal) => {
      process.off('SIGINT', ignore);
      resolvePromise(code ?? signalExitCode(signal));
    });
  });
}

/**
 * Runs `file` with exactly `env` in `cwd` and returns { status, stdout, stderr } (UTF-8).
 * `input` is written to its stdin before stdin closes.
 */
export function runCaptured(file, args, { env, cwd, input = '', timeout } = {}) {
  assertNothingFilledIn(env);
  const plan = spawnPlan(file, args);
  const r = spawnSync(plan.file, plan.args, {
    ...plan.options,
    env: envObject(env),
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
    timeout,
  });
  if (r.error) throw new Error(`cannot run ${file}: ${r.error.message}`);
  return { status: r.status ?? signalExitCode(r.signal), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/**
 * Runs `file` in `cwd` with this process's environment, prints its output as it arrives and
 * resolves to { status, lines } (the lines it printed). For the gate's tools.
 */
export function runEchoed(file, args, { cwd, env = process.env } = {}) {
  const plan = spawnPlan(file, args);
  return new Promise((resolvePromise) => {
    const lines = [];
    const collect = (stream, out) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (text) => {
        out.write(text);
        const parts = (rest + text).split(/\r?\n/);
        rest = parts.pop() ?? '';
        lines.push(...parts);
      });
      stream.on('end', () => {
        if (rest) lines.push(rest);
      });
    };
    let child;
    try {
      child = spawn(plan.file, plan.args, { ...plan.options, cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolvePromise({ status: -1, lines: [`cannot start ${file}: ${e.message}`] });
      return;
    }
    collect(child.stdout, process.stdout);
    collect(child.stderr, process.stderr);
    child.on('error', (e) => resolvePromise({ status: -1, lines: [...lines, `cannot start ${file}: ${e.message}`] }));
    child.on('close', (code, signal) => resolvePromise({ status: code ?? signalExitCode(signal), lines }));
  });
}

/** The PATH entries of `extra` that `current` does not have yet, appended to it. */
export function appendPath(current, extra, platform = process.platform) {
  const separator = platform === 'win32' ? ';' : delimiter;
  const key = (entry) => {
    const trimmed = entry.trim().replace(/[\\/]+$/, '');
    return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  const seen = new Set();
  const out = [];
  for (const source of [current, extra]) {
    for (const entry of String(source ?? '').split(separator)) {
      if (!entry.trim() || seen.has(key(entry))) continue;
      seen.add(key(entry));
      out.push(entry.trim());
    }
  }
  return out.join(separator);
}
