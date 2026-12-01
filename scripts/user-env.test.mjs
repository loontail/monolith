// The user's default environment of the dev scripts (scripts/lib/user-env.mjs): on macOS and
// Linux the login shell's, read between markers, started from a minimal environment, with the
// minimal one taken when the shell fails or takes too long. Never this process's environment.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { LAUNCHD_PATH, loginShellEnvironment, minimalEnvironment, parseMarkedEnvironment, userDefaultEnvironment } from './lib/user-env.mjs';

const posix = process.platform !== 'win32';
const dir = mkdtempSync(join(tmpdir(), 'monolith-user-env-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A stand-in login shell: a /bin/sh script that gets the -l -i -c arguments. */
function shell(name, body) {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const user = { username: 'u', homedir: dir, shell: '/bin/zsh' };

test('the minimal environment is launchd-like', () => {
  const own = { LANG: 'ru_RU.UTF-8', SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd.x/Listeners', CLAUDECODE: '1', HOME: '/elsewhere' };
  const env = minimalEnvironment({ user, tmpdir: '/var/folders/x/T/', own });
  assert.deepEqual(Object.fromEntries(env.entries()), {
    HOME: dir,
    USER: 'u',
    LOGNAME: 'u',
    SHELL: '/bin/zsh',
    TMPDIR: '/var/folders/x/T/',
    PATH: LAUNCHD_PATH,
    // English in UTF-8, whatever this process has: the app speaks English.
    LANG: 'en_US.UTF-8',
    SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd.x/Listeners',
  });
  assert.equal(env.caseInsensitive, false);
  // Only what looks like a socket path passes.
  const odd = minimalEnvironment({ user, tmpdir: null, own: { LANG: 'x; rm -rf', SSH_AUTH_SOCK: 'relative' } });
  assert.deepEqual(odd.names(), ['HOME', 'USER', 'LOGNAME', 'SHELL', 'PATH', 'LANG']);
  assert.equal(odd.get('LANG'), 'en_US.UTF-8');
});

test('entries between the markers, NUL-separated, values with newlines and equals signs', () => {
  const out = Buffer.from('motd noise BEGIN' + 'A=1\0B=x=y\0C=line1\nline2\0=bad\0D=\0' + 'END trailing', 'utf8');
  assert.deepEqual(parseMarkedEnvironment(out, 'BEGIN', 'END'), [
    ['A', '1'],
    ['B', 'x=y'],
    ['C', 'line1\nline2'],
    ['D', ''],
  ]);
  assert.equal(parseMarkedEnvironment('BEGIN A=1', 'BEGIN', 'END'), null);
  assert.equal(parseMarkedEnvironment('A=1 END', 'BEGIN', 'END'), null);
});

test('the login shell is started as -l -i -c from the minimal environment, and what it prints is the base', { skip: !posix }, async () => {
  const fake = shell(
    'fake-login',
    // Records its arguments, then runs the command it was given as sh would.
    `[ "$1" = "-l" ] && [ "$2" = "-i" ] && [ "$3" = "-c" ] || exit 9\nexport FROM_RC=yes\nexport PWD=/somewhere SHLVL=3\necho "rc noise"\nexec /bin/sh -c "$4"`,
  );
  const minimal = minimalEnvironment({ user: { ...user, shell: fake }, tmpdir: null });
  process.env.CLAUDECODE = '1';
  try {
    const { env, warning } = await loginShellEnvironment({ minimal });
    assert.equal(warning, null);
    assert.equal(env.get('FROM_RC'), 'yes');
    assert.equal(env.get('HOME'), dir);
    assert.equal(env.get('SHELL'), fake);
    assert.equal(env.get('PATH'), LAUNCHD_PATH);
    // This process's own environment never reaches the base.
    assert.equal(env.has('CLAUDECODE'), false);
    // The printing shell's own state is left out.
    for (const name of ['PWD', 'SHLVL', 'OLDPWD', '_']) assert.equal(env.has(name), false, name);
  } finally {
    delete process.env.CLAUDECODE;
  }
});

test('a shell that fails, prints nothing or hangs gives the minimal environment and says why', { skip: !posix }, async () => {
  const minimalFor = (path) => minimalEnvironment({ user: { ...user, shell: path }, tmpdir: null });
  const failing = await loginShellEnvironment({ minimal: minimalFor(shell('exit-1', 'exit 1')) });
  assert.match(failing.warning, /ended \(1\) without printing its environment/);
  assert.equal(failing.env.get('PATH'), LAUNCHD_PATH);

  const silent = await loginShellEnvironment({ minimal: minimalFor(shell('silent', 'echo "only noise"')) });
  assert.match(silent.warning, /without printing its environment/);

  const started = Date.now();
  const hanging = await loginShellEnvironment({ minimal: minimalFor(shell('hang', 'sleep 30')), timeoutMs: 300 });
  assert.match(hanging.warning, /printed nothing within 300 ms/);
  assert.ok(Date.now() - started < 5000);

  // What a startup file leaves running does not hold the capture.
  const daemon = await loginShellEnvironment({ minimal: minimalFor(shell('daemon', '(sleep 30) &\nexec /bin/sh -c "$4"')), timeoutMs: 5000 });
  assert.equal(daemon.warning, null);

  for (const path of [join(dir, 'no-such-shell'), 'zsh', join(dir, 'not-executable')]) {
    if (path.endsWith('not-executable')) writeFileSync(path, '#!/bin/sh\n');
    const result = await loginShellEnvironment({ minimal: minimalFor(path) });
    assert.match(result.warning, /could not read the login shell's environment \(the login shell .* is not an executable file\)/, path);
  }
});

test("the user's real default environment has no marker of this process", async () => {
  process.env.CLAUDE_CODE_CHILD_SESSION = 'from-this-process';
  try {
    const { env } = await userDefaultEnvironment();
    assert.notEqual(env.get('CLAUDE_CODE_CHILD_SESSION'), 'from-this-process');
    assert.ok(env.get('PATH'), 'a PATH');
  } finally {
    delete process.env.CLAUDE_CODE_CHILD_SESSION;
  }
});
