// What Tailwind builds from the app's stylesheet (src/app.css, with the design system's): `known(token)` says whether a class
// has CSS. With the colours cleared to the tokens (`--color-*: initial`), a
// colour class of another name builds nothing and would vanish without a word; `monolith/ui-tokens`
// asks here.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(app, 'package.json'));
const { __unstable__loadDesignSystem: loadDesignSystem } = await import(
  pathToFileURL(require.resolve('tailwindcss').replace(/lib\.js$/, 'lib.mjs')).href
);

/** The packages app.css imports, by the name it imports them by. */
const PACKAGES = {
  tailwindcss: join(dirname(require.resolve('tailwindcss/package.json')), 'index.css'),
  'tw-animate-css': join(app, 'node_modules', 'tw-animate-css', 'dist', 'tw-animate.css'),
  '@monolith/design-system/styles.css': join(
    app,
    'node_modules',
    '@monolith',
    'design-system',
    'src',
    'styles',
    'index.css',
  ),
};

const entry = join(app, 'src', 'app.css');
const system = await loadDesignSystem(readFileSync(entry, 'utf8'), {
  base: dirname(entry),
  async loadStylesheet(id, base) {
    const path = PACKAGES[id] ?? join(base, id);
    return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
  },
});

const seen = new Map();

/** Whether Tailwind builds CSS for this class (with its variants). */
export function known(token) {
  let built = seen.get(token);
  if (built === undefined) {
    built = system.candidatesToCss([token])[0] !== null;
    seen.set(token, built);
  }
  return built;
}
