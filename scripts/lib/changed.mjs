// What `node scripts/check.mjs --changed` runs: the files changed since the merge base with a
// branch (committed since then, staged, unstaged and untracked), and for each step of the gate
// what of it those files reach. `planChanged` decides on plain lists; the readers below
// (changedFiles, workspaceCrates, rustSources, scriptImports) give it what the repository holds.
//
//   fmt                the crates with a changed .rs file
//   clippy,            the crates with a changed file
//   cross-clippy
//   cargo-test         those crates, the crates whose Rust code names a changed file outside them
//                      (include_str!, a path a test reads, fixtures/<folder>), and the desktop
//                      crate when the viewer pages changed (its build embeds them)
//                      (the three: the whole workspace when Cargo.lock, the root Cargo.toml,
//                      .cargo/ or the toolchain's settings changed)
//   lint               the changed files of apps/desktop and of packages/design-system, each with
//                      its own lint; all of one when what its lint reads changed (configs, rules,
//                      the design system's stylesheets)
//   svelte-check       the app when its sources or the design system's changed (svelte-check
//                      --incremental), the design system when its own did, the viewers when theirs did
//   js-test            vitest related to the changed files, per project (the app's tests follow the
//                      design system's files they import); all of a project's tests when its config
//                      or the dependencies changed
//   storybook          the static Storybook build when the design system (its sources, its stories,
//                      its Storybook config) changed, or a file of the app a story imports
//   script-test        the script tests that changed, import a changed script, or name a changed
//                      file in quotes
//   deny, npm-licenses, cli-drift, plugin-validate
//                      only when their inputs changed (manifests, lockfiles, deny.toml,
//                      fixtures/claude, plugins/claude-bridge)
//   gitleaks           the commits since the merge base (the pre-commit hook scans what is staged)
//   scan-sensitive     always: it reads every tracked file in about a second

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/** Files whose change reaches every crate; the first ones every crate's formatting too. */
const RUST_FORMAT = ['rustfmt.toml', '.rustfmt.toml', 'rust-toolchain.toml'];
const RUST_WIDE = [...RUST_FORMAT, 'Cargo.toml', 'Cargo.lock', 'clippy.toml', '.clippy.toml', '.cargo/'];
/** Folders another crate's build embeds: the desktop crate's build.rs takes the built viewer pages. */
const EMBEDS = [['apps/desktop/src-viewers/', 'apps/desktop/src-tauri']];

const APP = 'apps/desktop/';
const VIEWERS = 'apps/desktop/src-viewers/';
const TAURI = 'apps/desktop/src-tauri/';
/** The design system: its sources, stories and Storybook config. */
const KIT = 'packages/design-system/';
const KIT_BUILT = ['packages/design-system/storybook-static/', 'packages/design-system/node_modules/'];
/** What the lint reads besides the files it checks: with one of these changed it checks everything. */
const LINT_INPUTS = [
  'pnpm-lock.yaml',
  '.editorconfig',
  'apps/desktop/package.json',
  'apps/desktop/eslint.config.js',
  'apps/desktop/eslint-rules/',
  'apps/desktop/.prettierrc',
  'apps/desktop/.prettierignore',
  'apps/desktop/svelte.config.js',
  'apps/desktop/tsconfig.json',
  'apps/desktop/scripts/lint.mjs',
  // The design system monolith/ui-tokens asks (eslint-rules/tailwind.js).
  'apps/desktop/src/app.css',
  'packages/design-system/src/styles/',
];
/** What the design system's lint reads besides its files: the app's rules too. */
const KIT_LINT_INPUTS = [
  'pnpm-lock.yaml',
  '.editorconfig',
  'packages/design-system/package.json',
  'packages/design-system/eslint.config.js',
  'packages/design-system/.prettierrc',
  'packages/design-system/.prettierignore',
  'packages/design-system/svelte.config.js',
  'packages/design-system/tsconfig.json',
  'apps/desktop/eslint-rules/',
  'apps/desktop/src/app.css',
  'packages/design-system/src/styles/',
];
/** What all tests of a vitest project read: with one of these changed, all of them run. */
const APP_TEST_INPUTS = ['pnpm-lock.yaml', 'apps/desktop/package.json', 'apps/desktop/vite.config.js', 'apps/desktop/svelte.config.js', 'apps/desktop/tsconfig.json'];
const KIT_TEST_INPUTS = ['pnpm-lock.yaml', 'packages/design-system/package.json', 'packages/design-system/vitest.config.js', 'packages/design-system/svelte.config.js', 'packages/design-system/tsconfig.json'];
const VIEWER_TEST_INPUTS = [
  'pnpm-lock.yaml',
  'apps/desktop/src-viewers/package.json',
  'apps/desktop/src-viewers/vitest.config.ts',
  'apps/desktop/src-viewers/tsconfig.json',
  'apps/desktop/src-viewers/scripts/',
];
/** What svelte-check reads. */
const TYPED = /\.(?:ts|js|mjs|cjs|svelte|json)$/;
const NPM_INPUTS = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'deny.toml', 'scripts/check-npm-licenses.mjs'];

/** True when `file` is one of `entries` (an entry ending in / names a folder). */
const isAmong = (file, entries) => entries.some((e) => (e.endsWith('/') ? file.startsWith(e) : file === e));
const sorted = (items) => [...new Set(items)].sort();
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The crate of a file: the workspace crate whose folder holds it (the deepest), or null.
 * `crates` is [{ name, dir }], `dir` from the root with forward slashes.
 */
export function crateOf(file, crates) {
  let best = null;
  for (const crate of crates) {
    if (file.startsWith(`${crate.dir}/`) && (best === null || crate.dir.length > best.dir.length)) best = crate;
  }
  return best;
}

const PATH_PART = /^[\w.@+()[\]-]+$/;
const add = (map, key, value) => (map.get(key) ?? map.set(key, new Set()).get(key)).add(value);

/**
 * What the crates' Rust code reads outside itself, from its string literals. A literal that leaves
 * its folder ("../../src/lib/identity.ts" in include_str!, "/../src/lib/ipc/bindings.ts" after
 * CARGO_MANIFEST_DIR, a join("../src")) is a path from the crate's folder or from its source
 * file's: both are taken. A folder reached that way joins the crate's other paths
 * (join("../src").join("styles/tokens.css"), "app.html"). `reads` maps each path so found (from the
 * root) to the crates that name it; `fixtures` a folder of fixtures/ to the crates naming
 * `fixtures/<folder>` anywhere, comments too: the tests find their recordings through helpers.
 * Walks of whole folders of other crates (source scans) are left to the full gate.
 * `sources` is [{ crate, dir, file, text }]: the crate's name and folder, a source file, its text.
 */
export function rustIndex(sources) {
  const reads = new Map();
  const fixtures = new Map();
  const outside = new Map();
  const relative = new Map();
  for (const { crate, dir, file, text } of sources) {
    for (const [, literal] of text.matchAll(/"([^"\n]*)"/g)) {
      const path = literal.replace(/^\/(?=\.\.\/)/, '');
      const parts = path.split('/');
      if (parts.length === 0 || parts.some((p) => !PATH_PART.test(p))) continue;
      if (parts[0] === '..') {
        for (const from of [dir, posix.dirname(file)]) {
          const at = posix.normalize(posix.join(from, path));
          if (at === '..' || at.startsWith('../')) continue;
          if (/\.\w+$/.test(parts.at(-1))) add(reads, at, crate);
          // A folder above the crate ("../..") holds every path: no folder to join names to.
          else if (at !== '.' && !`${dir}/`.startsWith(`${at}/`)) add(outside, crate, at);
        }
      } else if (!parts.includes('..') && /\.\w+$/.test(parts.at(-1))) add(relative, crate, path);
    }
    for (const [, folder] of text.matchAll(/\bfixtures\/([\w.-]+)/g)) add(fixtures, folder, crate);
  }
  for (const [crate, folders] of outside) {
    for (const folder of folders) for (const path of relative.get(crate) ?? []) add(reads, posix.join(folder, path), crate);
  }
  return { reads, fixtures };
}

/** The crates whose Rust code reads `file` (outside every crate), by `rustIndex`. */
export function readersOf(file, index) {
  const folder = /^fixtures\/([^/]+)\//.exec(file)?.[1];
  return sorted([...(index.reads.get(file) ?? []), ...((folder && index.fixtures.get(folder)) ?? [])]);
}

/**
 * The scope of the cargo steps: { fmt, build, test }, each null (nothing to do), 'all' or the
 * sorted crate names. `build` is clippy's and cross-clippy's. `index()` is asked only when a
 * changed file is outside every crate.
 */
export function rustScope(files, crates, index) {
  const fmt = [];
  const build = [];
  const test = [];
  let all = false;
  let allFormat = false;
  let known = null;
  for (const file of files) {
    if (isAmong(file, RUST_WIDE)) {
      all = true;
      allFormat ||= RUST_FORMAT.includes(file);
      continue;
    }
    const crate = crateOf(file, crates);
    if (crate) {
      build.push(crate.name);
      if (file.endsWith('.rs')) fmt.push(crate.name);
      continue;
    }
    for (const [prefix, dir] of EMBEDS) {
      const embedding = crates.find((c) => c.dir === dir);
      if (embedding && file.startsWith(prefix)) test.push(embedding.name);
    }
    known ??= index();
    test.push(...readersOf(file, known));
  }
  const scope = (names, whole) => (whole ? 'all' : names.length > 0 ? sorted(names) : null);
  return { fmt: scope(fmt, allFormat), build: scope(build, all), test: scope([...build, ...test], all) };
}

/** The relative imports of a script's source (`from './x.mjs'`, `import('./x.mjs')`), as written. */
export function importsOf(source) {
  return [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\1/g)].map((m) => m[2]);
}

/** Every file `starts` reach through `graph` (file -> the files it imports), themselves included. */
export function reachable(starts, graph) {
  const seen = new Set();
  const stack = [...starts];
  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    stack.push(...(graph.get(file) ?? []));
  }
  return seen;
}

/**
 * The script tests to run: those changed, those that import a changed script (through any number
 * of scripts), and those that name a changed file elsewhere by its file name in quotes. `graph`
 * maps each script (path from the root) to the paths it imports; `texts` each test to its source.
 */
/**
 * The app's tests that read a changed file of the app or of the design system by its name instead of
 * importing it (a stylesheet or a table read from disk): `vitest related` follows imports only, so it misses them.
 * `texts` maps each test (path from the root) to its source.
 */
export function namingAppTests(files, texts) {
  const names = files
    .filter((f) => f.startsWith(APP) || f.startsWith(KIT))
    .map((f) => new RegExp(`["'\`/]${escape(posix.basename(f))}["'\`]`));
  if (names.length === 0) return [];
  return [...texts.keys()].filter((test) => !files.includes(test) && names.some((r) => r.test(texts.get(test) ?? ''))).sort();
}

export function relatedScriptTests(files, graph, texts) {
  const names = files.filter((f) => !f.startsWith('scripts/')).map((f) => new RegExp(`["'\`/]${escape(posix.basename(f))}["'\`]`));
  const tests = [];
  for (const test of graph.keys()) {
    if (!/^scripts\/[^/]+\.test\.mjs$/.test(test)) continue;
    const reached = reachable([test], graph);
    const text = texts.get(test) ?? '';
    if (files.some((f) => reached.has(f)) || names.some((r) => r.test(text))) tests.push(test);
  }
  return sorted(tests);
}

/**
 * For each step of the gate, what --changed runs: null when none of its inputs changed, else
 * { why, ... } with the step's scope.
 *   files      the changed paths (from the root, forward slashes)
 *   exists     whether a path is still there
 *   crates     the workspace crates [{ name, dir }]
 *   rustIndex  () => rustIndex(...): asked only when a changed file is outside every crate
 *   scripts    { graph, texts } (scriptImports)
 *   appTests   Map of the app's test files (from the root) to their sources (appTestTexts)
 *   mergeBase  the merge base's commit, and `commits` how many HEAD has over it
 */
export function planChanged({ files, exists = () => true, crates, rustIndex: index, scripts, appTests, storyImports = new Set(), mergeBase, commits }) {
  const present = files.filter((f) => exists(f));
  const plan = {};

  const rust = rustScope(files, crates, index);
  const crateWhy = (scope) => (scope === 'all' ? 'the workspace' : scope.join(', '));
  plan.fmt = rust.fmt && { why: crateWhy(rust.fmt), crates: rust.fmt };
  plan.clippy = rust.build && { why: crateWhy(rust.build), crates: rust.build };
  plan['cross-clippy'] = plan.clippy;
  plan['cargo-test'] = rust.test && { why: crateWhy(rust.test), crates: rust.test };
  plan.deny = files.some((f) => f === 'Cargo.lock' || f === 'deny.toml' || posix.basename(f) === 'Cargo.toml') ? { why: 'Cargo.lock, deny.toml or a manifest changed' } : null;

  const inApp = (f) => f.startsWith(APP) && !f.startsWith(TAURI);
  const inKit = (f) => f.startsWith(KIT) && !isAmong(f, KIT_BUILT);
  const part = (inputs, linted, root) => {
    const all = files.find((f) => isAmong(f, inputs));
    if (all) return { why: `everything (${all} changed)`, all: true };
    return linted.length > 0 ? { why: plural(linted.length, 'file'), files: linted.map((f) => f.slice(root.length)) } : null;
  };
  const appLint = part(LINT_INPUTS, present.filter(inApp), APP);
  const kitLint = part(KIT_LINT_INPUTS, present.filter(inKit), KIT);
  plan.lint =
    appLint || kitLint
      ? { why: [appLint && `app ${appLint.why}`, kitLint && `design system ${kitLint.why}`].filter(Boolean).join('; '), app: appLint, kit: kitLint }
      : null;

  const kitTyped = files.some((f) => f === 'pnpm-lock.yaml' || (inKit(f) && TYPED.test(f)));
  // The app type-checks the design system's sources it imports.
  const appTyped = files.some((f) => f === 'pnpm-lock.yaml' || (inApp(f) && !f.startsWith(VIEWERS) && TYPED.test(f)) || (inKit(f) && f.startsWith(`${KIT}src/`) && TYPED.test(f)));
  const viewersTyped = files.some((f) => f === 'pnpm-lock.yaml' || (f.startsWith(VIEWERS) && !f.startsWith(`${VIEWERS}dist/`)));
  plan['svelte-check'] =
    appTyped || viewersTyped || kitTyped
      ? {
          why: [appTyped && 'the app', kitTyped && 'the design system', viewersTyped && 'the viewers'].filter(Boolean).join(', '),
          app: appTyped,
          kit: kitTyped,
          viewers: viewersTyped,
        }
      : null;

  const project = (inputs, root, candidates) => {
    const whole = files.find((f) => isAmong(f, inputs));
    if (whole) return { why: `all (${whole} changed)`, all: true };
    if (candidates.length === 0) return null;
    return { why: `related to ${plural(candidates.length, 'file')}`, files: candidates.map((f) => posix.relative(root, f)) };
  };
  // The app's tests also import fixtures/, and its Vite config the scripts it names.
  const viteInputs = scripts ? [...reachable(['apps/desktop/vite.config.js'], scripts.graph)] : [];
  const app = project(
    [...APP_TEST_INPUTS, ...viteInputs],
    'apps/desktop',
    sorted([
      // The design system's sources too: the app's tests import them.
      ...present.filter((f) => (inApp(f) && !f.startsWith(VIEWERS)) || f.startsWith('fixtures/') || f.startsWith(`${KIT}src/`)),
      // Tests that read a changed file by its name (theme.css, tokens.css) rather than import it.
      ...(appTests ? namingAppTests(present, appTests) : []),
    ]),
  );
  const viewers = project(VIEWER_TEST_INPUTS, 'apps/desktop/src-viewers', present.filter((f) => f.startsWith(VIEWERS)));
  // Its coverage test reads the app's components (stories/coverage.test.ts).
  const kit = project(
    KIT_TEST_INPUTS,
    'packages/design-system',
    sorted([
      ...present.filter((f) => inKit(f) && /^packages\/design-system\/(?:src|stories)\//.test(f)),
      ...present.filter((f) => /^apps\/desktop\/src\/lib\/components\/.*\.svelte$/.test(f)).map(() => `${KIT}stories/coverage.test.ts`),
    ]),
  );
  plan['js-test'] =
    app || viewers || kit
      ? {
          why: [app && `app ${app.why}`, kit && `design system ${kit.why}`, viewers && `viewers ${viewers.why}`].filter(Boolean).join('; '),
          app,
          kit,
          viewers,
        }
      : null;

  // Storybook builds the design system with the app's components its stories show (and its dev
  // mocks, its stylesheet).
  const story = files.find((f) => f === 'pnpm-lock.yaml' || inKit(f) || storyImports.has(f) || f === 'apps/desktop/src/app.css' || f.startsWith('apps/desktop/src/lib/dev/mocks/'));
  plan.storybook = story ? { why: `${story} changed` } : null;

  const scriptTests = scripts ? relatedScriptTests(files, scripts.graph, scripts.texts).filter((t) => exists(t)) : [];
  plan['script-test'] = scriptTests.length > 0 ? { why: plural(scriptTests.length, 'test file'), files: scriptTests } : null;

  plan['npm-licenses'] = files.some((f) => posix.basename(f) === 'package.json' || NPM_INPUTS.includes(f)) ? { why: 'a manifest, a lockfile or deny.toml changed' } : null;
  plan.gitleaks = commits > 0 ? { why: plural(commits, 'commit'), range: `${mergeBase}..HEAD` } : null;
  plan['scan-sensitive'] = files.length > 0 ? { why: 'every tracked file' } : null;
  plan['cli-drift'] = files.some((f) => f.startsWith('fixtures/claude/') || f === 'scripts/cli-strings.mjs') ? { why: 'fixtures/claude or cli-strings.mjs changed' } : null;
  plan['plugin-validate'] = files.some((f) => f.startsWith('plugins/claude-bridge/')) ? { why: 'plugins/claude-bridge changed' } : null;
  return plan;
}

// --- the repository ------------------------------------------------------------------------

const nulList = (text) => text.split('\0').filter(Boolean);

/**
 * The files changed since the merge base of HEAD and `base`, and the commits over it:
 * { mergeBase, files, commits }. `git(args)` runs git in the root and returns its stdout or throws.
 */
export function changedFiles(base, git) {
  const mergeBase = git(['merge-base', 'HEAD', base]).trim();
  const files = sorted([
    ...nulList(git(['diff', '--name-only', '--no-renames', '-z', mergeBase, '--'])),
    ...nulList(git(['ls-files', '--others', '--exclude-standard', '-z'])),
  ]);
  const commits = Number(git(['rev-list', '--count', `${mergeBase}..HEAD`]).trim());
  return { mergeBase, files, commits };
}

/** The workspace crates [{ name, dir }]: the root Cargo.toml's members, a `dir/*` one each folder with a Cargo.toml. */
export function workspaceCrates(root) {
  const manifest = readFileSync(join(root, 'Cargo.toml'), 'utf8');
  const members = /^\s*members\s*=\s*\[([^\]]*)\]/m.exec(manifest)?.[1] ?? '';
  const dirs = [];
  for (const [, member] of members.matchAll(/"([^"]+)"/g)) {
    if (!member.endsWith('/*')) {
      dirs.push(member);
      continue;
    }
    const parent = member.slice(0, -2);
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(root, parent, entry.name, 'Cargo.toml'))) dirs.push(`${parent}/${entry.name}`);
    }
  }
  return dirs.map((dir) => {
    const text = readFileSync(join(root, dir, 'Cargo.toml'), 'utf8');
    return { name: /^\s*name\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? posix.basename(dir), dir };
  });
}

function filesBelow(dir, keep, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'target' || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) filesBelow(path, keep, out);
    else if (keep(entry.name)) out.push(path);
  }
  return out;
}

const fromRoot = (root, path) => posix.relative(root.replaceAll('\\', '/'), path.replaceAll('\\', '/'));

/** The crates' Rust code and manifests, for rustIndex: [{ crate, dir, file, text }]. */
export function rustSources(root, crates) {
  const sources = [];
  for (const crate of crates) {
    const dir = join(root, crate.dir);
    for (const path of [join(dir, 'Cargo.toml'), ...filesBelow(dir, (name) => name.endsWith('.rs'))]) {
      sources.push({ crate: crate.name, dir: crate.dir, file: fromRoot(root, path), text: readFileSync(path, 'utf8') });
    }
  }
  return sources;
}

/** The files of the app (from the root) that the design system's stories import by `$lib/…`. */
export function storyImportsOf(root) {
  const found = new Set();
  const stories = join(root, 'packages', 'design-system', 'stories');
  for (const path of filesBelow(stories, (name) => /\.(?:svelte|ts)$/.test(name))) {
    for (const [, spec] of readFileSync(path, 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]\$lib\/([^'"]+)['"]/g)) {
      const base = `apps/desktop/src/lib/${spec}`;
      const hit = [base, `${base}.ts`, `${base}/index.ts`].find((f) => existsSync(join(root, f)) && statSync(join(root, f)).isFile());
      if (hit) found.add(hit);
    }
  }
  return found;
}

/** The app's test files (from the root) and their sources, for namingAppTests. */
export function appTestTexts(root) {
  const texts = new Map();
  for (const path of filesBelow(join(root, 'apps', 'desktop', 'src'), (name) => /.test.ts$/.test(name))) {
    texts.set(fromRoot(root, path), readFileSync(path, 'utf8'));
  }
  return texts;
}

/** The scripts' import graph (path -> the paths it imports, from the root) and the tests' texts. */
export function scriptImports(root) {
  const graph = new Map();
  const texts = new Map();
  const read = (file) => {
    const source = readFileSync(join(root, file), 'utf8');
    graph.set(
      file,
      importsOf(source).map((spec) => posix.normalize(posix.join(posix.dirname(file), spec))),
    );
    return source;
  };
  for (const path of filesBelow(join(root, 'scripts'), (name) => name.endsWith('.mjs'))) {
    const file = fromRoot(root, path);
    const source = read(file);
    if (file.endsWith('.test.mjs')) texts.set(file, source);
  }
  if (existsSync(join(root, 'apps', 'desktop', 'vite.config.js'))) read('apps/desktop/vite.config.js');
  return { graph, texts };
}

/** Whether a path from the root is a file that is there. */
export const existsIn = (root) => (file) => {
  try {
    return statSync(join(root, file)).isFile();
  } catch {
    return false;
  }
};
