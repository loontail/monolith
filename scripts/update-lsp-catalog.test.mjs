// Tests of the catalog dev script's pure parts (no network): node --test scripts/*.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAllowSet, readDenyAllowList } from './check-npm-licenses.mjs';
import { bump, kept, parseCatalog, reviewLockfile, toml } from './update-lsp-catalog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalogDir = join(root, 'crates', 'monolith-lsp-manager', 'catalog');
const allowSet = createAllowSet(readDenyAllowList(readFileSync(join(root, 'deny.toml'), 'utf8')));

test('reads every entry of the shipped catalog', () => {
  const entries = parseCatalog(readFileSync(join(catalogDir, 'servers.toml'), 'utf8'));
  const ids = entries.map((e) => e.id);
  assert.ok(ids.includes('rust-analyzer') && ids.includes('node') && ids.includes('jdtls'));
  const ra = entries.find((e) => e.id === 'rust-analyzer');
  assert.equal(ra.version, '2026-11-23');
  assert.equal(ra.updates.kind, 'githubLatest');
  assert.deepEqual(
    ra.assets.map((a) => a.platform),
    ['windows-x64', 'windows-arm64', 'macos-arm64', 'macos-x64'],
  );
  assert.deepEqual(kept(ra.assets[2]), { platform: 'macos-arm64', format: 'gz', file: 'rust-analyzer' });
  const node = entries.find((e) => e.id === 'node');
  assert.deepEqual(
    node.assets.map((a) => a.name),
    ['node-v26.13.1-win-x64.zip', 'node-v26.13.1-win-arm64.zip', 'node-v26.13.1-darwin-arm64.tar.gz', 'node-v26.13.1-darwin-x64.tar.gz'],
  );
  assert.equal(entries.find((e) => e.id === 'tinymist').updates.tag, 'v{version}');
  assert.equal(entries.find((e) => e.id === 'yaml-language-server').npm, true);
  assert.equal(entries.find((e) => e.id === 'jdtls').updates, null);
  assert.equal(entries.find((e) => e.id === 'svelte-language-server').npm, true);
  const gopls = entries.find((e) => e.id === 'gopls');
  assert.equal(gopls.updates.kind, 'goProxy');
  assert.deepEqual([gopls.npm, gopls.assets], [false, []]);
});

test('a proposal is written as the catalog writes an asset', () => {
  const asset = { ...kept({ platform: 'macos-x64', format: 'raw', file: 'marksman' }), name: 'marksman-macos', url: 'https://x/m', size: 3, sha256: 'ab' };
  assert.equal(
    toml(asset),
    '[[server.asset]]\nplatform = "macos-x64"\nname = "marksman-macos"\nurl = "https://x/m"\nsize = 3\nsha256 = "ab"\nformat = "raw"\nfile = "marksman"',
  );
});

test('names and URLs follow a new version', () => {
  assert.equal(bump('clangd-windows-23.1.0.zip', '23.1.0', '23.2.0', '23.1.0', '23.2.0'), 'clangd-windows-23.2.0.zip');
  assert.equal(
    bump('https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip', '', '', '26.13.1', '26.14.0'),
    'https://nodejs.org/dist/v26.14.0/node-v26.14.0-win-x64.zip',
  );
});

test('the shipped lockfiles are reviewed: off-list licences, registry, scripts', () => {
  const lock = (id) => JSON.parse(readFileSync(join(catalogDir, 'npm', id, 'package-lock.json'), 'utf8'));
  const bash = reviewLockfile(lock('bash-language-server'), allowSet);
  assert.deepEqual(bash.offList, ['BlueOak-1.0.0']);
  assert.deepEqual(bash.offRegistry, []);
  const extracted = reviewLockfile(lock('vscode-langservers-extracted'), allowSet);
  assert.deepEqual(extracted.offList, []);
  assert.deepEqual(extracted.scripts, ['node_modules/core-js'], 'listed; Monolith never runs it');
  const svelte = reviewLockfile(lock('svelte-language-server'), allowSet);
  assert.deepEqual([svelte.offRegistry, svelte.scripts], [[], []]);
  const synthetic = reviewLockfile(
    { packages: { '': {}, 'node_modules/x': { license: 'GPL-3.0', resolved: 'https://evil.example/x.tgz' } } },
    allowSet,
  );
  assert.deepEqual(synthetic.offList, ['GPL-3.0']);
  assert.deepEqual(synthetic.offRegistry, ['node_modules/x']);
});
