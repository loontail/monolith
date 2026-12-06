// The app's lint: Prettier's check and ESLint, over the app or over the files named.
//
//   node scripts/lint.mjs [<file> ...]      (`pnpm lint` without files)
//
// Both run with a content-based cache in node_modules/.cache/lint/<key>/. Their own caches hold
// each file's content, the options or config of the file, and their own and Node's versions;
// <key> hashes what they leave out: the lockfile (Prettier's Svelte plugin, TypeScript, Tailwind),
// the TypeScript configs, the rules of eslint-rules/ and the stylesheets monolith/ui-tokens reads
// (eslint-rules/tailwind.js). A new key starts empty and the others are deleted. What a cache
// cannot see is another file's types: a component is linted again when it changes, not when a
// type it uses does. The rules that read types (svelte/no-unused-props,
// svelte/require-store-reactive-access, svelte/no-navigation-without-resolve) judge the
// component's own props, stores and links, so that matters only when another file turns one of
// its values into a store or a link's value into a type the rule does not allow. CI has no cache.
//
// ESLint lints on threads as its `auto` would (a thread per 50 files to lint, none below two, at
// most half the cores), counting the files changed since the last run over the whole app, and on
// MAX_THREADS at most, fewer with less memory. Named files that a tool does not take (another
// kind, ignored) are passed over quietly. Both tools always run; the exit code is 1 when either
// found something.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
/**
 * At most this many ESLint threads, and one per GIB_PER_THREAD of memory: each thread builds a
 * TypeScript program of its own for the components (about 2 GiB at its peak).
 */
const MAX_THREADS = 4;
const GIB_PER_THREAD = 6;
/** What ESLint reads of the app, to count what changed: its kinds of files, outside these folders. */
const LINTED = /\.(?:js|mjs|cjs|ts|svelte|css)$/;
const UNLINTED = new Set(['node_modules', 'build', '.svelte-kit', 'src-tauri', 'dist']);

function filesBelow(dir, keep, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!UNLINTED.has(entry.name)) filesBelow(path, keep, out);
    } else if (keep(entry.name)) out.push(path);
  }
  return out;
}

const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('base64');

/** The hash of what the tools' own caches do not hold (see the header). */
function cacheKey() {
  const inputs = [
    join(app, '..', '..', 'pnpm-lock.yaml'),
    join(app, 'tsconfig.json'),
    join(app, '.svelte-kit', 'tsconfig.json'),
    ...filesBelow(join(app, 'eslint-rules'), () => true),
    ...filesBelow(join(app, 'src'), (name) => name.endsWith('.css')),
  ].sort();
  const hash = createHash('sha256');
  for (const file of inputs) hash.update(`${relative(app, file)}\0${existsSync(file) ? hashOf(file) : ''}\0`);
  return hash.digest('hex').slice(0, 16);
}

/** The program of a package the app depends on, by that package's `bin`. */
function bin(name) {
  const home = join(app, 'node_modules', name);
  const { bin: entry } = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8'));
  return join(home, typeof entry === 'string' ? entry : entry[name]);
}

function run(name, args) {
  const r = spawnSync(process.execPath, [bin(name), ...args], { cwd: app, stdio: 'inherit' });
  if (r.error) console.error(`lint: cannot start ${name}: ${r.error.message}`);
  return r.status;
}

const files = process.argv.slice(2);
const named = files.length > 0;
const caches = join(app, 'node_modules', '.cache', 'lint');
const key = cacheKey();
if (existsSync(caches)) {
  for (const old of readdirSync(caches))
    if (old !== key) rmSync(join(caches, old), { recursive: true, force: true });
}
const cache = join(caches, key);
mkdirSync(cache, { recursive: true });

// The files ESLint will lint: those named, or those changed since its last run over the app.
const seenFile = join(cache, 'eslint-seen.json');
const seen = named || !existsSync(seenFile) ? {} : JSON.parse(readFileSync(seenFile, 'utf8'));
const now = named
  ? {}
  : Object.fromEntries(filesBelow(app, (n) => LINTED.test(n)).map((f) => [relative(app, f), hashOf(f)]));
const toLint = named ? files.length : Object.keys(now).filter((f) => seen[f] !== now[f]).length;
const threads = Math.min(
  MAX_THREADS,
  Math.floor(totalmem() / (GIB_PER_THREAD * 2 ** 30)),
  availableParallelism() >> 1,
  Math.ceil(toLint / 50),
);

const formatted = run('prettier', [
  '--check',
  '--cache',
  '--cache-strategy',
  'content',
  '--cache-location',
  join(cache, 'prettier'),
  ...(named ? ['--ignore-unknown', ...files] : ['.']),
]);
const linted = run('eslint', [
  '--cache',
  '--cache-strategy',
  'content',
  '--cache-location',
  join(cache, 'eslint'),
  '--concurrency',
  threads >= 2 ? String(threads) : 'off',
  ...(named ? ['--no-warn-ignored', ...files] : ['.']),
]);
// 0 and 1 (something found) leave ESLint's cache written; 2 is a failure of ESLint itself.
if (!named && (linted === 0 || linted === 1)) writeFileSync(seenFile, JSON.stringify(now));
process.exitCode = formatted === 0 && linted === 0 ? 0 : 1;
