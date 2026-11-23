// Unit tests for scripts/lib/dev-ports.mjs (roadmap 2.1, W2-00b). Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_CDP_PORT,
  DEFAULT_DEV_PORT,
  devServerPorts,
  portFrom,
  tauriDevOverride,
} from './lib/dev-ports.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tauriConf = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));

test('unset, the dev server keeps the user app ports', () => {
  assert.equal(DEFAULT_DEV_PORT, 1420);
  assert.equal(DEFAULT_CDP_PORT, 9222);
  assert.deepEqual(devServerPorts(undefined), { port: 1420, hmrPort: 1421, isolated: false });
  assert.deepEqual(devServerPorts(''), { port: 1420, hmrPort: 1421, isolated: false });
});

test('DARDANUS_DEV_PORT moves Vite, with HMR on the next port', () => {
  assert.deepEqual(devServerPorts('1441'), { port: 1441, hmrPort: 1442, isolated: true });
  assert.deepEqual(devServerPorts(' 1443 '), { port: 1443, hmrPort: 1444, isolated: true });
});

test('a value that is not a usable port is refused, never defaulted', () => {
  for (const bad of ['abc', '80', '0', '-1', '1441.5', '1e4', '65535', '70000', '1441x']) {
    assert.throws(() => devServerPorts(bad), /DARDANUS_DEV_PORT/, bad);
  }
  assert.equal(portFrom('65535', 'P'), 65535);
  assert.throws(() => portFrom('1023', 'P'), /P=1023/);
});

test('the tauri dev override moves the devUrl and every dev CSP origin', () => {
  const override = tauriDevOverride(1441, tauriConf.app.security.devCsp);
  assert.equal(override.build.devUrl, 'http://localhost:1441');
  const csp = override.app.security.devCsp;
  assert.doesNotMatch(csp, /:1420\b/);
  const connect = /connect-src ([^;]*)/.exec(csp)?.[1].split(' ') ?? [];
  for (const origin of [
    'http://localhost:1441',
    'http://127.0.0.1:1441',
    'ws://localhost:1441',
    'ws://127.0.0.1:1441',
    'ws://localhost:1442',
    'ws://127.0.0.1:1442',
  ])
    assert.ok(connect.includes(origin), origin);
  // Everything else in the policy stays as configured.
  const strip = (p) => p.replace(/connect-src [^;]*/, '');
  assert.equal(strip(csp), strip(tauriConf.app.security.devCsp));
  assert.equal(tauriConf.build.devUrl, 'http://localhost:1420');
});
