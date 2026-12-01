// The Windows parsers of the dev scripts (scripts/lib/windows.mjs): reg export and reg query
// output, the default environment CreateEnvironmentBlock would build from them, and the
// protected DACL. Pure; they run on any OS.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  composeDefaultEnvironment,
  decodeToolFile,
  expandVariables,
  isProtectedDacl,
  parseRegExport,
  parseRegQuery,
  parseSddlDacl,
} from './lib/windows.mjs';
import { EnvMap } from './lib/dev-env.mjs';

/** A REG_EXPAND_SZ as reg export writes it: UTF-16LE bytes in hex, wrapped with `\` lines. */
function hex2(text) {
  const bytes = [...Buffer.from(`${text}\0`, 'utf16le')].map((b) => b.toString(16).padStart(2, '0'));
  const lines = [];
  for (let i = 0; i < bytes.length; i += 25) lines.push(bytes.slice(i, i + 25).join(','));
  return `hex(2):${lines.join(',\\\r\n  ')}`;
}

const EXPORT = [
  'Windows Registry Editor Version 5.00',
  '',
  '[HKEY_CURRENT_USER\\Environment]',
  '"OneDrive"="C:\\\\Users\\\\Сергей\\\\OneDrive"',
  `"Path"=${hex2('%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools')}`,
  `"TEMP"=${hex2('%USERPROFILE%\\AppData\\Local\\Temp')}`,
  '"Quote"="say \\"hi\\""',
  '"Flag"=dword:00000001',
  '@="default"',
  '',
  '[HKEY_CURRENT_USER\\Environment\\Sub]',
  '"Inner"="no"',
  '',
].join('\r\n');

test('reg export: string and expandable values of the first key only, losslessly', () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(EXPORT, 'utf16le')]);
  const values = parseRegExport(decodeToolFile(bytes));
  assert.deepEqual([...values.keys()], ['OneDrive', 'Path', 'TEMP', 'Quote', 'Flag']);
  assert.deepEqual(values.get('OneDrive'), { type: 'sz', value: 'C:\\Users\\Сергей\\OneDrive' });
  assert.deepEqual(values.get('Path'), { type: 'expand', value: '%USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Tools' });
  assert.equal(values.get('Quote').value, 'say "hi"');
  assert.equal(values.get('Flag').type, 'other');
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

test('expansion leaves unknown names as they are', () => {
  const env = new EnvMap({ SystemRoot: 'C:\\Windows' }, { caseInsensitive: true });
  assert.equal(expandVariables('%systemroot%\\System32;%NOPE%;50%', env), 'C:\\Windows\\System32;%NOPE%;50%');
});

const map = (entries) => new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? { type: 'sz', value: v } : v]));
const expand = (value) => ({ type: 'expand', value });

test('the default environment is built as CreateEnvironmentBlock builds it', () => {
  const env = composeDefaultEnvironment({
    systemRoot: 'C:\\WINDOWS',
    computerName: 'DESK',
    profileList: map({ ProgramData: expand('%SystemDrive%\\ProgramData'), Public: expand('%SystemDrive%\\Users\\Public') }),
    currentVersion: map({ ProgramFilesDir: 'C:\\Program Files', 'ProgramFilesDir (x86)': 'C:\\Program Files (x86)' }),
    system: map({
      windir: expand('%SystemRoot%'),
      Path: expand('%SystemRoot%\\system32;%SystemRoot%'),
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
      TEMP: expand('%SystemRoot%\\TEMP'),
      OS: 'Windows_NT',
    }),
    user: map({ Path: expand('%USERPROFILE%\\bin'), TEMP: expand('%USERPROFILE%\\AppData\\Local\\Temp') }),
    volatile: map({ USERPROFILE: 'C:\\Users\\u', USERNAME: 'u', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', HOMEPATH: '\\Users\\u' }),
  });
  assert.equal(env.caseInsensitive, true);
  assert.deepEqual(Object.fromEntries(env.entries()), {
    SystemRoot: 'C:\\WINDOWS',
    SystemDrive: 'C:',
    ALLUSERSPROFILE: 'C:\\ProgramData',
    ProgramData: 'C:\\ProgramData',
    PUBLIC: 'C:\\Users\\Public',
    COMPUTERNAME: 'DESK',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    USERPROFILE: 'C:\\Users\\u',
    USERNAME: 'u',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    OS: 'Windows_NT',
    windir: 'C:\\WINDOWS',
    Path: 'C:\\WINDOWS\\system32;C:\\WINDOWS;C:\\Users\\u\\bin',
    TEMP: 'C:\\Users\\u\\AppData\\Local\\Temp',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    HOMEPATH: '\\Users\\u',
  });
});

test('the protected DACL: the user and SYSTEM, full control, inherited by all, nothing else', () => {
  const user = 'S-1-5-21-1-2-3-1001';
  const text = Buffer.from(`profiles\r\nD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;${user})\r\n`, 'utf16le');
  const dacl = parseSddlDacl(decodeToolFile(text));
  assert.equal(dacl.flags, 'PAI');
  assert.equal(isProtectedDacl(dacl, user), true);
  const variants = [
    `D:AI(A;OICI;FA;;;SY)(A;OICI;FA;;;${user})`,
    `D:PAI(A;OICI;FA;;;SY)`,
    `D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;${user})(A;OICI;FA;;;BA)`,
    `D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;S-1-5-21-9)`,
    `D:PAI(A;OICI;FA;;;SY)(A;CI;FA;;;${user})`,
    `D:PAI(A;OICI;FA;;;SY)(A;OICI;FR;;;${user})`,
    `D:PAI(A;OICI;FA;;;SY)(D;OICI;FA;;;${user})`,
    `D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;SY)`,
  ];
  for (const sddl of variants) assert.equal(isProtectedDacl(parseSddlDacl(sddl), user), false, sddl);
});

test('tool files are read as UTF-16 or UTF-8', () => {
  assert.equal(decodeToolFile(Buffer.from('abc\r\n', 'utf16le')), 'abc\r\n');
  assert.equal(decodeToolFile(Buffer.from('\ufeffabc', 'utf8')), 'abc');
  assert.equal(decodeToolFile(Buffer.from('plain', 'utf8')), 'plain');
});
