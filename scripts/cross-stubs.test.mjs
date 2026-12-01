// Unit tests for scripts/lib/cross-stubs.mjs (the stand-in compilers of cross-clippy).
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { crossEnv, crossTarget, stubSource } from './lib/cross-stubs.mjs';

test('each desktop host checks the other OS', () => {
  assert.equal(crossTarget('darwin'), 'x86_64-pc-windows-msvc');
  assert.equal(crossTarget('linux'), 'x86_64-pc-windows-msvc');
  assert.equal(crossTarget('win32'), 'aarch64-apple-darwin');
  assert.equal(crossTarget('aix'), undefined);
});

test('the environment names the stand-ins per target', () => {
  const tools = { cc: '/s/cc', ar: '/s/ar', rc: '/s/rc' };
  assert.deepEqual(crossEnv('x86_64-pc-windows-msvc', tools, '/s'), {
    CC_x86_64_pc_windows_msvc: '/s/cc',
    CXX_x86_64_pc_windows_msvc: '/s/cc',
    AR_x86_64_pc_windows_msvc: '/s/ar',
    RC_x86_64_pc_windows_msvc: '/s/rc',
  });
  assert.equal(crossEnv('aarch64-apple-darwin', tools, '/s').SDKROOT, '/s');
});

function runStub(args) {
  const dir = mkdtempSync(join(tmpdir(), 'cross-stub-'));
  const script = join(dir, 'stub.mjs');
  writeFileSync(script, stubSource('cc'));
  const run = spawnSync(process.execPath, [script, ...args.map((a) => a.replaceAll('<dir>', dir))], { encoding: 'utf8' });
  return { dir, run };
}

test('the stand-in writes the outputs each tool names', () => {
  const { dir, run } = runStub(['-nologo', '-Fo<dir>/a.o', '-c', 'x.c', '/OUT:<dir>/b.lib', '-o', '<dir>/c.o', '/fo', '<dir>/d.res']);
  try {
    assert.equal(run.status, 0, run.stderr);
    for (const f of ['a.o', 'b.lib', 'c.o', 'd.res']) {
      assert.ok(existsSync(join(dir, f)), f);
      assert.equal(readFileSync(join(dir, f), 'utf8'), '');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the stand-in answers the probes', () => {
  const help = runStub(['-V', '/?']);
  const pre = runStub(['-E', 'detect.c']);
  try {
    assert.equal(help.run.status, 0);
    assert.match(help.run.stdout, /Resource Converter/);
    assert.match(help.run.stdout, /no-preprocess/);
    assert.equal(pre.run.status, 0);
    assert.equal(pre.run.stdout, '');
  } finally {
    rmSync(help.dir, { recursive: true, force: true });
    rmSync(pre.dir, { recursive: true, force: true });
  }
});
