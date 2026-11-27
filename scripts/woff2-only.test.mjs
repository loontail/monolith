// KaTeX's fonts go into the build as woff2 alone (scripts/lib/woff2-only.mjs): its own style sheet
// keeps one source per font, and the app's Vite config runs the plugin before Vite reads the
// sheet. Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { woff2Only, woff2OnlyCss } from './lib/woff2-only.mjs';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const require = createRequire(join(desktop, 'package.json'));
const sheet = readFileSync(require.resolve('katex/dist/katex.min.css'), 'utf8');
const faces = (css) => [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]) => rule);
const sources = (rule) => [...rule.matchAll(/url\(\s*["']?([^)"']+)["']?\s*\)/g)].map(([, url]) => url);

test("KaTeX's fonts keep their woff2 source and nothing else", () => {
  const before = faces(sheet);
  assert.ok(before.length >= 20, 'KaTeX has its fonts');
  // The sheet as KaTeX ships it: three formats of each.
  assert.ok(before.every((rule) => sources(rule).length === 3));
  const after = faces(woff2OnlyCss(sheet));
  assert.equal(after.length, before.length);
  for (const [i, rule] of after.entries()) {
    const [only, ...more] = sources(rule);
    assert.deepEqual(more, [], rule);
    assert.ok(only?.endsWith('.woff2') && sources(before[i] ?? '')[0] === only, rule);
    assert.match(rule, /format\(\s*["']woff2["']\s*\)/);
  }
  // The rest of the sheet does not change.
  assert.equal(woff2OnlyCss(sheet).replace(/@font-face\s*\{[^}]*\}/g, ''), sheet.replace(/@font-face\s*\{[^}]*\}/g, ''));
});

test('a font without a woff2 source keeps all of its own', () => {
  const css = '@font-face{font-family:X;src:url(x.woff) format("woff"),url(x.ttf) format("truetype")}';
  assert.equal(woff2OnlyCss(css), css);
});

test("the plugin reads KaTeX's sheet only, and the app's Vite config runs it first", async () => {
  const plugin = woff2Only();
  assert.equal(plugin.enforce, 'pre');
  const id = require.resolve('katex/dist/katex.min.css');
  assert.equal(sources(faces(plugin.transform(sheet, id).code)[0]).length, 1);
  assert.equal(plugin.transform(sheet, join(desktop, 'src', 'app.css')), null);
  const { loadConfigFromFile } = await import(pathToFileURL(require.resolve('vite')).href);
  const cwd = process.cwd();
  process.chdir(desktop);
  try {
    const { config } = await loadConfigFromFile(
      { command: 'build', mode: 'production' },
      join(desktop, 'vite.config.js'),
    );
    const names = config.plugins.flat().map((p) => p?.name);
    assert.ok(names.includes('monolith-woff2-only'), names.join(', '));
  } finally {
    process.chdir(cwd);
  }
});
