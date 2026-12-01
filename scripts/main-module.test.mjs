// The scripts run as programs whatever path they are started by: through a folder that is a
// symbolic link (a junction on Windows) Node loads the real file while process.argv[1] keeps the
// link, and a script that compared the two did nothing and exited 0
// (scripts/lib/main-module.mjs).
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { isMainModule } from './lib/main-module.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'monolith-main-module-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A link to `target` (a folder) at `path`: a junction on Windows, which needs no privilege. */
const linkFolder = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

function scriptFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : scriptFiles(path);
    return entry.name.endsWith('.mjs') ? [path] : [];
  });
}

test('no script compares its own path with process.argv[1]', () => {
  const own = join(root, 'scripts', 'lib', 'main-module.mjs');
  const files = [join(root, 'scripts'), join(root, 'apps', 'desktop', 'scripts'), join(root, 'apps', 'desktop', 'src-viewers', 'scripts')].flatMap(scriptFiles);
  const compared = files.filter((file) => {
    if (file === own) return false;
    return /process\.argv\[1\][^\n]*import\.meta\.url|import\.meta\.url[^\n]*process\.argv\[1\]/.test(readFileSync(file, 'utf8'));
  });
  assert.deepEqual(compared, []);
});

test('scripts started through a linked folder run', (t) => {
  const linked = join(dir, 'scripts-link');
  linkFolder(join(root, 'scripts'), linked);
  // The link alone goes, never what it points at.
  t.after(() => unlinkSync(linked));
  const run = (script, ...args) => spawnSync(process.execPath, [join(linked, script), ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000 });

  const list = run('check.mjs', '--list');
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /^fmt\s+cargo fmt/m);

  const conpty = run('fetch-conpty.mjs');
  assert.equal(conpty.status, 4);
  assert.match(conpty.stderr, /--cache-root <absolute folder> is required/);

  const cleanEnv = run('clean-env.mjs', '--help');
  assert.equal(cleanEnv.status, 0, cleanEnv.stderr);
  assert.match(cleanEnv.stdout, /Runs a command with the Monolith spawn environment/);

  const thirdParty = run('third-party.mjs', '--no-such-option');
  assert.equal(thirdParty.status, 1);
  assert.match(thirdParty.stderr, /Usage: node scripts\/third-party\.mjs/);
});

test('without import.meta.main the entry is compared by its real path', () => {
  const real = join(dir, 'real');
  mkdirSync(real);
  writeFileSync(join(real, 'entry.mjs'), '');
  writeFileSync(join(real, 'other.mjs'), '');
  linkFolder(real, join(dir, 'via-link'));
  const meta = { url: pathToFileURL(join(real, 'entry.mjs')).href };
  assert.equal(isMainModule(meta, join(dir, 'via-link', 'entry.mjs')), true);
  assert.equal(isMainModule(meta, join(real, 'entry.mjs')), true);
  assert.equal(isMainModule(meta, join(real, 'other.mjs')), false);
  assert.equal(isMainModule(meta, join(real, 'missing.mjs')), false);
  assert.equal(isMainModule(meta, undefined), false);
  // Node's own answer wins where it gives one.
  assert.equal(isMainModule({ ...meta, main: false }, join(real, 'entry.mjs')), false);
  assert.equal(isMainModule({ ...meta, main: true }, undefined), true);
});
