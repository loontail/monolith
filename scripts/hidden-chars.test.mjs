// No source holds a raw character that hides or turns the reading direction around (Trojan
// Source): such a character in a pattern or a string is written as an escape. Tests may hold
// them as data; fixtures and spikes are not sources. Run: node --test scripts/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Arabic letter mark, zero-width space to right-to-left mark, the embeddings and overrides, the isolates. */
const RANGES = [
  [0x061c, 0x061c],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];
const hidden = (cp) => RANGES.some(([a, b]) => cp >= a && cp <= b);

const SOURCE = /\.(rs|ts|svelte|js|mjs|cjs)$/u;
const LEFT_OUT = /(^|\/)(fixtures|spikes|node_modules)\/|test/u;

/** Every line of `text` with such a character, as `line:column U+XXXX`. */
function found(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    let column = 0;
    for (const ch of line) {
      column++;
      const cp = ch.codePointAt(0) ?? 0;
      if (hidden(cp)) out.push(`${i + 1}:${column} U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
    }
  });
  return out;
}

test('a raw hidden or direction character is found where it stands', () => {
  const rlo = String.fromCodePoint(0x202e);
  assert.deepEqual(found(`const a = 1;\nconst b = '${rlo}';`), ['2:12 U+202E']);
  assert.deepEqual(found('const c = /[\\u202e]/u;'), []);
});

test('no source holds one', () => {
  const files = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((f) => SOURCE.test(f) && !LEFT_OUT.test(f));
  assert.ok(files.length > 500, 'the sources are listed');
  const bad = files.flatMap((f) => found(readFileSync(join(root, f), 'utf8')).map((at) => `${f}:${at}`));
  assert.deepEqual(bad, []);
});
