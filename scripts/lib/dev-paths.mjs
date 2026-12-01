// Where development data lives, and the folder rules of the dev scripts: the dev root
// (%LOCALAPPDATA%\Monolith-dev on Windows, ~/Library/Application Support/Monolith-dev on macOS,
// $XDG_DATA_HOME/Monolith-dev or ~/.local/share/Monolith-dev on Linux), the dev profiles below
// it in a folder only the user can open, and the scratch folders every real claude runs in.

import { chmodSync, existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertDevProfileId } from './dev-env.mjs';
import { ensureProtectedDacl, knownLocalAppData } from './windows.mjs';

/** The repository root (scripts/lib/ -> ..). */
export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** True when paths on this OS are compared without case (Windows; macOS's default volumes). */
export const foldsCase = (platform = process.platform) => platform === 'win32' || platform === 'darwin';

const fold = (path) => (foldsCase() ? path.toLowerCase() : path);
const trimSeparators = (path) => (path.length > 1 ? path.replace(/[\\/]+$/, '') : path);

/** The same full path (after resolving `.` and `..`, without trailing separators). */
export function samePath(a, b) {
  return fold(trimSeparators(resolve(a))) === fold(trimSeparators(resolve(b)));
}

/** True when `child` is `parent` or below it. */
export function pathInside(child, parent) {
  const c = fold(trimSeparators(resolve(child))) + sep;
  const p = fold(trimSeparators(resolve(parent))) + sep;
  return c.startsWith(p);
}

/** The user's home folder from the account database (not $HOME). */
export const accountHome = () => userInfo().homedir;

/**
 * The user's LocalApplicationData folder (Windows): the known folder, as a fresh process of the
 * user gets it in %LOCALAPPDATA%, never this process's own variable.
 */
export const localAppData = () => knownLocalAppData();

/** The root of all dev and test data. */
export function devRoot(platform = process.platform) {
  if (platform === 'win32') return join(localAppData(), 'Monolith-dev');
  if (platform === 'darwin') return join(accountHome(), 'Library', 'Application Support', 'Monolith-dev');
  const xdg = process.env.XDG_DATA_HOME;
  return join(xdg && isAbsolute(xdg) ? xdg : join(accountHome(), '.local', 'share'), 'Monolith-dev');
}

/** The folder under which every real claude runs. */
export const scratchRoot = () => join(devRoot(), 'scratch');

/** A dev profile's folders: { id, root, configDir (CLAUDE_CONFIG_DIR), tmpDir (CLAUDE_CODE_TMPDIR) }. */
export function devProfilePaths(id) {
  assertDevProfileId(id);
  const root = join(devRoot(), 'profiles', id);
  return { id, root, configDir: join(root, 'claude'), tmpDir: join(root, 'tmp') };
}

/**
 * A folder only the user can open: on Windows a protected DACL (the user and SYSTEM, full
 * control, nothing inherited), elsewhere mode 0700 and owned by the user.
 */
export function initializeProtectedDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    ensureProtectedDacl(path);
    return;
  }
  const stat = lstatSync(path);
  if (!stat.isDirectory()) throw new Error(`${path} is not a folder.`);
  if (stat.uid !== process.getuid()) throw new Error(`${path} belongs to another user.`);
  if ((stat.mode & 0o777) !== 0o700) chmodSync(path, 0o700);
  if ((lstatSync(path).mode & 0o777) !== 0o700) throw new Error(`Could not make ${path} private (mode 0700).`);
}

/**
 * Creates <dev root>/profiles/<id>/{claude,tmp} under a protected profiles/ folder and the
 * profile's settings.json. Never writes .claude.json or anything credential-related.
 */
export function initializeDevProfile(id) {
  const paths = devProfilePaths(id);
  initializeProtectedDirectory(dirname(paths.root));
  for (const dir of [paths.root, paths.configDir, paths.tmpDir]) mkdirSync(dir, { recursive: true });
  const settings = join(paths.configDir, 'settings.json');
  if (!existsSync(settings)) {
    // Keep transcripts: the CLI's own startup sweep would delete old ones.
    writeFileSync(settings, '{\n  "cleanupPeriodDays": 3650\n}\n');
  }
  return paths;
}

/** True when `path` is a symbolic link or a junction (whatever it points at). */
export function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Real claude runs only in throwaway folders under <dev root>/scratch, reached without
 * junctions or symbolic links below the dev root. `root` is for tests.
 */
export function assertScratchWorkingDirectory(path, root = devRoot()) {
  const scratch = join(root, 'scratch');
  const full = resolve(path);
  if (!pathInside(full, scratch)) throw new Error(`Refusing to run claude in '${full}': use a throwaway folder under ${scratch}.`);
  // Up to the dev root itself; what lies above it is the user's own layout.
  for (let dir = full; ; dir = dirname(dir)) {
    if (isLink(dir)) throw new Error(`Refusing to run claude in '${full}': '${dir}' is a junction or symbolic link.`);
    if (samePath(dir, root) || dirname(dir) === dir) break;
  }
}

/** A folder that exists (created when missing). */
export function ensureDirectory(path) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
  else if (!statSync(path).isDirectory()) throw new Error(`${path} is not a folder.`);
  return path;
}
