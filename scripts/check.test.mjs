// The gate's own options and steps (scripts/check.mjs). No step is run.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { listLines, parseArguments, selectSteps, STEPS, UsageError } from './check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = (...args) => spawnSync(process.execPath, [join(root, 'scripts', 'check.mjs'), ...args], { encoding: 'utf8' });

test('the steps, in order, with cross-clippy beside clippy', () => {
  assert.deepEqual(
    STEPS.map((s) => s.name),
    ['fmt', 'clippy', 'cross-clippy', 'cargo-test', 'deny', 'lint', 'svelte-check', 'js-test', 'storybook', 'script-test', 'npm-licenses', 'gitleaks', 'scan-sensitive', 'cli-drift', 'plugin-validate'],
  );
  assert.deepEqual(
    STEPS.filter((s) => !s.inFast).map((s) => s.name),
    ['cargo-test', 'deny', 'js-test', 'storybook', 'script-test'],
  );
});

test('--only, --skip, --fast and --list', () => {
  assert.deepEqual(parseArguments(['--only', 'fmt,lint', 'gitleaks', '--fast']), { only: ['fmt', 'lint', 'gitleaks'], skip: [], fast: true, changed: null, list: false, help: false });
  assert.deepEqual(parseArguments(['--skip=deny', '--list']).skip, ['deny']);
  assert.deepEqual(parseArguments(['--', '--only', 'FMT']).only, ['fmt']);
  assert.throws(() => parseArguments(['--only', 'nope']), UsageError);
  assert.throws(() => parseArguments(['--only']), /needs one or more step names/);
  assert.throws(() => parseArguments(['-Only', 'fmt']), /Unknown argument '-Only'/);

  const fast = selectSteps(parseArguments(['--fast', '--skip', 'gitleaks']));
  assert.ok(!fast.selected.some((s) => ['cargo-test', 'deny', 'js-test', 'storybook', 'script-test', 'gitleaks'].includes(s.name)));
  assert.deepEqual(fast.notRun, ['cargo-test (--fast)', 'deny (--fast)', 'js-test (--fast)', 'storybook (--fast)', 'script-test (--fast)', 'gitleaks (--skip)']);
  const only = selectSteps(parseArguments(['--only', 'cli-drift,fmt']));
  assert.deepEqual(only.selected.map((s) => s.name), ['fmt', 'cli-drift']);
});

test('--changed takes main, or the base after =, and keeps the other options', () => {
  assert.equal(parseArguments(['--changed']).changed, 'main');
  assert.equal(parseArguments(['--changed=origin/main', '--skip', 'cross-clippy']).changed, 'origin/main');
  assert.throws(() => parseArguments(['--changed', 'lint']), /Unknown argument 'lint'/, 'a base needs =');
  assert.throws(() => parseArguments(['--changed=']), UsageError);
  const changed = selectSteps(parseArguments(['--changed', '--fast']));
  assert.ok(!changed.selected.some((s) => s.name === 'cargo-test'), '--fast still leaves its steps out');
});

test('--list prints every step and exits 0; a usage error exits 2', () => {
  const list = check('--list');
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(list.stdout.trimEnd().split('\n'), listLines());
  assert.match(list.stdout, /^cross-clippy {5}node scripts\/cross-clippy\.mjs$/m);
  assert.match(list.stdout, /^deny {13}cargo deny check {2}\(skipped by --fast\)$/m);
  const bad = check('--only', 'nope');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown step 'nope'\.\nUsage: node scripts\/check\.mjs/);
});

test('nothing in the workspace starts a PowerShell script', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.check, 'node scripts/check.mjs');
  for (const text of Object.values(pkg.scripts)) assert.doesNotMatch(text, /powershell|pwsh|\.ps1/i, text);
  const workflow = readFileSync(join(root, '.github', 'workflows', 'check.yml'), 'utf8');
  assert.match(workflow, /- os: windows-latest\n/);
  assert.match(workflow, /- os: macos-latest\n/);
  assert.match(workflow, /run: node scripts\/check\.mjs\n/);
  assert.doesNotMatch(workflow, /\.ps1/);
});
