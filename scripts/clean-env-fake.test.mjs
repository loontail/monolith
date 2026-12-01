// Tests for clean-env's FAKE_CLAUDE_* knobs, accepted only next to a checked
// MONOLITH_DEV_CLAUDE_EXE=<workspace-built fake-claude>, and for MONOLITH_DEV_GIT_TOOLS=<build
// output>; never taken from the user's environment. The CLI runs as it does for a developer,
// with the user's default environment (Windows: CreateEnvironmentBlock's; macOS: the login shell's).
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { fakeClaudeExample, isRemovedName } from './lib/dev-env.mjs';
import { parseArguments } from './clean-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const fakeClaude = fakeClaudeExample();
const gcm = join(root, 'target', 'debug', windows ? 'fake-gcm.exe' : 'fake-gcm');
const debugDir = join('target', 'debug');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const cleanEnv = (...args) =>
  spawnSync(process.execPath, [join(root, 'scripts', 'clean-env.mjs'), ...args], { cwd: root, encoding: 'utf8', timeout: 120_000 });

test('options, then NAME=VALUE pairs, then the command', () => {
  const parsed = parseArguments([
    '--profile-id',
    'spike-a',
    '--working-directory=w',
    '--show-environment',
    '--',
    'RUST_LOG=1',
    'monolith_dev_claude_exe=f',
    'MONOLITH_DEV_GIT_TOOLS=g',
    'claude',
    '-p',
    'A=B',
  ]);
  assert.deepEqual(parsed.options, {
    profileId: 'spike-a',
    workingDirectory: 'w',
    allowBelowGate: false,
    showEnvironment: true,
    harness: false,
    help: false,
  });
  assert.deepEqual(parsed.assignments, ['RUST_LOG=1']);
  assert.equal(parsed.fakeClaude, 'f');
  assert.equal(parsed.gitTools, 'g');
  assert.equal(parsed.command, 'claude');
  assert.deepEqual(parsed.commandArgs, ['-p', 'A=B']);
  assert.throws(() => parseArguments(['--profile']), /Unknown option '--profile'/);
  assert.throws(() => parseArguments(['--profile-id']), /needs a value/);
  assert.throws(() => parseArguments(['MONOLITH_DEV_CLAUDE_EXE=a', 'MONOLITH_DEV_CLAUDE_EXE=b']), /at most once/);
});

test('the user environment never passes FAKE_CLAUDE_* names on', () => {
  assert.deepEqual(
    ['FAKE_CLAUDE_MCP', 'fake_claude_x', 'FAKE_CLAUDE_', 'FAKE_CLAUDEX', 'RUST_LOG'].map(isRemovedName),
    [true, true, true, false, false],
  );
});

test('clean-env refuses knobs without the fake-claude override', () => {
  const alone = cleanEnv('--show-environment', '--', 'FAKE_CLAUDE_MCP=mixed');
  assert.notEqual(alone.status, 0);
  assert.match(alone.stderr, /Refusing to set FAKE_CLAUDE_MCP: FAKE_CLAUDE_\* knobs are only for the dev app/);
  assert.match(alone.stderr, new RegExp(`MONOLITH_DEV_CLAUDE_EXE=${escape(fakeClaude)}`));

  const profile = cleanEnv('--profile-id', 'sandbox', '--show-environment', '--', 'FAKE_CLAUDE_MCP=mixed');
  assert.notEqual(profile.status, 0);
  assert.match(profile.stderr, /Refusing to set FAKE_CLAUDE_MCP/);

  // A lookalike is no knob: the Appendix B.3 allowlist refuses it as before.
  const lookalike = cleanEnv('--show-environment', '--', 'FAKE_CLAUDEX=1');
  assert.notEqual(lookalike.status, 0);
  assert.match(lookalike.stderr, /Refusing to set FAKE_CLAUDEX: only these non-secret names/);
});

test('clean-env takes the stand-ins beside git from the build output only', (t) => {
  const notBuildOutput = /is not a target[\\/]debug or target[\\/]release folder of this workspace/;
  for (const [value, why] of [
    [windows ? 'C:\\Windows\\System32' : '/usr/bin', notBuildOutput],
    ['target', notBuildOutput],
    [join('target', 'debug', 'deps'), notBuildOutput],
    ['', /the value is empty/],
  ]) {
    const r = cleanEnv('--show-environment', '--', `MONOLITH_DEV_GIT_TOOLS=${value}`);
    assert.notEqual(r.status, 0, value);
    assert.match(r.stderr, why, value);
  }
  const profile = cleanEnv('--profile-id', 'sandbox', '--show-environment', '--', `MONOLITH_DEV_GIT_TOOLS=${debugDir}`);
  assert.notEqual(profile.status, 0);
  assert.match(profile.stderr, /MONOLITH_DEV_GIT_TOOLS is for the dev app/);
  // Never from the user's environment.
  assert.equal(isRemovedName('MONOLITH_DEV_GIT_TOOLS'), true);
  if (!existsSync(gcm)) {
    t.skip('fake-git-tools is not built');
    return;
  }
  const r = cleanEnv('--show-environment', '--', `MONOLITH_DEV_GIT_TOOLS=${debugDir}`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+MONOLITH_DEV_GIT_TOOLS=.*[\\/]target[\\/]debug$/m);
});

test('clean-env --show-environment without a command exits 0', () => {
  const r = cleanEnv('--show-environment');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^\s+TERM_PROGRAM=Monolith$/m);
  assert.match(r.stdout, /^\s+CLAUDE_CONFIG_DIR=.*[\\/]Monolith-dev[\\/]profiles[\\/]sandbox[\\/]claude$/m);
  assert.doesNotMatch(r.stdout, /^\s+FAKE_CLAUDE_/im);
  // This test runs wherever the gate runs, possibly inside a Claude Code session: none of
  // its markers may show.
  assert.doesNotMatch(r.stdout, /^\s+(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_CHILD_SESSION|VSCODE_\w+)$/m);
});

test('clean-env refuses a real claude without a dev profile, and sign-in subcommands', () => {
  const noProfile = cleanEnv('--', 'claude', '--version');
  assert.notEqual(noProfile.status, 0);
  assert.match(noProfile.stderr, /A real claude needs a dev profile/);
  const login = cleanEnv('--profile-id', 'sandbox', '--', 'claude', 'auth', 'login');
  assert.notEqual(login.status, 0);
  assert.match(login.stderr, /Refusing 'claude auth'/);
  const other = cleanEnv('--profile-id', 'sandbox', '--', 'node', '--version');
  assert.notEqual(other.status, 0);
  assert.match(other.stderr, /--profile-id with a program other than claude needs --harness/);
});

test('clean-env passes knobs next to the workspace-built fake-claude', (t) => {
  if (!existsSync(join(root, fakeClaude))) {
    t.skip('fake-claude is not built');
    return;
  }
  const r = cleanEnv('--show-environment', '--', `MONOLITH_DEV_CLAUDE_EXE=${fakeClaude}`, 'FAKE_CLAUDE_EXTENSIONS=rich');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^\\s+MONOLITH_DEV_CLAUDE_EXE=.*fake-claude${windows ? '\\.exe' : ''}$`, 'm'));
  // Listed by name; the value stays hidden.
  assert.match(r.stdout, /^\s+FAKE_CLAUDE_EXTENSIONS$/m);
  assert.doesNotMatch(r.stdout, /FAKE_CLAUDE_EXTENSIONS=/);

  // The override's own refusals come first, so the reason is the right one.
  const profile = cleanEnv('--profile-id', 'sandbox', '--show-environment', '--', `MONOLITH_DEV_CLAUDE_EXE=${fakeClaude}`, 'FAKE_CLAUDE_MCP=mixed');
  assert.notEqual(profile.status, 0);
  assert.match(profile.stderr, /MONOLITH_DEV_CLAUDE_EXE is for the dev app with fake-claude in the sandbox profile/);
});

test('clean-env runs a command with exactly the clean environment', () => {
  const r = cleanEnv('--', process.execPath, '-e', 'process.stdout.write(JSON.stringify(process.env))');
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.TERM_PROGRAM, 'Monolith');
  assert.equal(env.COLORTERM, 'truecolor');
  for (const name of Object.keys(env)) {
    assert.doesNotMatch(name, /^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CODE_CHILD_SESSION|ANTHROPIC_|VSCODE_|FAKE_CLAUDE_)/i, name);
  }
});
