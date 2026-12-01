// The Windows calls of the dev scripts (scripts/lib/windows.mjs). The parsers and the scripts'
// text are tested on any OS; the calls themselves (CreateEnvironmentBlock, the known folder, the
// protected DACL) only on Windows.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import {
  assertDefaultBlock,
  ensureProtectedDacl,
  parseEnvironmentBlock,
  parseKnownFolder,
  parsePowerShellOutput,
  parseRegQuery,
  powerShellErrorText,
  powerShellScript,
  powerShellString,
  protectedDaclScript,
  readKnownLocalAppData,
  system32,
  windowsDefaultEnvironment,
} from './lib/windows.mjs';

const windows = process.platform === 'win32';
const dir = mkdtempSync(join(tmpdir(), 'monolith-windows-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('an environment block: NAME=VALUE entries split at the first = after the name', () => {
  const env = parseEnvironmentBlock('=C:=C:\\work\0Path=C:\\Windows;C:\\bin\0USERNAME=Сергей\0A=b=c\0broken\0\0');
  assert.equal(env.caseInsensitive, true);
  assert.deepEqual(env.entries(), [
    ['=C:', 'C:\\work'],
    ['Path', 'C:\\Windows;C:\\bin'],
    ['USERNAME', 'Сергей'],
    ['A', 'b=c'],
  ]);
  assert.equal(env.get('PATH'), 'C:\\Windows;C:\\bin');
});

test('a block without the names every default block has is refused', () => {
  const full = 'SystemRoot=C:\\Windows\0Path=C:\\Windows\0USERPROFILE=C:\\Users\\u\0USERNAME=u\0';
  assert.equal(assertDefaultBlock(parseEnvironmentBlock(full)).get('USERNAME'), 'u');
  assert.throws(() => assertDefaultBlock(parseEnvironmentBlock('SystemRoot=C:\\Windows\0')), /has no Path, USERPROFILE, USERNAME; refusing/);
  assert.throws(() => assertDefaultBlock(parseEnvironmentBlock('')), /has no SystemRoot/);
});

test('a helper prints its result as one marked base64 line, whatever the code page', () => {
  const encode = (text) => Buffer.from(text, 'utf8').toString('base64');
  const noise = 'Preparing modules for first use.\r\n';
  assert.deepEqual(parsePowerShellOutput(`${noise}MONOLITH-RESULT ${encode('C:\\Users\\Сергей\0x')}\r\n`), {
    ok: true,
    text: 'C:\\Users\\Сергей\0x',
  });
  assert.deepEqual(parsePowerShellOutput('MONOLITH-RESULT \n'), { ok: true, text: '' });
  assert.deepEqual(parsePowerShellOutput(`MONOLITH-FAILURE ${encode('Отказано в доступе')}\n`), { ok: false, text: 'Отказано в доступе' });
  assert.equal(parsePowerShellOutput('nothing marked\n'), null);
  assert.equal(parsePowerShellOutput(''), null);
});

test('the script runs its body in a try and prints a result or a failure', () => {
  const body = "$text = @'\nline\n'@\n$result = $text";
  const script = powerShellScript(body);
  // The body's lines stay at the start of their lines (a here-string ends only there).
  assert.match(script, /\n\$text = @'\nline\n'@\n\$result = \$text\n/);
  assert.match(script, /^\$ErrorActionPreference = 'Stop'$/m);
  assert.match(script, /^Write-MonolithLine 'MONOLITH-RESULT' \(\[string\]\$result\)$/m);
  assert.match(script, /\} catch \{\nWrite-MonolithLine 'MONOLITH-FAILURE' \(\$_\.Exception\.Message\)\nexit 1\n\}$/);
});

test("PowerShell's CLIXML errors are read as text", () => {
  const clixml =
    '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="Error">Add-Type : c:\\x &lt;1&gt; failed_x000D__x000A_</S><S S="Error">At line:1_x000D__x000A_</S></Objs>';
  assert.equal(powerShellErrorText(clixml), 'Add-Type : c:\\x <1> failed\r\nAt line:1');
  assert.equal(powerShellErrorText(' plain error \r\n'), 'plain error');
});

test('a string reaches a script only as base64', () => {
  const path = "C:\\Users\\O'Brien ‘x’ $env:USERNAME `n\\Monolith-dev\\profiles";
  const expression = powerShellString(path);
  assert.match(expression, /^\[Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('[A-Za-z0-9+/=]*'\)\)$/);
  assert.equal(Buffer.from(/'([^']*)'/.exec(expression)[1], 'base64').toString('utf8'), path);
  const script = protectedDaclScript(path);
  assert.ok(!script.includes(path));
  assert.match(script, /GetAccessRules\(\$true, \$true, \[System\.Security\.Principal\.SecurityIdentifier\]\)/);
  assert.match(script, /SetAccessRuleProtection\(\$true, \$false\)/);
});

test('the LocalApplicationData folder must be a full Windows path', () => {
  assert.equal(parseKnownFolder('C:\\Users\\u\\AppData\\Local'), 'C:\\Users\\u\\AppData\\Local');
  assert.equal(parseKnownFolder('\\\\server\\home\\u\\AppData\\Local'), '\\\\server\\home\\u\\AppData\\Local');
  for (const bad of ['', '%LOCALAPPDATA%', 'AppData\\Local', '\\AppData', '/Users/u']) {
    assert.throws(() => parseKnownFolder(bad), /could not be resolved/, bad);
  }
});

test('reg query: the values of the key, not of its subkeys', () => {
  const text = [
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion',
    '    ProgramFilesDir    REG_SZ    C:\\Program Files',
    '    ProgramFilesDir (x86)    REG_SZ    C:\\Program Files (x86)',
    '    ProgramW6432Dir    REG_EXPAND_SZ    %SystemDrive%\\Program Files',
    '    Empty    REG_SZ    ',
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
    '    Inner    REG_SZ    no',
  ].join('\r\n');
  const values = parseRegQuery(text);
  assert.deepEqual([...values.keys()], ['ProgramFilesDir', 'ProgramFilesDir (x86)', 'ProgramW6432Dir', 'Empty']);
  assert.deepEqual(values.get('ProgramFilesDir (x86)'), { type: 'sz', value: 'C:\\Program Files (x86)' });
  assert.equal(values.get('ProgramW6432Dir').type, 'expand');
  assert.equal(values.get('Empty').value, '');
});

const lower = (text) => String(text ?? '').toLowerCase();
// What this process claims as %LOCALAPPDATA% in the tests below: a folder of the test's own, as
// Windows PowerShell may write its caches there.
const notTheFolder = join(dir, 'not-the-folder');

test("the default environment is the user's block, not this process's environment", { skip: !windows }, () => {
  const saved = { USERNAME: process.env.USERNAME, LOCALAPPDATA: process.env.LOCALAPPDATA };
  process.env.MONOLITH_TEST_OWN_ONLY = 'this process';
  process.env.USERNAME = 'SYSTEM';
  process.env.LOCALAPPDATA = notTheFolder;
  try {
    const env = windowsDefaultEnvironment();
    assert.equal(env.caseInsensitive, true);
    assert.equal(env.has('MONOLITH_TEST_OWN_ONLY'), false);
    const user = userInfo();
    // The user's own identity, never the system's (Session Manager's USERNAME=SYSTEM).
    assert.equal(lower(env.get('USERNAME')), lower(user.username));
    assert.equal(lower(env.get('USERPROFILE')), lower(user.homedir));
    assert.notEqual(lower(env.get('LOCALAPPDATA')), lower(notTheFolder));
    for (const name of ['SystemRoot', 'windir', 'SystemDrive', 'TEMP', 'USERDOMAIN', 'ComSpec', 'PATHEXT']) assert.ok(env.get(name), name);
    // The user's variables are expanded with the user's own values.
    const defined = ['USERPROFILE', 'USERNAME', 'SystemRoot', 'LOCALAPPDATA', 'APPDATA'].filter((name) => env.has(name));
    for (const entry of env.get('Path').split(';')) {
      for (const name of defined) assert.ok(!lower(entry).includes(`%${lower(name)}%`), entry);
    }
    // A copy each call.
    env.set('PATH', 'changed');
    assert.notEqual(windowsDefaultEnvironment().get('PATH'), 'changed');
  } finally {
    delete process.env.MONOLITH_TEST_OWN_ONLY;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('the LocalApplicationData folder is the known folder, not this process\'s %LOCALAPPDATA%', { skip: !windows }, () => {
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = notTheFolder;
  try {
    const folder = readKnownLocalAppData();
    assert.notEqual(lower(folder), lower(notTheFolder));
    assert.ok(existsSync(folder), folder);
  } finally {
    if (saved === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = saved;
  }
});

let saves = 0;

/** The ACEs of `path`'s DACL as icacls saves them (UTF-16, so no code page is involved). */
function icaclsDacl(path) {
  saves += 1;
  const file = join(dir, `acl-${saves}.txt`);
  const r = spawnSync(system32('icacls.exe'), [path, '/save', file, '/Q'], { stdio: 'ignore', windowsHide: true });
  assert.equal(r.status, 0);
  const m = /^D:([A-Z]*)((?:\([^)]*\))*)/m.exec(new TextDecoder('utf-16le').decode(readFileSync(file)));
  assert.ok(m, 'icacls saved no DACL');
  return { protected: m[1].includes('P'), aces: m[2].match(/\([^)]*\)/g) ?? [] };
}

test('a protected folder: the user and SYSTEM only, nothing inherited, put right when changed', { skip: !windows }, () => {
  const path = join(dir, 'profiles');
  mkdirSync(path);
  assert.equal(ensureProtectedDacl(path), 'set');
  assert.equal(ensureProtectedDacl(path), 'kept');
  const first = icaclsDacl(path);
  assert.equal(first.protected, true);
  assert.equal(first.aces.length, 2, first.aces.join(''));
  for (const ace of first.aces) assert.match(ace, /^\(A;OICI;(FA|0x1f01ff);;;[^)]+\)$/, ace);
  assert.ok(first.aces.some((ace) => ace.endsWith(';SY)')), first.aces.join(''));

  // Everyone let in: the next run takes it out again.
  const grant = spawnSync(system32('icacls.exe'), [path, '/grant', '*S-1-1-0:(OI)(CI)R', '/Q'], { stdio: 'ignore', windowsHide: true });
  assert.equal(grant.status, 0);
  assert.equal(icaclsDacl(path).aces.length, 3);
  assert.equal(ensureProtectedDacl(path), 'set');
  assert.deepEqual(icaclsDacl(path).aces.sort(), first.aces.sort());
});
