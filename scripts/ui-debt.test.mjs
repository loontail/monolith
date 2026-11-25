// The list of components that still draw controls of their own (apps/desktop/ui-debt.json;
// docs/design/redesign/design-system.md 5.8) only gets shorter: every file on it still breaks one
// of the rules of eslint-rules/primitives.js, and `max` is its length. A file that breaks none was
// rewritten: take it out and lower `max`. A file that is not on it must break none (the lint step).

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const require = createRequire(join(app, 'package.json'));
const load = async (path) => import(pathToFileURL(path).href);

const { Linter } = require('eslint');
const { default: svelte } = await load(require.resolve('eslint-plugin-svelte'));
const { default: ts } = await load(require.resolve('typescript-eslint'));
const { default: rules } = await load(join(app, 'eslint-rules', 'ui.js'));
const { PRIMITIVES_ONLY } = await load(join(app, 'eslint-rules', 'primitives.js'));

const debt = JSON.parse(readFileSync(join(app, 'ui-debt.json'), 'utf8'));
const linter = new Linter({ configType: 'flat' });
const config = [
  ...svelte.configs.base,
  { files: ['**/*.svelte'], languageOptions: { parserOptions: { parser: ts.parser } } },
  { files: ['**/*.svelte'], plugins: { monolith: rules }, rules: PRIMITIVES_ONLY },
];
/** Whether a component breaks a rule; one the parser cannot read is an error of the test. */
function breaks(path) {
  const messages = linter.verify(readFileSync(join(app, path), 'utf8'), config, { filename: path });
  const fatal = messages.find((m) => m.fatal);
  if (fatal) throw new Error(`${path}: ${fatal.message}`);
  return messages.some((m) => Object.hasOwn(PRIMITIVES_ONLY, m.ruleId ?? ''));
}

test('the list is sorted, without doubles, and as long as `max`', () => {
  assert.deepEqual(debt.files, [...new Set(debt.files)].sort());
  assert.equal(debt.max, debt.files.length);
});

test('every file on it is there and still breaks a rule', () => {
  const gone = debt.files.filter((path) => !existsSync(join(app, path)));
  assert.deepEqual(gone, [], 'deleted: take them out of ui-debt.json');
  const clean = debt.files.filter((path) => !breaks(path));
  assert.deepEqual(clean, [], 'they break no rule any more: take them out of ui-debt.json');
});
