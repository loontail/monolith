// Unit tests for scripts/check-npm-licenses.mjs. Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  checkReport,
  createAllowSet,
  directProductionDependencies,
  evaluateLicense,
  parseSpdx,
  readDenyAllowList,
} from './check-npm-licenses.mjs';

// The license policy's allow list.
const BRIEF_ALLOW = [
  'MIT',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'Zlib',
  'MPL-2.0',
  'Unicode-3.0',
  'CC0-1.0',
  'BSL-1.0',
  '0BSD',
];
const allow = createAllowSet(BRIEF_ALLOW);
const allowed = (expression) => evaluateLicense(expression, allow).allowed;

test('deny.toml allows exactly the brief 12.4 list', () => {
  const toml = readFileSync(new URL('../deny.toml', import.meta.url), 'utf8');
  assert.deepEqual([...readDenyAllowList(toml)].sort(), [...BRIEF_ALLOW].sort());
});

test('readDenyAllowList reads only [licenses].allow and ignores comments', () => {
  const toml = [
    '[bans]',
    'allow = ["not-a-license"]',
    '[licenses]',
    '# allow = ["GPL-3.0"]',
    'allow = [',
    '    "MIT", # "GPL-3.0" in a comment',
    "    'ISC',",
    ']',
    '[licenses.private]',
    'ignore = false',
  ].join('\n');
  assert.deepEqual(readDenyAllowList(toml), ['MIT', 'ISC']);
  assert.throws(() => readDenyAllowList('[bans]\nallow = []\n'), /no \[licenses\]/);
  assert.throws(() => readDenyAllowList('[licenses]\nallow = []\n'), /empty/);
});

test('single ids on the list are allowed, case-insensitively', () => {
  for (const id of BRIEF_ALLOW.filter((entry) => !entry.includes(' '))) {
    assert.ok(allowed(id), id);
    assert.ok(allowed(id.toLowerCase()), id.toLowerCase());
    assert.ok(allowed(id.toUpperCase()), id.toUpperCase());
  }
  assert.ok(allowed('apache-2.0'), 'lowercase apache-2.0 (@pierre/diffs, B2 STK-39)');
  assert.ok(allowed('  MIT  '));
});

test('ids not on the list are rejected', () => {
  for (const id of [
    'GPL-2.0',
    'GPL-3.0-only',
    'GPL-3.0-or-later',
    'AGPL-3.0',
    'LGPL-2.1-or-later',
    'Unlicense',
    'MIT-0',
    'WTFPL',
    'CDLA-Permissive-2.0',
    'BSD',
    'UNLICENSED',
    'Unknown',
    'LicenseRef-Proprietary',
    'DocumentRef-spdx-tool:LicenseRef-MIT',
  ]) {
    assert.equal(allowed(id), false, id);
  }
});

test('OR needs one allowed side', () => {
  assert.ok(allowed('(MPL-2.0 OR Apache-2.0)'), 'DOMPurify (B2 STK-39)');
  assert.ok(allowed('Apache-2.0 OR MIT'));
  assert.ok(allowed('GPL-3.0 OR MIT'));
  assert.ok(allowed('MIT or GPL-3.0'));
  assert.equal(allowed('GPL-3.0 OR AGPL-3.0'), false);
});

test('AND needs both sides allowed', () => {
  assert.ok(allowed('MIT AND ISC'));
  assert.ok(allowed('mit and Zlib and 0bsd'));
  assert.equal(allowed('MIT AND GPL-3.0'), false);
  assert.equal(allowed('GPL-3.0 AND MIT'), false);
});

test('WITH matches the listed license-exception pair only', () => {
  assert.ok(allowed('Apache-2.0 WITH LLVM-exception'));
  assert.ok(allowed('apache-2.0 with llvm-exception'));
  assert.ok(allowed('(Apache-2.0 WITH LLVM-exception) AND MIT'));
  assert.equal(allowed('MIT WITH LLVM-exception'), false);
  assert.equal(allowed('Apache-2.0 WITH Classpath-exception-2.0'), false);
  assert.equal(allowed('GPL-2.0-only WITH Classpath-exception-2.0'), false);
  assert.equal(allowed('GPL-2.0-only WITH LLVM-exception OR GPL-3.0'), false);
  assert.ok(allowed('GPL-2.0-only WITH Classpath-exception-2.0 OR MIT'));
});

test('precedence: WITH, then AND, then OR', () => {
  // MIT OR (GPL AND AGPL)
  assert.ok(allowed('MIT OR GPL-3.0 AND AGPL-3.0'));
  // (GPL AND MIT) OR AGPL
  assert.equal(allowed('GPL-3.0 AND MIT OR AGPL-3.0'), false);
  // (ISC AND MIT) OR GPL
  assert.ok(allowed('ISC AND MIT OR GPL-3.0'));
  assert.deepEqual(parseSpdx('A OR B AND C'), {
    type: 'or',
    left: { type: 'license', id: 'A' },
    right: { type: 'and', left: { type: 'license', id: 'B' }, right: { type: 'license', id: 'C' } },
  });
});

test('parentheses override precedence and may nest', () => {
  assert.ok(allowed('(MIT OR GPL-3.0) AND ISC'));
  assert.equal(allowed('(GPL-3.0 OR AGPL-3.0) AND MIT'), false);
  assert.equal(allowed('MIT AND (GPL-3.0 OR AGPL-3.0)'), false);
  assert.ok(allowed('((MIT))'));
  assert.ok(allowed('(MIT AND (ISC OR GPL-3.0)) OR AGPL-3.0'));
  assert.ok(allowed('(MIT)AND(ISC)'));
});

test('"or later" suffix: X+ is allowed when X is', () => {
  assert.ok(allowed('MPL-2.0+'));
  assert.ok(allowed('Apache-2.0+ WITH LLVM-exception'));
  assert.equal(allowed('GPL-2.0+'), false);
});

test('malformed expressions are rejected with an error', () => {
  for (const text of [
    '',
    '   ',
    'MIT OR',
    'OR MIT',
    'AND',
    '(MIT',
    'MIT)',
    '()',
    'MIT ISC',
    'MIT AND OR ISC',
    'MIT WITH',
    'WITH LLVM-exception',
    '(MIT OR ISC) WITH LLVM-exception',
    'SEE LICENSE IN LICENSE.txt',
    'MIT/X11',
    '+',
  ]) {
    const result = evaluateLicense(text, allow);
    assert.equal(result.allowed, false, JSON.stringify(text));
    assert.ok(result.error, `error for ${JSON.stringify(text)}`);
  }
  assert.equal(evaluateLicense(undefined, allow).allowed, false);
  assert.equal(evaluateLicense(null, allow).allowed, false);
});

test('checkReport passes an allowed report', () => {
  const report = {
    'Apache-2.0 OR MIT': [
      { name: '@tauri-apps/api', versions: ['2.12.5'], license: 'Apache-2.0 OR MIT' },
    ],
    'apache-2.0': [{ name: 'lowercase', versions: ['1.0.0'], license: 'apache-2.0' }],
  };
  assert.deepEqual(checkReport(report, allow, ['@tauri-apps/api']), { checked: 2, problems: [] });
});

test('checkReport reports disallowed, unknown and unparsable licenses', () => {
  const report = {
    'GPL-3.0': [{ name: 'gpl', versions: ['1.0.0', '2.0.0'], license: 'GPL-3.0' }],
    Unknown: [{ name: 'mystery', versions: ['0.1.0'], license: 'Unknown' }],
    'SEE LICENSE IN x': [{ name: 'custom', versions: ['3.0.0'] }],
    MIT: [{ name: 'ok', versions: ['1.0.0'], license: 'MIT' }],
  };
  const { checked, problems } = checkReport(report, allow, []);
  assert.equal(checked, 4);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^gpl@1\.0\.0, 2\.0\.0: license "GPL-3\.0" \(not on the allow list\)$/);
  assert.match(problems[1], /^mystery@0\.1\.0: license "Unknown"/);
  assert.match(problems[2], /^custom@3\.0\.0: license "SEE LICENSE IN x" \(unparsable/);
});

test('checkReport fails when expected dependencies are missing (empty {} report)', () => {
  const { problems } = checkReport({}, allow, ['@tauri-apps/api']);
  assert.deepEqual(problems, ['@tauri-apps/api: production dependency missing from the pnpm license report']);
  assert.deepEqual(checkReport({}, allow, []), { checked: 0, problems: [] });
});

test('checkReport rejects malformed reports', () => {
  assert.equal(checkReport([], allow).problems.length, 1);
  assert.equal(checkReport(null, allow).problems.length, 1);
  assert.equal(checkReport({ MIT: 'nope' }, allow).problems.length, 1);
});

test('directProductionDependencies skips dev and local dependencies', () => {
  const manifest = {
    dependencies: { a: '^1.0.0', local: 'workspace:*', linked: 'link:../x', file: 'file:../y' },
    optionalDependencies: { b: '2.0.0' },
    devDependencies: { c: '3.0.0' },
    peerDependencies: { d: '4.0.0' },
  };
  assert.deepEqual(directProductionDependencies(manifest).sort(), ['a', 'b']);
  assert.deepEqual(directProductionDependencies({}), []);
});
