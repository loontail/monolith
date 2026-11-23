// Unit tests for scripts/lib/dev-ports.mjs and the clean-env allowlist of the dev-loop ports
// (roadmap 2.1, W2-00b). Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('clean-env allows the two dev-port names and still refuses others', { skip: process.platform !== 'win32' }, () => {
  const run = (...assignments) =>
    spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        join(root, 'scripts', 'clean-env.ps1'),
        '-ShowEnvironment',
        '--',
        ...assignments,
      ],
      { encoding: 'utf8', timeout: 120_000 },
    );
  const allowed = run('DARDANUS_DEV_PORT=1441', 'DARDANUS_DEV_CDP_PORT=9241');
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.match(allowed.stdout, /^\s+DARDANUS_DEV_PORT$/m);
  assert.match(allowed.stdout, /^\s+DARDANUS_DEV_CDP_PORT$/m);
  for (const name of ['DARDANUS_DEV_HMR_PORT', 'DARDANUS_DEV_PORTS', 'VITE_PORT']) {
    const refused = run(`${name}=1442`);
    assert.notEqual(refused.status, 0, name);
    assert.match(refused.stderr, new RegExp(`Refusing to set ${name}`), name);
  }
});
