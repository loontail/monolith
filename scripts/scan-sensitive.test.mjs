// scripts/scan-sensitive.mjs: personal data in tracked or staged files.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { decodeBytes, identityPatterns, identityValues, scanFile, strictHits } from './scan-sensitive.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('bytes are told apart: UTF-8, UTF-16 with and without a BOM, binary', () => {
  assert.deepEqual(decodeBytes(Buffer.from('\ufeffhi', 'utf8')), { kind: 'utf8', text: 'hi' });
  assert.equal(decodeBytes(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hi', 'utf16le')])).kind, 'utf16');
  assert.deepEqual(decodeBytes(Buffer.from('hello there', 'utf16le')), { kind: 'utf16', text: 'hello there' });
  assert.equal(decodeBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 0, 0])).kind, 'binary');
});

test('e-mail addresses and user paths, with their exceptions', () => {
  assert.deepEqual(strictHits('write to a.b@corp.io'), ['e-mail address: a.b@corp.io']);
  for (const fine of ['me@example.com', 'git@github.com:org/repo', 'ssh://git@host.org/x', 'icon@2x.png', 'C:\\Users\\Public\\x', '/Users/<user>/x', 'https://site.org/Users/bob']) {
    assert.deepEqual(strictHits(fine), [], fine);
  }
  assert.deepEqual(strictHits('C:\\\\Users\\\\bob\\\\x'), ['user path without the <user> placeholder: C:\\\\Users\\\\bob']);
  assert.deepEqual(strictHits('d:/users/alice/x'), ['user path without the <user> placeholder: d:/users/alice']);
  assert.deepEqual(strictHits('at /Users/alice/repo'), ['user path without the <user> placeholder: /Users/alice']);
  assert.deepEqual(strictHits('file:///Users/alice/x'), ['user path without the <user> placeholder: /Users/alice']);
  assert.deepEqual(strictHits('C--Users-bob-x'), ['sanitized user path without the placeholder: C--Users-bob']);
});

test("this machine's names: long enough, not generic, whole words only", () => {
  const values = identityValues({
    env: { USERNAME: 'Quillmore', COMPUTERNAME: 'PC', USERPROFILE: 'C:\\Users\\quillmore' },
    user: { username: 'quillmore', homedir: '/home/quillmore' },
    host: 'Desk-7.local',
  });
  assert.deepEqual(values, ['Quillmore', 'Desk-7.local', 'Desk-7']);
  const [re] = identityPatterns(['Quillmore']);
  assert.equal(re.test('by quillmore.'), true);
  assert.equal(re.test('quillmoreko'), false);
});

test("a GitHub runner's users are no one's names", () => {
  for (const name of ['runner', 'runneradmin']) {
    const values = identityValues({
      env: { USERNAME: name },
      user: { username: name, homedir: `/Users/${name}` },
      host: 'fv-az123-456',
    });
    assert.deepEqual(values, ['fv-az123-456']);
  }
});

test("a Mac's bare model name is no one's, its owner's name in it is", () => {
  const values = (host) => identityValues({ env: {}, user: { username: 'quillmore', homedir: '/Users/quillmore' }, host });
  assert.deepEqual(values('Mac'), ['quillmore']);
  assert.deepEqual(values('MacBook-Pro.local'), ['quillmore']);
  assert.deepEqual(values('Quills-MacBook-Pro.local'), ['quillmore', 'Quills-MacBook-Pro.local', 'Quills-MacBook-Pro']);
});

test('rules by place: docs and fixtures strictly, every file for the machine\'s names', () => {
  const ids = identityPatterns(['Desk-7']);
  assert.deepEqual(scanFile('docs/a.md', Buffer.from('ok\nmail x@corp.io\n'), ids), ['docs/a.md:2: e-mail address: x@corp.io']);
  assert.deepEqual(scanFile('src/a.rs', Buffer.from('mail x@corp.io\n'), ids), []);
  assert.deepEqual(scanFile('src/a.rs', Buffer.from('on desk-7 today\n'), ids), ["src/a.rs:1: contains this machine's user or computer name"]);
  assert.deepEqual(scanFile('fixtures/a.json', Buffer.from('{}', 'utf16le'), ids), ['fixtures/a.json: UTF-16 text; save it as UTF-8 (git and gitleaks treat UTF-16 as binary)']);
  assert.deepEqual(scanFile('fixtures/a.pdf', Buffer.from([0x25, 0, 0, 0, 0]), ids), [
    'fixtures/a.pdf: binary content in docs/ or fixtures/ cannot be scanned; store text as UTF-8',
  ]);
  assert.deepEqual(scanFile('docs/a.png', Buffer.from('\x89PNG\0\0\0tEXtAuthor\0x@corp.io', 'latin1'), ids), [
    'docs/a.png: (binary metadata) e-mail address: x@corp.io',
  ]);
});

test('the pre-commit hook checks the staged blobs with the Node script', () => {
  const hook = readFileSync(join(root, '.githooks', 'pre-commit'), 'utf8');
  assert.match(hook, /^#!\/bin\/sh\n/);
  assert.match(hook, /node "\$repo_root\/scripts\/scan-sensitive\.mjs" --staged/);
  assert.doesNotMatch(hook, /powershell|pwsh|\.ps1/i);
});
