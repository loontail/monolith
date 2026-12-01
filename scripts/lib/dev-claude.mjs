// The Claude Code CLI for the development scripts: finding the user's installed claude
// (claude.exe on Windows, claude on macOS and Linux) the way the app does, refusing launchers
// and shims, the version gate, the sign-in check of a dev profile, and the checks of the
// workspace-built stand-ins the dev app may run instead (fake-claude, fake-git-tools).

import { closeSync, existsSync, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

import { GATE_VERSION, MINIMUM_CLAUDE_BYTES, compareVersions, parseJsonOutput, parseVersion } from './dev-env.mjs';
import { isLink, localAppData, pathInside, repoRoot, samePath } from './dev-paths.mjs';
import { pathEntries, runCaptured } from './dev-process.mjs';

const windows = () => process.platform === 'win32';
const exe = (name) => (windows() ? `${name}.exe` : name);

/** The file name of the installed CLI on this OS. */
export const claudeFileName = () => exe('claude');

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** 'pe', 'macho', 'elf' or null: the executable format of the file at `path`, by its first bytes. */
export function binaryKind(path) {
  const head = Buffer.alloc(4);
  let fd;
  try {
    fd = openSync(path, 'r');
    if (readSync(fd, head, 0, 4, 0) < 4) return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  if (head[0] === 0x4d && head[1] === 0x5a) return 'pe';
  if (head.readUInt32BE(0) === 0x7f454c46) return 'elf';
  const magic = head.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) return 'macho';
  return null;
}

/** The executable format a real claude has on this OS. */
const nativeKind = () => ({ win32: 'pe', darwin: 'macho' })[process.platform] ?? 'elf';

/**
 * True when `path` is not the real native claude. Windows: not an .exe, an app execution alias
 * or link (WindowsApps), a small launcher, a scoop/bun shim, or not a PE image. macOS and
 * Linux: what the path resolves to (the native installer links ~/.local/bin/claude to its
 * versions/ folder) is not a large native executable its owner may run (npm's JavaScript entry,
 * a shell wrapper).
 */
export function isClaudeLauncher(path) {
  if (windows()) {
    if (extname(path).toLowerCase() !== '.exe') return true;
    if (isLink(path)) return true;
    if (pathInside(path, join(localAppData(), 'Microsoft', 'WindowsApps'))) return true;
    if (statSync(path).size < MINIMUM_CLAUDE_BYTES) return true;
    const dir = dirname(path);
    if (existsSync(join(dir, 'claude.shim')) || existsSync(join(dir, 'claude.bunx'))) return true;
    return binaryKind(path) !== 'pe';
  }
  let real;
  try {
    real = realpathSync(path);
  } catch {
    return true;
  }
  if (!isFile(real)) return true;
  const stat = statSync(real);
  if (stat.size < MINIMUM_CLAUDE_BYTES || (stat.mode & 0o100) === 0) return true;
  return binaryKind(real) !== nativeKind();
}

/** Homebrew's folders of programs on macOS, after the native installer's. */
const SYSTEM_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

/**
 * The installs of claude in detection order. Windows: the child's PATH (real claude.exe files,
 * and npm's claude.cmd shims mapped to the package's claude.exe), then the native installer's
 * %USERPROFILE%\.local\bin. macOS and Linux: `claude` in each PATH entry and, for an npm prefix's
 * `<prefix>/bin`, the package's own binary; then ~/.local/bin; then Homebrew's folders (macOS).
 * Shims are listed too; isClaudeLauncher tells them apart.
 */
export function claudeInstallCandidates(env) {
  const result = [];
  const seen = new Set();
  const add = (path) => {
    if (!path || !isFile(path)) return;
    const full = resolve(path);
    let key = windows() ? full.toLowerCase() : full;
    if (!windows()) {
      try {
        key = realpathSync(full);
      } catch {
        // Listed under its own name.
      }
    }
    if (seen.has(key)) return;
    seen.add(key);
    result.push(full);
  };
  for (const dir of pathEntries(env.get('PATH'))) {
    add(join(dir, claudeFileName()));
    if (windows() && isFile(join(dir, 'claude.cmd'))) {
      add(join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
    }
    if (!windows() && basename(dir) === 'bin') {
      add(join(dirname(dir), 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude'));
    }
  }
  const home = windows() ? env.get('USERPROFILE') : env.get('HOME');
  if (home) add(join(home, '.local', 'bin', claudeFileName()));
  if (process.platform === 'darwin') for (const dir of SYSTEM_BIN_DIRS) add(join(dir, 'claude'));
  return result;
}

/** The version of the claude at `path` (`--version` with the child's environment). */
export function claudeVersion(path, env, cwd) {
  const r = runCaptured(path, ['--version'], { env, cwd });
  const version = r.status === 0 ? parseVersion(r.stdout) : null;
  if (!version) throw new Error(`Could not read the version of ${path} (exit ${r.status}).`);
  return version.join('.');
}

/**
 * The claude to run: `preferred` (a path, relative to `baseDirectory`) or the first install at
 * or above the gate. `allowBelowGate` (for --version and --help only) falls back to the first
 * readable install below it. Returns { path, version }.
 */
export function selectClaudeExecutable({ env, preferred, allowBelowGate = false, cwd, baseDirectory = cwd }) {
  const explicit = Boolean(preferred);
  const candidates = explicit ? [resolve(baseDirectory, preferred)] : claudeInstallCandidates(env);
  if (candidates.length === 0) {
    throw new Error(
      windows()
        ? 'No claude.exe found (PATH, the npm package, %USERPROFILE%\\.local\\bin).'
        : 'No claude found (PATH, ~/.local/bin).',
    );
  }
  const below = [];
  const report = [];
  for (const path of candidates) {
    if (!isFile(path)) throw new Error(`File not found: ${path}`);
    if (windows() && extname(path).toLowerCase() !== '.exe') {
      throw new Error(`Refusing to launch '${path}': start the real claude.exe, not a shim.`);
    }
    if (isClaudeLauncher(path)) {
      if (explicit) throw new Error(`Refusing to launch '${path}': it is a launcher shim, not the real ${claudeFileName()}.`);
      report.push(`${path} (launcher shim, skipped)`);
      continue;
    }
    let version;
    try {
      version = claudeVersion(path, env, cwd);
    } catch (e) {
      if (explicit) throw e;
      report.push(`${path} (unreadable)`);
      continue;
    }
    report.push(`${path} (${version})`);
    if (compareVersions(version, GATE_VERSION) >= 0) return { path, version };
    below.push({ path, version });
  }
  if (allowBelowGate && below.length > 0) return below[0];
  throw new Error(`No ${claudeFileName()} at or above ${GATE_VERSION}. Found: ${report.join('; ')}. Update Claude Code first.`);
}

/**
 * Appendix B.6 for dev sessions: `claude auth status` with the exact child environment must
 * report a claude.ai login in this profile's config folder. Only authMethod and
 * configDirectory are read; nothing from the output is printed.
 */
export function assertDevProfileSignedIn({ exe: path, env, paths, cwd }) {
  const r = runCaptured(path, ['auth', 'status', '--json'], { env, cwd });
  const status = parseJsonOutput(r.stdout);
  if (r.status !== 0 || status === null) {
    throw new Error(
      `Dev profile '${paths.id}' is not signed in (claude auth status exit ${r.status}). The user signs it in with node scripts/login-profile.mjs ${paths.id}.`,
    );
  }
  const method = String(status.authMethod ?? '');
  const configDir = String(status.configDirectory ?? '');
  if (method !== 'claude.ai') throw new Error(`Dev profile '${paths.id}' uses authMethod '${method}', not claude.ai; refusing to start.`);
  if (!configDir || !samePath(configDir, paths.configDir)) {
    throw new Error(`claude auth status reports configDirectory '${configDir}', expected '${paths.configDir}'; refusing to start.`);
  }
}

/** The target folders of this workspace whose debug/ and release/ hold its build output. */
function targetRoots(baseDirectory) {
  const roots = [resolve(repoRoot, 'target')];
  if (process.env.CARGO_TARGET_DIR) roots.push(resolve(baseDirectory, process.env.CARGO_TARGET_DIR));
  return roots;
}

const profiles = ['debug', 'release'];

/**
 * Every path below `root`'s build folders under which the file at `full` (in `profileDir`) is
 * hard-linked: the folder itself, deps/ and the build/<package>/<hash>/out/ folders cargo
 * links a binary from. Only names of the binary's crate are looked at.
 */
function linksInside(full, profileDir) {
  const target = statSync(full, { bigint: true });
  const stem = basename(full, extname(full)).replace(/-/g, '_').toLowerCase();
  const same = (path) => {
    try {
      const s = statSync(path, { bigint: true });
      return s.ino === target.ino && s.dev === target.dev;
    } catch {
      return false;
    }
  };
  const named = (dir) => {
    try {
      return readdirSync(dir)
        .filter((name) => name.replace(/-/g, '_').toLowerCase().startsWith(stem))
        .map((name) => join(dir, name));
    } catch {
      return [];
    }
  };
  const folders = [profileDir, join(profileDir, 'deps')];
  const build = join(profileDir, 'build');
  try {
    for (const pkg of readdirSync(build)) {
      if (pkg.replace(/-/g, '_').toLowerCase() !== stem) continue;
      for (const hash of readdirSync(join(build, pkg))) folders.push(join(build, pkg, hash, 'out'), join(build, pkg, hash, 'deps'));
    }
  } catch {
    // No build folder.
  }
  return { count: target.nlink, found: [...new Set(folders.flatMap(named))].filter(same) };
}

/**
 * Validates the value of a MONOLITH_DEV_CLAUDE_EXE=<path> assignment for the dev app (debug
 * builds run sessions with that executable instead of the installed CLI) and returns its full
 * path. Only the workspace-built fake-claude passes: a regular file named fake-claude(.exe)
 * directly in <repo>/target/debug or release (or the same under CARGO_TARGET_DIR), reached
 * without symbolic links or junctions, hard-linked only inside that target folder (cargo links
 * it to its build folders), and smaller than any real claude. A real claude install or a
 * launcher never passes.
 */
export function resolveDevFakeClaudeExe(value, baseDirectory) {
  const name = exe('fake-claude');
  const roots = targetRoots(baseDirectory);
  const allowed = roots.flatMap((r) => profiles.map((p) => join(r, p)));
  const refuse = (reason) => {
    throw new Error(
      `Refusing MONOLITH_DEV_CLAUDE_EXE=${value}: ${reason}. It may only name the workspace-built fake-claude (cargo build -p fake-claude): ${name} in ${allowed.join(' or ')}.`,
    );
  };
  if (!value) refuse('the value is empty');
  const full = resolve(baseDirectory, value);
  const leaf = basename(full);
  if (windows() ? leaf.toLowerCase() !== name : leaf !== name) refuse(`the file name is not ${name} (${full})`);
  const parent = dirname(full);
  const root = roots.find((r) => profiles.some((p) => samePath(parent, join(r, p))));
  if (!root) refuse(`${full} is not directly in a target${windows() ? '\\' : '/'}debug or target${windows() ? '\\' : '/'}release folder of this workspace`);
  if (!isFile(full)) refuse(`${full} does not exist`);
  for (const p of [full, parent, root]) {
    if (isLink(p)) refuse(`${p} is a symbolic link, junction or other reparse point`);
  }
  if (!lstatSync(full).isFile()) refuse(`${full} is not a regular file`);
  if (statSync(full).size >= MINIMUM_CLAUDE_BYTES) refuse(`${full} is as large as a real ${claudeFileName()}`);
  const links = linksInside(full, parent);
  if (BigInt(links.found.length) < links.count) {
    refuse(`it has ${links.count} hard links and only ${links.found.length} of them are in ${root}`);
  }
  return full;
}

/**
 * Validates the value of a MONOLITH_DEV_GIT_TOOLS=<folder> assignment for the dev app (debug
 * builds take the programs beside git from it, and from nowhere else) and returns its full
 * path. Only the build output of this workspace passes: <repo>/target/debug or release (or the
 * same under CARGO_TARGET_DIR) with the workspace-built fake-gcm in it, reached without
 * symbolic links or junctions.
 */
export function resolveDevGitToolsFolder(value, baseDirectory) {
  const roots = targetRoots(baseDirectory);
  const allowed = roots.flatMap((r) => profiles.map((p) => join(r, p)));
  const refuse = (reason) => {
    throw new Error(
      `Refusing MONOLITH_DEV_GIT_TOOLS=${value}: ${reason}. It may only name the folder of the workspace-built stand-ins (cargo build -p fake-git-tools): ${allowed.join(' or ')}.`,
    );
  };
  if (!value) refuse('the value is empty');
  const full = resolve(baseDirectory, value).replace(/[\\/]+$/, '');
  const known = allowed.find((a) => samePath(a, full));
  if (!known) refuse(`${full} is not a target${windows() ? '\\' : '/'}debug or target${windows() ? '\\' : '/'}release folder of this workspace`);
  const tool = join(full, exe('fake-gcm'));
  if (!isFile(tool)) refuse(`${tool} does not exist`);
  for (const p of [tool, full, dirname(full)]) {
    if (isLink(p)) refuse(`${p} is a symbolic link, junction or other reparse point`);
  }
  return full;
}
