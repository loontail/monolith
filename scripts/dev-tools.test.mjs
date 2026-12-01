// The folders, processes and CLI checks of the dev scripts (scripts/lib/dev-paths.mjs,
// dev-process.mjs, dev-claude.mjs). Temporary folders only; no real claude is ever started.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { EnvMap } from './lib/dev-env.mjs';
import {
  binaryKind,
  claudeFileName,
  claudeInstallCandidates,
  isClaudeLauncher,
  resolveDevFakeClaudeExe,
  resolveDevGitToolsFolder,
  selectClaudeExecutable,
} from './lib/dev-claude.mjs';
import { assertScratchWorkingDirectory, devRoot, initializeProtectedDirectory, pathInside, samePath } from './lib/dev-paths.mjs';
import {
  appendPath,
  assertBatchSafeArguments,
  assertNothingFilledIn,
  pathEntries,
  quoteWindowsArgument,
  resolveCommandOnPath,
  runCaptured,
  spawnPlan,
} from './lib/dev-process.mjs';

const windows = process.platform === 'win32';
const exe = (name) => (windows ? `${name}.exe` : name);
const dir = mkdtempSync(join(tmpdir(), 'monolith-dev-tools-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const file = (path, content = 'x', mode = 0o644) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
  chmodSync(path, mode);
  return path;
};

test('the dev root is the OS\'s own place', () => {
  const root = devRoot();
  if (windows) assert.match(root, /[\\/]Monolith-dev$/);
  else if (process.platform === 'darwin') assert.match(root, /\/Library\/Application Support\/Monolith-dev$/);
  else assert.match(root, /\/Monolith-dev$/);
});

test('paths: inside and the same, by full path', () => {
  assert.equal(pathInside(join(dir, 'a', 'b'), dir), true);
  assert.equal(pathInside(dir, dir), true);
  assert.equal(pathInside(`${dir}-other`, dir), false);
  assert.equal(pathInside(join(dir, 'a', '..', '..', 'x'), dir), false);
  assert.equal(samePath(join(dir, 'a', '.'), `${join(dir, 'a')}/`), true);
});

test('claude runs only below <dev root>/scratch, without links on the way', { skip: windows }, () => {
  const root = join(dir, 'devroot');
  mkdirSync(join(root, 'scratch', 'ok'), { recursive: true });
  assertScratchWorkingDirectory(join(root, 'scratch', 'ok'), root);
  assertScratchWorkingDirectory(join(root, 'scratch', 'not-yet', 'there'), root);
  assert.throws(() => assertScratchWorkingDirectory(join(root, 'elsewhere'), root), /use a throwaway folder under/);
  assert.throws(() => assertScratchWorkingDirectory(join(root, 'scratch', '..', 'x'), root), /use a throwaway folder under/);
  mkdirSync(join(dir, 'outside'));
  symlinkSync(join(dir, 'outside'), join(root, 'scratch', 'link'));
  assert.throws(() => assertScratchWorkingDirectory(join(root, 'scratch', 'link', 'deeper'), root), /is a junction or symbolic link/);
});

test('a protected folder is private to the user', { skip: windows }, () => {
  const path = join(dir, 'profiles');
  mkdirSync(path, { mode: 0o755 });
  chmodSync(path, 0o755);
  initializeProtectedDirectory(path);
  assert.equal(lstatSync(path).mode & 0o777, 0o700);
});

test('PATH entries: absolute only, never the current folder', () => {
  const sep = windows ? ';' : ':';
  const abs = windows ? 'C:\\bin' : '/bin';
  assert.deepEqual(pathEntries(['', '.', 'rel', `"${abs}"`, ` ${abs} `].join(sep)), [abs, abs]);
});

test('commands are found on the child\'s PATH, executable files only', { skip: windows }, () => {
  const bin = join(dir, 'bin');
  file(join(bin, 'tool'), '#!/bin/sh\n', 0o755);
  file(join(bin, 'plain'), 'not runnable', 0o644);
  const env = new EnvMap({ PATH: `${bin}:relative` });
  assert.equal(resolveCommandOnPath('tool', env, dir), join(bin, 'tool'));
  assert.throws(() => resolveCommandOnPath('plain', env, dir), /was not found on the user's PATH/);
  assert.equal(resolveCommandOnPath('./bin/tool', env, dir), join(bin, 'tool'));
  assert.throws(() => resolveCommandOnPath('./bin/plain', env, dir), /is not executable/);
  assert.throws(() => resolveCommandOnPath('missing', env, dir), /was not found/);
});

test('arguments cmd.exe would misread are refused for batch targets', () => {
  assertBatchSafeArguments(['-C', 'apps/desktop', 'lint', 'a b']);
  for (const bad of ['a&b', 'a|b', '<x', '>x', '^x', '%PATH%', '!x', '"q"', 'a\nb']) {
    assert.throws(() => assertBatchSafeArguments([bad]), /cmd\.exe would interpret/, bad);
  }
  const plan = spawnPlan('/usr/bin/env', ['a b']);
  assert.deepEqual(plan, { file: '/usr/bin/env', args: ['a b'], options: {} });
});

test('Windows arguments are quoted as the C runtime reads them back', () => {
  const cases = [
    ['plain', 'plain'],
    ['C:\\no\\space\\', 'C:\\no\\space\\'],
    ['', '""'],
    ['a b', '"a b"'],
    ['C:\\some dir\\', '"C:\\some dir\\\\"'],
    ['C:\\some dir\\\\', '"C:\\some dir\\\\\\\\"'],
    ['a\\b c', '"a\\b c"'],
    ['say "hi"', '"say \\"hi\\""'],
    ['x\\"y', '"x\\\\\\"y"'],
  ];
  for (const [arg, quoted] of cases) assert.equal(quoteWindowsArgument(arg), quoted, arg);
});

test('a Windows child never gets a value of this process for a name its environment lacks', () => {
  const own = { Path: 'C:\\mine', USERNAME: 'me', HOMEDRIVE: 'C:', SystemRoot: 'C:\\Windows' };
  const full = { PATH: 'C:\\x', username: 'u', HOMEDRIVE: 'D:', SYSTEMROOT: 'C:\\Windows' };
  // LOGONSERVER, TEMP and the others are missing on both sides: nothing would be copied.
  assertNothingFilledIn(new EnvMap(full, { caseInsensitive: true }), { platform: 'win32', own });
  assert.throws(
    () => assertNothingFilledIn({ PATH: 'C:\\x', SYSTEMROOT: 'C:\\Windows' }, { platform: 'win32', own }),
    /has no HOMEDRIVE, USERNAME: Windows would copy them from this process's environment/,
  );
  // A name with an undefined value is not passed at all.
  assert.throws(() => assertNothingFilledIn({ ...full, PATH: undefined }, { platform: 'win32', own }), /has no PATH: .* copy it /);
  assertNothingFilledIn({}, { platform: 'darwin', own });
});

test('a child gets exactly the environment it is given', { skip: windows }, () => {
  const env = new EnvMap({ ONLY: 'this', PATH: '/usr/bin:/bin' });
  const r = runCaptured(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { env, cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const seen = JSON.parse(r.stdout);
  // macOS's CoreFoundation sets this one in every process it starts in.
  delete seen.__CF_USER_TEXT_ENCODING;
  assert.deepEqual(seen, { ONLY: 'this', PATH: '/usr/bin:/bin' });
});

test('PATH of the user\'s environment is appended, entries already there keep precedence', () => {
  if (windows) assert.equal(appendPath('C:\\a;C:\\b\\', 'c:\\B;C:\\c', 'win32'), 'C:\\a;C:\\b\\;C:\\c');
  else assert.equal(appendPath('/a:/b/', '/b:/c::/a', 'darwin'), '/a:/b/:/c');
});

test('executable formats by their first bytes', () => {
  const kinds = [
    ['pe', Buffer.from('MZ\x90\x00')],
    ['elf', Buffer.from([0x7f, 0x45, 0x4c, 0x46])],
    ['macho', Buffer.from([0xcf, 0xfa, 0xed, 0xfe])],
    ['macho', Buffer.from([0xca, 0xfe, 0xba, 0xbe])],
    [null, Buffer.from('#!/bin/sh\n')],
    [null, Buffer.from('a')],
  ];
  for (const [i, [kind, bytes]] of kinds.entries()) {
    const path = join(dir, `kind-${i}`);
    writeFileSync(path, bytes);
    assert.equal(binaryKind(path), kind, String(kind));
  }
  assert.equal(binaryKind(join(dir, 'no-such-file')), null);
});

/** A file as large as a real claude, of this OS's executable format (sparse, so it is quick). */
function bigNative(path) {
  const magic = { win32: 'MZ\x90\x00', darwin: '\xcf\xfa\xed\xfe' }[process.platform] ?? '\x7fELF';
  file(path, Buffer.from(magic, 'latin1'), 0o755);
  truncateSync(path, 21 * 1024 * 1024);
  return path;
}

test('launchers and shims are told from the real claude', { skip: windows }, () => {
  const real = bigNative(join(dir, 'share', 'claude', 'versions', '9.9.9'));
  const bin = join(dir, 'home', '.local', 'bin');
  mkdirSync(bin, { recursive: true });
  symlinkSync(real, join(bin, 'claude'));
  assert.equal(isClaudeLauncher(join(bin, 'claude')), false, 'the native installer\'s link to its version');
  const npm = file(join(dir, 'npm', 'claude'), '#!/usr/bin/env node\n'.padEnd(4096, '/'), 0o755);
  assert.equal(isClaudeLauncher(npm), true, 'a JavaScript entry');
  const small = file(join(dir, 'small', 'claude'), Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), 0o755);
  assert.equal(isClaudeLauncher(small), true, 'too small for the real CLI');
  assert.equal(isClaudeLauncher(join(dir, 'dangling')), true);

  // An npm prefix: its bin/claude is the JavaScript entry, the package holds the native binary.
  const prefix = join(dir, 'prefix');
  const packaged = bigNative(join(prefix, 'lib', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude'));
  file(join(prefix, 'bin', 'claude'), '#!/usr/bin/env node\n', 0o755);
  const env = new EnvMap({ PATH: [join(dir, 'npm'), join(prefix, 'bin'), bin].join(':'), HOME: join(dir, 'home') });
  const mine = claudeInstallCandidates(env).filter((p) => p.startsWith(dir));
  assert.deepEqual(mine, [npm, join(prefix, 'bin', 'claude'), packaged, join(bin, 'claude')]);
  assert.equal(isClaudeLauncher(packaged), false);
  chmodSync(packaged, 0o644);
  assert.equal(isClaudeLauncher(packaged), true, 'not executable by its owner');
  // An explicit launcher is refused before anything runs.
  assert.throws(() => selectClaudeExecutable({ env, preferred: npm, cwd: dir }), /is a launcher shim/);
  assert.throws(() => selectClaudeExecutable({ env: new EnvMap({ PATH: join(dir, 'nothing'), HOME: join(dir, 'nothing') }), cwd: dir }), /No claude/);
});

test('the fake-claude override takes only the workspace-built fake-claude', (t) => {
  const target = join(dir, 'cargo-target');
  const saved = process.env.CARGO_TARGET_DIR;
  process.env.CARGO_TARGET_DIR = target;
  t.after(() => {
    if (saved === undefined) delete process.env.CARGO_TARGET_DIR;
    else process.env.CARGO_TARGET_DIR = saved;
  });
  const fake = file(join(target, 'debug', exe('fake-claude')), 'fake', 0o755);
  assert.equal(resolveDevFakeClaudeExe(fake, dir), fake);
  assert.equal(resolveDevFakeClaudeExe(join('cargo-target', 'debug', exe('fake-claude')), dir), fake);

  const refused = [
    ['', /the value is empty/],
    [join(target, 'debug', exe('claude')), /the file name is not/],
    [file(join(dir, 'elsewhere', exe('fake-claude'))), /is not directly in a target/],
    [file(join(target, 'debug', 'deps', exe('fake-claude'))), /is not directly in a target/],
    [join(target, 'release', exe('fake-claude')), /does not exist/],
  ];
  for (const [value, why] of refused) assert.throws(() => resolveDevFakeClaudeExe(value, dir), why, value);

  // cargo's own links (deps/, build/<package>/<hash>/out/) are fine; one elsewhere is not.
  const out = join(target, 'debug', 'build', 'fake-claude', 'abc', 'out');
  mkdirSync(out, { recursive: true });
  linkSync(fake, join(out, exe('fake_claude')));
  assert.equal(resolveDevFakeClaudeExe(fake, dir), fake);
  linkSync(fake, join(dir, 'stolen-link'));
  assert.throws(() => resolveDevFakeClaudeExe(fake, dir), /it has 3 hard links and only 2 of them are in/);
  rmSync(join(dir, 'stolen-link'));

  if (!windows) {
    const big = join(target, 'release', exe('fake-claude'));
    bigNative(big);
    assert.throws(() => resolveDevFakeClaudeExe(big, dir), /as large as a real/);
    rmSync(big);
    symlinkSync(fake, big);
    assert.throws(() => resolveDevFakeClaudeExe(big, dir), /symbolic link/);
  }

  // The stand-ins beside git: the build folder itself, with fake-gcm in it.
  file(join(target, 'debug', exe('fake-gcm')), 'gcm', 0o755);
  assert.equal(resolveDevGitToolsFolder(join(target, 'debug'), dir), join(target, 'debug'));
  for (const [value, why] of [
    ['', /the value is empty/],
    [target, /is not a target/],
    [join(target, 'debug', 'deps'), /is not a target/],
    [join(target, 'release'), /does not exist/],
  ]) {
    assert.throws(() => resolveDevGitToolsFolder(value, dir), why, value);
  }
  assert.equal(claudeFileName(), exe('claude'));
});
