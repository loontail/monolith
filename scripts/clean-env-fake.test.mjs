// Tests for clean-env's FAKE_CLAUDE_* knobs, accepted only next to a checked
// MONOLITH_DEV_CLAUDE_EXE=<workspace-built fake-claude>, and for MONOLITH_DEV_GIT_TOOLS=<build
// output>; never taken from the user's environment. Windows only (PowerShell and the user's default environment block).
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skip = process.platform !== 'win32';
const fakeClaude = join('target', 'debug', 'fake-claude.exe');

const cleanEnv = (...args) =>
  spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'scripts', 'clean-env.ps1'), ...args],
    { cwd: root, encoding: 'utf8', timeout: 120_000 },
  );

// Runs PowerShell code with the module imported (its stdout is the test's data).
const withModule = (code) => {
  const module = join(root, 'scripts', 'lib', 'MonolithDev.psm1').replaceAll("'", "''");
  return spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `$ErrorActionPreference = 'Stop'; Import-Module '${module}' -Force -DisableNameChecking; ${code}`,
    ],
    { cwd: root, encoding: 'utf8', timeout: 120_000 },
  );
};

// PowerShell wraps error messages at the console width: compare with whitespace collapsed.
const flat = (text) => text.replace(/\s+/g, ' ');

const json = (r) => {
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('knob names: FAKE_CLAUDE_ plus letters, digits and underscores', { skip }, () => {
  const good = ['FAKE_CLAUDE_MCP', 'FAKE_CLAUDE_EXTENSIONS', 'fake_claude_login_ms', 'FAKE_CLAUDE_2'];
  const bad = ['FAKE_CLAUDE_', 'FAKE_CLAUDEX', 'XFAKE_CLAUDE_MCP', 'FAKE_CLAUDE_A-B', 'FAKE_CLAUDE_A=B', 'FAKE', ''];
  const names = [...good, ...bad];
  const list = names.map((n) => `'${n}'`).join(',');
  const result = json(
    withModule(`ConvertTo-Json -Compress @(@(${list}) | ForEach-Object { Test-FakeClaudeKnobName $_ })`),
  );
  assert.deepEqual(
    result,
    names.map((n) => good.includes(n)),
  );
});

test('the user environment never passes FAKE_CLAUDE_* names on', { skip }, () => {
  const result = json(
    withModule(
      `ConvertTo-Json -Compress @(@('FAKE_CLAUDE_MCP','fake_claude_x','FAKE_CLAUDE_','FAKE_CLAUDEX','RUST_LOG') | ForEach-Object { Test-RemovedName $_ })`,
    ),
  );
  assert.deepEqual(result, [true, true, true, false, false]);
});

test('split: knobs only with an accepted fake-claude, names as given', { skip }, () => {
  const accepted = json(
    withModule(
      `$s = Split-FakeClaudeKnobs -Assignments @('RUST_LOG=debug','fake_claude_mcp=mixed','FAKE_CLAUDEX=1','FAKE_CLAUDE_EXTENSIONS=a=b') -FakeClaudeAccepted; ConvertTo-Json -Compress @{ rest = @($s.Assignments); names = @($s.Knobs.Keys); values = @($s.Knobs.Values) }`,
    ),
  );
  assert.deepEqual(accepted.rest, ['RUST_LOG=debug', 'FAKE_CLAUDEX=1']);
  assert.deepEqual(accepted.names, ['fake_claude_mcp', 'FAKE_CLAUDE_EXTENSIONS']);
  assert.deepEqual(accepted.values, ['mixed', 'a=b']);

  const none = json(
    withModule(
      `$s = Split-FakeClaudeKnobs -Assignments @('RUST_LOG=debug'); ConvertTo-Json -Compress @{ rest = @($s.Assignments); count = $s.Knobs.Count }`,
    ),
  );
  assert.deepEqual(none, { rest: ['RUST_LOG=debug'], count: 0 });

  const refused = withModule(`Split-FakeClaudeKnobs -Assignments @('FAKE_CLAUDE_MCP=mixed') | Out-Null`);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Refusing to set FAKE_CLAUDE_MCP/);

  const twice = withModule(
    `Split-FakeClaudeKnobs -Assignments @('FAKE_CLAUDE_MCP=a','fake_claude_mcp=b') -FakeClaudeAccepted | Out-Null`,
  );
  assert.notEqual(twice.status, 0);
  assert.match(twice.stderr, /at most once/);
});

test('clean-env refuses knobs without the fake-claude override', { skip }, () => {
  const alone = cleanEnv('-ShowEnvironment', '--', 'FAKE_CLAUDE_MCP=mixed');
  assert.notEqual(alone.status, 0);
  assert.match(flat(alone.stderr), /Refusing to set FAKE_CLAUDE_MCP: FAKE_CLAUDE_\* knobs are only for the dev app/);
  assert.match(flat(alone.stderr), /MONOLITH_DEV_CLAUDE_EXE=target\\debug\\fake-claude\.exe/);

  const profile = cleanEnv('-ProfileId', 'sandbox', '-ShowEnvironment', '--', 'FAKE_CLAUDE_MCP=mixed');
  assert.notEqual(profile.status, 0);
  assert.match(profile.stderr, /Refusing to set FAKE_CLAUDE_MCP/);

  // A lookalike is no knob: the Appendix B.3 allowlist refuses it as before.
  const lookalike = cleanEnv('-ShowEnvironment', '--', 'FAKE_CLAUDEX=1');
  assert.notEqual(lookalike.status, 0);
  assert.match(flat(lookalike.stderr), /Refusing to set FAKE_CLAUDEX: only these non-secret names/);
});

test('clean-env takes the stand-ins beside git from the build output only', { skip }, (t) => {
  for (const [value, why] of [
    ['C:\\Windows\\System32', /is not a target\\debug or target\\release folder of this workspace/],
    ['target', /is not a target\\debug or target\\release folder of this workspace/],
    ['target\\debug\\deps', /is not a target\\debug or target\\release folder of this workspace/],
    ['', /the value is empty/],
  ]) {
    const r = cleanEnv('-ShowEnvironment', '--', `MONOLITH_DEV_GIT_TOOLS=${value}`);
    assert.notEqual(r.status, 0, value);
    assert.match(flat(r.stderr), why, value);
  }
  const profile = cleanEnv('-ProfileId', 'sandbox', '-ShowEnvironment', '--', 'MONOLITH_DEV_GIT_TOOLS=target\\debug');
  assert.notEqual(profile.status, 0);
  assert.match(flat(profile.stderr), /MONOLITH_DEV_GIT_TOOLS is for the dev app/);
  // Never from the user's environment.
  const removed = json(withModule(`ConvertTo-Json -Compress @(Test-RemovedName 'MONOLITH_DEV_GIT_TOOLS')`));
  assert.deepEqual([removed].flat(), [true]);
  if (!existsSync(join(root, 'target', 'debug', 'fake-gcm.exe'))) {
    t.skip('fake-git-tools is not built');
    return;
  }
  const r = cleanEnv('-ShowEnvironment', '--', 'MONOLITH_DEV_GIT_TOOLS=target\\debug');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+MONOLITH_DEV_GIT_TOOLS=.*\\target\\debug$/m);
});

test('clean-env -ShowEnvironment without a command exits 0', { skip }, () => {
  const r = cleanEnv('-ShowEnvironment');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+TERM_PROGRAM=Monolith$/m);
  assert.doesNotMatch(r.stdout, /^\s+FAKE_CLAUDE_/im);
});

test('clean-env passes knobs next to the workspace-built fake-claude', { skip }, (t) => {
  if (!existsSync(join(root, fakeClaude))) {
    t.skip('fake-claude is not built');
    return;
  }
  const r = cleanEnv('-ShowEnvironment', '--', `MONOLITH_DEV_CLAUDE_EXE=${fakeClaude}`, 'FAKE_CLAUDE_EXTENSIONS=rich');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+MONOLITH_DEV_CLAUDE_EXE=.*fake-claude\.exe$/m);
  // Listed by name; the value stays hidden.
  assert.match(r.stdout, /^\s+FAKE_CLAUDE_EXTENSIONS$/m);
  assert.doesNotMatch(r.stdout, /FAKE_CLAUDE_EXTENSIONS=/);

  // The override's own refusals come first, so the reason is the right one.
  const profile = cleanEnv(
    '-ProfileId',
    'sandbox',
    '-ShowEnvironment',
    '--',
    `MONOLITH_DEV_CLAUDE_EXE=${fakeClaude}`,
    'FAKE_CLAUDE_MCP=mixed',
  );
  assert.notEqual(profile.status, 0);
  assert.match(
    flat(profile.stderr),
    /MONOLITH_DEV_CLAUDE_EXE is for the dev app with fake-claude in the sandbox profile/,
  );
});
