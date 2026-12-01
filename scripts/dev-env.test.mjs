// The Appendix B rules of the dev scripts (scripts/lib/dev-env.mjs): what leaves the user's
// environment, what is added, the --settings guard and which claude invocations run.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ASSIGN_ALLOW_NAMES,
  assertChildEnvironment,
  assertDevProfileId,
  childEnvironment,
  claudeInvocationKind,
  compareVersions,
  devSettingsGuardJson,
  EnvMap,
  FORBIDDEN_SETTINGS_KEYS,
  formatChildEnvironment,
  hasBareFlag,
  isClaudeCommand,
  isFakeClaudeKnobName,
  isRemovedName,
  parseJsonOutput,
  PROVIDER_GUARD_NAMES,
  providerVariableNotices,
  splitFakeClaudeKnobs,
  splitSettingsArgument,
} from './lib/dev-env.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const profile = { id: 'spike-a', configDir: '/dev/profiles/spike-a/claude', tmpDir: '/dev/profiles/spike-a/tmp' };

test('the user environment loses vendor, IDE and terminal markers and keeps the user\'s own CLI choices', () => {
  for (const name of [
    'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'claude_code_oauth_token', 'ANTHROPIC_API_KEY', 'OTEL_EXPORTER_OTLP_HEADERS',
    'VSCODE_PID', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'CCR_SESSION', 'WT_SESSION', 'TRACEPARENT', 'DISABLE_AUTOUPDATER',
    'MONOLITH_DEV_CLAUDE_EXE', 'monolith_dev_git_tools', 'FAKE_CLAUDE_MCP', 'fake_claude_x', 'FAKE_CLAUDE_',
  ]) {
    assert.equal(isRemovedName(name), true, name);
  }
  for (const name of ['PATH', 'HOME', 'RUST_LOG', 'FAKE_CLAUDEX', 'CLAUDE_CODE_SKIP_PROMPT_HISTORY', 'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CODE_CLIENT_KEY']) {
    assert.equal(isRemovedName(name), false, name);
  }
});

test('a poisoned parent environment gives the exact child', () => {
  const base = new EnvMap(
    {
      PATH: '/usr/bin',
      HOME: '/home/u',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'sdk-ts',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_AGENT_SDK_VERSION: '0.2',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
      ANTHROPIC_API_KEY: 'sk-x',
      CLAUDE_CODE_OAUTH_TOKEN: 't',
      CLAUDE_CODE_USE_BEDROCK: '1',
      TERM_PROGRAM: 'vscode',
      VSCODE_INJECTION: '1',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://x',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
      MONOLITH_DEV_CLAUDE_SETTINGS: '{}',
    },
    { caseInsensitive: false },
  );
  const child = childEnvironment(base, { profile, assignments: ['RUST_LOG=debug'], termProgramVersion: '1.2.3' });
  assert.deepEqual(Object.fromEntries(child.variables.entries()), {
    PATH: '/usr/bin',
    HOME: '/home/u',
    CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
    CLAUDE_CONFIG_DIR: profile.configDir,
    CLAUDE_CODE_TMPDIR: profile.tmpDir,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    TERM_PROGRAM: 'Monolith',
    TERM_PROGRAM_VERSION: '1.2.3',
    RUST_LOG: 'debug',
  });
  assert.equal(child.profileId, 'spike-a');
  assert.equal(child.removed.length, 13);
  assert.deepEqual(providerVariableNotices(child.removed), [
    'WARNING: Your user environment defines ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, CLAUDE_CODE_USE_BEDROCK; Monolith does not pass these to sessions.',
    'WARNING: Your user environment defines DISABLE_AUTOUPDATER; Monolith never sets it, so it is not passed on (brief A.12).',
  ]);
});

test('only allowlisted, non-secret names may be added', () => {
  const base = new EnvMap({ PATH: '/bin' });
  for (const name of ASSIGN_ALLOW_NAMES) childEnvironment(base, { profile, assignments: [`${name}=1`] });
  for (const assignment of ['ANTHROPIC_API_KEY=x', 'CLAUDE_CODE_ENTRYPOINT=cli', 'MONOLITH_DEV_HMR_PORT=1', 'FAKE_CLAUDEX=1']) {
    assert.throws(() => childEnvironment(base, { profile, assignments: [assignment] }), /only these non-secret names/, assignment);
  }
  assert.throws(() => childEnvironment(base, { profile, assignments: ['=x'] }), /Expected NAME=VALUE/);
});

test('the child check refuses what Appendix B forbids', () => {
  const ok = new EnvMap({ TERM_PROGRAM: 'Monolith' });
  assertChildEnvironment(ok);
  for (const name of ['CLAUDE_CODE_ENTRYPOINT', 'CLAUDECODE', 'anthropic_x', 'VSCODE_X', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_AGENT_SDK_X']) {
    assert.throws(() => assertChildEnvironment(ok.clone().set(name, '1')), /must not contain/, name);
  }
  assert.throws(() => assertChildEnvironment(new EnvMap({ TERM_PROGRAM: 'vscode' })), /TERM_PROGRAM must be Monolith/);
});

test('names fold case on Windows only, keeping the first spelling', () => {
  const folded = new EnvMap([['Path', 'a']], { caseInsensitive: true }).set('PATH', 'b');
  assert.deepEqual(folded.entries(), [['Path', 'b']]);
  const exact = new EnvMap([['Path', 'a']], { caseInsensitive: false }).set('PATH', 'b');
  assert.deepEqual(exact.entries(), [['Path', 'a'], ['PATH', 'b']]);
});

test('--show-environment prints values only for the names Monolith sets', () => {
  const child = childEnvironment(new EnvMap({ SECRETISH: 'hunter2', CLAUDECODE: '1' }), { profile });
  const lines = formatChildEnvironment(child);
  assert.match(lines[0], /^Child environment: 7 variables, dev profile spike-a/);
  assert.ok(lines.includes('  SECRETISH'));
  assert.ok(lines.includes('  TERM_PROGRAM=Monolith'));
  assert.ok(lines.includes(`  CLAUDE_CONFIG_DIR=${profile.configDir}`));
  assert.ok(!lines.some((l) => l.includes('hunter2')));
  assert.equal(lines.at(-1), 'Removed from the user environment: CLAUDECODE');

  // Windows keeps the base's spelling of a name Monolith sets; its value is still shown.
  const windows = childEnvironment(new EnvMap({ Term: 'dumb', term_x: 'hidden' }, { caseInsensitive: true }), { profile });
  const shown = formatChildEnvironment(windows);
  assert.ok(shown.includes('  Term=xterm-256color'), shown.join('\n'));
  assert.ok(shown.includes('  term_x'));
  // Elsewhere another case is another variable, the user's own.
  const posix = childEnvironment(new EnvMap({ Term: 'mine' }, { caseInsensitive: false }), { profile });
  assert.ok(formatChildEnvironment(posix).includes('  Term'));
});

test('knob names: FAKE_CLAUDE_ plus letters, digits and underscores', () => {
  const good = ['FAKE_CLAUDE_MCP', 'FAKE_CLAUDE_EXTENSIONS', 'fake_claude_login_ms', 'FAKE_CLAUDE_2'];
  const bad = ['FAKE_CLAUDE_', 'FAKE_CLAUDEX', 'XFAKE_CLAUDE_MCP', 'FAKE_CLAUDE_A-B', 'FAKE_CLAUDE_A=B', 'FAKE', '', 'FAKE_CLAUDE_A\n'];
  for (const name of good) assert.equal(isFakeClaudeKnobName(name), true, name);
  for (const name of bad) assert.equal(isFakeClaudeKnobName(name), false, name);
});

test('split: knobs only with an accepted fake-claude, names as given', () => {
  const accepted = splitFakeClaudeKnobs(['RUST_LOG=debug', 'fake_claude_mcp=mixed', 'FAKE_CLAUDEX=1', 'FAKE_CLAUDE_EXTENSIONS=a=b'], true);
  assert.deepEqual(accepted.assignments, ['RUST_LOG=debug', 'FAKE_CLAUDEX=1']);
  assert.deepEqual(accepted.knobs, [
    ['fake_claude_mcp', 'mixed'],
    ['FAKE_CLAUDE_EXTENSIONS', 'a=b'],
  ]);
  assert.deepEqual(splitFakeClaudeKnobs(['RUST_LOG=debug']), { assignments: ['RUST_LOG=debug'], knobs: [] });
  assert.throws(() => splitFakeClaudeKnobs(['FAKE_CLAUDE_MCP=mixed']), /Refusing to set FAKE_CLAUDE_MCP/);
  assert.throws(() => splitFakeClaudeKnobs(['FAKE_CLAUDE_MCP=a', 'fake_claude_mcp=b'], true), /at most once/);
});

test('which claude invocations run, and which the user runs', () => {
  const table = [
    [['--version'], 'info'],
    [['-v'], 'info'],
    [['--help'], 'info'],
    [['mcp', 'list', '--help'], 'info'],
    [['auth', 'status'], 'subcommand'],
    [['auth', 'status', '--json'], 'subcommand'],
    [['agents', '--json'], 'subcommand'],
    [['plugin', 'validate', 'x', '--strict'], 'subcommand'],
    [['plugins', 'list'], 'subcommand'],
    [['mcp', 'get', 'x'], 'subcommand'],
    [['doctor'], 'subcommand'],
    [['auth', 'login'], 'refused'],
    [['setup-token'], 'refused'],
    [['install'], 'refused'],
    [['update'], 'refused'],
    [['remote-control'], 'refused'],
    [['mcp', 'add', 'x'], 'refused'],
    [['agents'], 'refused'],
    [['-p', 'hello'], 'session'],
    [[], 'session'],
    [['--Version'], 'session'],
  ];
  for (const [args, kind] of table) assert.equal(claudeInvocationKind(args), kind, args.join(' '));
});

test('the settings guard blanks provider variables and refuses credential, dialog and bypass keys', () => {
  const plain = JSON.parse(devSettingsGuardJson(null));
  assert.equal(plain.cleanupPeriodDays, 3650);
  assert.deepEqual(Object.keys(plain.env), PROVIDER_GUARD_NAMES);
  assert.ok(Object.values(plain.env).every((v) => v === ''));

  const merged = JSON.parse(devSettingsGuardJson('{"model":"haiku","env":{"RUST_LOG":"debug"}}'));
  assert.equal(merged.model, 'haiku');
  assert.equal(merged.env.RUST_LOG, 'debug');
  assert.equal(merged.env.ANTHROPIC_API_KEY, '');

  for (const key of FORBIDDEN_SETTINGS_KEYS) {
    assert.throws(() => devSettingsGuardJson(JSON.stringify({ [key.toUpperCase()]: 1 })), /credential, login or dialog-answering/, key);
  }
  assert.throws(() => devSettingsGuardJson('{"permissions":{"allowDangerouslySkipPermissions":true}}'), /permissions\.allowDangerouslySkipPermissions/);
  assert.throws(() => devSettingsGuardJson('{"permissions":{"defaultMode":"BypassPermissions"}}'), /bypassPermissions/);
  assert.throws(() => devSettingsGuardJson('{"env":{"ANTHROPIC_BASE_URL":"http://x"}}'), /Refusing --settings env name ANTHROPIC_BASE_URL/);
  assert.throws(() => devSettingsGuardJson('{"env":{"RUST_LOG":"a","rust_log":"b"}}'), /appears twice/);
  assert.throws(() => devSettingsGuardJson('{"env":{},"ENV":{}}'), /more than one env block/);
  assert.throws(() => devSettingsGuardJson('{"env":[]}'), /must be an object/);
  assert.throws(() => devSettingsGuardJson('[]'), /must be an object/);
  assert.throws(() => devSettingsGuardJson(JSON.stringify({ big: 'x'.repeat(31000) })), /too long/);
});

test('--settings is taken out of the arguments, inline or from a file', () => {
  assert.deepEqual(splitSettingsArgument(['-p', 'x'], '.'), { rest: ['-p', 'x'], settings: null });
  assert.deepEqual(splitSettingsArgument(['--settings', '{"a":1}', '-p'], '.'), { rest: ['-p'], settings: '{"a":1}' });
  const dir = mkdtempSync(join(tmpdir(), 'monolith-settings-'));
  try {
    writeFileSync(join(dir, 's.json'), '\ufeff{"b":2}');
    assert.deepEqual(splitSettingsArgument(['--settings=s.json'], dir), { rest: [], settings: '{"b":2}' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.throws(() => splitSettingsArgument(['--settings'], '.'), /needs a value/);
  assert.throws(() => splitSettingsArgument(['--settings={}', '--settings', '{}'], '.'), /at most once/);
});

test('small helpers: profile ids, claude names, --bare, versions, JSON after other lines', () => {
  assertDevProfileId('spike-a');
  for (const bad of ['', 'Spike', '-a', 'a_b', 'a'.repeat(33)]) assert.throws(() => assertDevProfileId(bad), /Invalid dev profile id/, bad);
  for (const name of ['claude', 'claude.exe', 'CLAUDE.EXE', 'C:\\x\\claude.exe', '/usr/local/bin/claude']) assert.equal(isClaudeCommand(name), true, name);
  for (const name of ['pnpm', 'claude-code', 'fake-claude', 'claudex']) assert.equal(isClaudeCommand(name), false, name);
  assert.equal(hasBareFlag(['-p', '--bare']), true);
  assert.equal(hasBareFlag(['--bare=1']), true);
  assert.equal(hasBareFlag(['--barely']), false);
  assert.ok(compareVersions('2.1.331', '2.1.330') > 0);
  assert.ok(compareVersions('2.1.330 (Claude Code)', '2.1.330') === 0);
  assert.ok(compareVersions('2.0.999', '2.1.0') < 0);
  assert.deepEqual(parseJsonOutput('warning: x\n{"a":\n1}\n'), { a: 1 });
  assert.equal(parseJsonOutput('no json'), null);
  assert.equal(parseJsonOutput('{ broken'), null);
});

test('the forbidden settings keys stay in the form the adapter\'s test reads', () => {
  // crates/monolith-adapter-claude/src/plugin.rs the_allowlist_and_the_dev_scripts_guard_agree
  // reads this block of dev-env.mjs the same way.
  const text = readFileSync(join(root, 'scripts', 'lib', 'dev-env.mjs'), 'utf8');
  const block = text.split('export const FORBIDDEN_SETTINGS_KEYS = [')[1];
  const names = block
    .slice(0, block.indexOf('\n];'))
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .flatMap((l) => l.split(','))
    .map((n) => n.trim().replace(/^'|'$/g, ''))
    .filter(Boolean);
  assert.deepEqual(names, FORBIDDEN_SETTINGS_KEYS);
});
