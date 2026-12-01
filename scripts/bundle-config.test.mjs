// Unit tests for scripts/lib/bundle-config.mjs and the two bundle configs it names.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { bundleConfig } from './lib/bundle-config.mjs';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const read = (name) => JSON.parse(readFileSync(join(desktop, name), 'utf8'));

test('each OS builds with its own bundle config', () => {
  assert.equal(bundleConfig('win32'), 'src-tauri/tauri.bundle.conf.json');
  assert.equal(bundleConfig('darwin'), 'src-tauri/tauri.bundle.macos.conf.json');
  assert.throws(() => bundleConfig('linux'), /no release bundle/);
});

test('both bundles ship the relay and the notices, and only Windows the ConPTY', () => {
  const windows = read(bundleConfig('win32'));
  const mac = read(bundleConfig('darwin'));
  for (const c of [windows, mac]) {
    assert.deepEqual(c.bundle.externalBin, ['binaries/monolith-relay']);
    assert.equal(c.bundle.resources['native/THIRD-PARTY.txt'], 'THIRD-PARTY.txt');
    assert.equal(c.build.beforeBuildCommand, windows.build.beforeBuildCommand);
  }
  assert.ok(Object.keys(windows.bundle.resources).some((k) => k.includes('conpty')));
  assert.ok(!Object.keys(mac.bundle.resources).some((k) => /conpty|OpenConsole/i.test(k)));
  assert.equal(mac.bundle.macOS.minimumSystemVersion, read('src-tauri/tauri.macos.conf.json').bundle.macOS.minimumSystemVersion);
});
