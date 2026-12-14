// Unit tests for scripts/lib/changed.mjs: what `check.mjs --changed` runs for a set of changed
// files. Nothing is run; the repository readers work on a folder of the test's own.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  changedFiles,
  crateOf,
  importsOf,
  planChanged,
  readersOf,
  namingAppTests,
  relatedScriptTests,
  rustIndex,
  rustScope,
  scriptImports,
  workspaceCrates,
} from './lib/changed.mjs';

const CRATES = [
  { name: 'monolith-core', dir: 'crates/monolith-core' },
  { name: 'monolith-git', dir: 'crates/monolith-git' },
  { name: 'monolith-adapter-claude', dir: 'crates/monolith-adapter-claude' },
  { name: 'monolith-desktop', dir: 'apps/desktop/src-tauri' },
];
const INDEX = rustIndex([
  {
    crate: 'monolith-desktop',
    dir: 'apps/desktop/src-tauri',
    file: 'apps/desktop/src-tauri/src/accounts.rs',
    text: 'let ui = include_str!("../../src/lib/identity.ts");\nlet bindings = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/ipc/bindings.ts");',
  },
  {
    crate: 'monolith-desktop',
    dir: 'apps/desktop/src-tauri',
    file: 'apps/desktop/src-tauri/src/look.rs',
    text: 'fn ui(f: &str) -> String { read(root().join("../src").join(f)) }\nlet html = ui("app.html");\nlet css = ui("styles/tokens.css");',
  },
  {
    crate: 'monolith-adapter-claude',
    dir: 'crates/monolith-adapter-claude',
    file: 'crates/monolith-adapter-claude/src/plugin.rs',
    text: 'Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/lib/dev-env.mjs")\n//! the newest fixtures/claude/<version>/stream',
  },
  { crate: 'monolith-git', dir: 'crates/monolith-git', file: 'crates/monolith-git/tests/ops.rs', text: 'f.write("README.md", "# readme\\n"); f.write("../x/CLAUDE.md", "");' },
]);
const NO_SCRIPTS = { graph: new Map(), texts: new Map() };

/** The plan for `files`, with the crates and index above unless given. */
function plan(files, more = {}) {
  return planChanged({ files, crates: CRATES, rustIndex: () => INDEX, scripts: NO_SCRIPTS, mergeBase: 'abc', commits: 0, ...more });
}
/** The steps a plan runs. */
const running = (p) =>
  Object.entries(p)
    .filter(([, scope]) => scope)
    .map(([step]) => step);

test('a file belongs to the deepest crate that holds it', () => {
  const nested = [...CRATES, { name: 'inner', dir: 'crates/monolith-core/inner' }];
  assert.equal(crateOf('crates/monolith-core/src/lib.rs', nested).name, 'monolith-core');
  assert.equal(crateOf('crates/monolith-core/inner/src/lib.rs', nested).name, 'inner');
  assert.equal(crateOf('apps/desktop/src-tauri/tauri.conf.json', nested).name, 'monolith-desktop');
  assert.equal(crateOf('apps/desktop/src/lib/x.ts', nested), null);
  assert.equal(crateOf('crates/monolith-core-extra/x.rs', nested), null);
});

test('a crate reads the paths its strings lead to outside it, and the fixtures folders it names', () => {
  assert.deepEqual(readersOf('apps/desktop/src/lib/identity.ts', INDEX), ['monolith-desktop'], 'include_str! from its source file');
  assert.deepEqual(readersOf('apps/desktop/src/lib/ipc/bindings.ts', INDEX), ['monolith-desktop'], 'after CARGO_MANIFEST_DIR');
  assert.deepEqual(readersOf('apps/desktop/src/app.html', INDEX), ['monolith-desktop'], 'a name joined to a folder it reaches');
  assert.deepEqual(readersOf('apps/desktop/src/styles/tokens.css', INDEX), ['monolith-desktop']);
  assert.deepEqual(readersOf('apps/desktop/src/lib/other/app.html', INDEX), [], 'only where the folder leads');
  assert.deepEqual(readersOf('scripts/lib/dev-env.mjs', INDEX), ['monolith-adapter-claude']);
  assert.deepEqual(readersOf('fixtures/claude/2.1.331/stream/b1-main.ndjson', INDEX), ['monolith-adapter-claude']);
  assert.deepEqual(readersOf('fixtures/unicode/hidden-chars.json', INDEX), []);
  assert.deepEqual(readersOf('README.md', INDEX), [], 'a name a test writes in its own folder is no read of the repository');
  assert.deepEqual(readersOf('CLAUDE.md', INDEX), []);
});

test('the cargo steps take the changed crates, the whole workspace for its shared files', () => {
  let asked = 0;
  const index = () => {
    asked += 1;
    return INDEX;
  };
  assert.deepEqual(rustScope(['crates/monolith-git/src/ops.rs', 'crates/monolith-core/Cargo.toml'], CRATES, index), {
    fmt: ['monolith-git'],
    build: ['monolith-core', 'monolith-git'],
    test: ['monolith-core', 'monolith-git'],
  });
  assert.equal(asked, 0, 'the Rust code is read only for a file outside every crate');
  assert.deepEqual(rustScope(['apps/desktop/src/lib/identity.ts'], CRATES, index), { fmt: null, build: null, test: ['monolith-desktop'] });
  assert.deepEqual(rustScope(['apps/desktop/src-viewers/pdf/main.ts'], CRATES, index).test, ['monolith-desktop'], 'its build embeds the viewer pages');
  assert.deepEqual(rustScope(['Cargo.lock'], CRATES, index), { fmt: null, build: 'all', test: 'all' });
  assert.deepEqual(rustScope(['.cargo/config.toml'], CRATES, index), { fmt: null, build: 'all', test: 'all' });
  assert.deepEqual(rustScope(['rustfmt.toml'], CRATES, index), { fmt: 'all', build: 'all', test: 'all' });
  assert.deepEqual(rustScope(['docs/code-map.md'], CRATES, index), { fmt: null, build: null, test: null });
});

test('nothing changed: every step is skipped', () => {
  assert.deepEqual(running(plan([])), []);
});

test('a component: its lint, the app type check, the tests related to it, no Rust', () => {
  const p = plan(['apps/desktop/src/lib/components/Foo.svelte']);
  assert.deepEqual(running(p), ['lint', 'svelte-check', 'js-test', 'scan-sensitive']);
  assert.deepEqual(p.lint.app.files, ['src/lib/components/Foo.svelte']);
  assert.equal(p.lint.kit, null);
  assert.deepEqual(p['svelte-check'], { why: 'the app', app: true, kit: false, viewers: false });
  assert.deepEqual(p['js-test'].app.files, ['src/lib/components/Foo.svelte']);
  assert.equal(p['js-test'].viewers, null);
  // The design system's coverage test lists the app's components too.
  assert.deepEqual(p['js-test'].kit.files, ['stories/coverage.test.ts']);
});

test('a component of the design system: its lint and check, the app’s check and tests too, Storybook', () => {
  const p = plan(['packages/design-system/src/Button.svelte']);
  assert.deepEqual(running(p), ['lint', 'svelte-check', 'js-test', 'storybook', 'scan-sensitive']);
  assert.equal(p.lint.app, null);
  assert.deepEqual(p.lint.kit.files, ['src/Button.svelte']);
  assert.deepEqual(p['svelte-check'], { why: 'the app, the design system', app: true, kit: true, viewers: false });
  assert.deepEqual(p['js-test'].kit.files, ['src/Button.svelte']);
  assert.deepEqual(p['js-test'].app.files, ['../../packages/design-system/src/Button.svelte'], 'the app’s tests import it');
  assert.deepEqual(plan(['packages/design-system/stories/kit/controls/Button.stories.svelte']).storybook, {
    why: 'packages/design-system/stories/kit/controls/Button.stories.svelte changed',
  });
  assert.equal(plan(['packages/design-system/storybook-static/index.html']).storybook, null, 'its build is no input');
});

test('a file of the app that a story imports builds Storybook', () => {
  const storyImports = new Set(['apps/desktop/src/lib/components/git/Graph.svelte']);
  assert.ok(plan(['apps/desktop/src/lib/components/git/Graph.svelte'], { storyImports }).storybook);
  assert.equal(plan(['apps/desktop/src/lib/components/git/Other.svelte'], { storyImports }).storybook, null);
  assert.ok(plan(['apps/desktop/src/lib/dev/mocks/git.ts']).storybook, 'the dev mocks the stories run on');
});

test('a deleted file is not linted or tested, but its kind of input still counts', () => {
  const gone = new Set(['apps/desktop/src/lib/old.ts', 'crates/monolith-git/src/old.rs']);
  const p = plan([...gone, 'apps/desktop/src/lib/new.ts'], { exists: (f) => !gone.has(f) });
  assert.deepEqual(p.lint.app.files, ['src/lib/new.ts']);
  assert.deepEqual(p['js-test'].app.files, ['src/lib/new.ts']);
  assert.deepEqual(p.clippy.crates, ['monolith-git']);
  assert.equal(p['svelte-check'].app, true);
});

test('what the lint reads besides its files makes it lint everything', () => {
  for (const file of ['apps/desktop/eslint-rules/ui.js', 'apps/desktop/eslint.config.js', 'apps/desktop/.prettierrc', 'packages/design-system/src/styles/theme.css', 'pnpm-lock.yaml']) {
    assert.equal(plan([file]).lint.app.all, true, file);
  }
  // The design system's lint holds the app's rules too.
  for (const file of ['apps/desktop/eslint-rules/ui.js', 'packages/design-system/eslint.config.js', 'packages/design-system/src/styles/tokens.css']) {
    assert.equal(plan([file]).lint.kit.all, true, file);
  }
  assert.equal(plan(['apps/desktop/src/lib/x.css']).lint.app.files[0], 'src/lib/x.css');
});

test('the test config, or a script the Vite config imports, runs all of the app tests', () => {
  const scripts = { graph: new Map([['apps/desktop/vite.config.js', ['scripts/lib/dev-csp.mjs']], ['scripts/lib/dev-csp.mjs', ['scripts/lib/csp-parts.mjs']]]), texts: new Map() };
  assert.equal(plan(['apps/desktop/vite.config.js'])['js-test'].app.all, true);
  assert.equal(plan(['scripts/lib/csp-parts.mjs'], { scripts })['js-test'].app.all, true);
  assert.equal(plan(['scripts/lib/dev-env.mjs'], { scripts })['js-test'], null);
});

test('the viewers: their check, their tests, and the desktop crate that embeds them', () => {
  const p = plan(['apps/desktop/src-viewers/pdf/main.ts']);
  assert.deepEqual(p['svelte-check'], { why: 'the viewers', app: false, kit: false, viewers: true });
  assert.equal(p['js-test'].app, null);
  assert.deepEqual(p['js-test'].viewers.files, ['pdf/main.ts']);
  assert.deepEqual(p.lint.app.files, ['src-viewers/pdf/main.ts']);
  assert.deepEqual(p['cargo-test'].crates, ['monolith-desktop']);
  assert.equal(p.clippy, null);
  assert.equal(plan(['apps/desktop/src-viewers/vitest.config.ts'])['js-test'].viewers.all, true);
});

test('the Rust crate of the app is no part of its lint or type check', () => {
  const p = plan(['apps/desktop/src-tauri/src/lib.rs', 'apps/desktop/src-tauri/tauri.conf.json']);
  assert.deepEqual(running(p), ['fmt', 'clippy', 'cross-clippy', 'cargo-test', 'scan-sensitive']);
  assert.deepEqual(p.clippy.crates, ['monolith-desktop']);
});

test('steps of their own inputs: deny, npm-licenses, cli-drift, plugin-validate, gitleaks', () => {
  assert.deepEqual(running(plan(['Cargo.lock'])), ['clippy', 'cross-clippy', 'cargo-test', 'deny', 'scan-sensitive']);
  assert.ok(plan(['crates/monolith-git/Cargo.toml']).deny);
  assert.ok(plan(['deny.toml'])['npm-licenses']);
  assert.ok(plan(['apps/desktop/src-viewers/package.json'])['npm-licenses']);
  const fixture = plan(['fixtures/claude/2.1.331/cli-strings.json']);
  assert.ok(fixture['cli-drift']);
  assert.deepEqual(fixture['cargo-test'].crates, ['monolith-adapter-claude']);
  assert.deepEqual(fixture['js-test'].app.files, ['../../fixtures/claude/2.1.331/cli-strings.json'], 'the app tests import fixtures');
  assert.ok(plan(['plugins/claude-bridge/hooks/hooks.json'])['plugin-validate']);
  assert.equal(plan(['README.md']).gitleaks, null, 'what is not committed yet the pre-commit hook scans');
  assert.deepEqual(plan(['README.md'], { commits: 3 }).gitleaks, { why: '3 commits', range: 'abc..HEAD' });
});

test('a script test runs when it changed, imports a changed script, or names a changed file', () => {
  const graph = new Map([
    ['scripts/check.test.mjs', ['scripts/check.mjs']],
    ['scripts/check.mjs', ['scripts/lib/changed.mjs', 'scripts/lib/dev-process.mjs']],
    ['scripts/ui-rules.test.mjs', []],
    ['scripts/release.test.mjs', ['scripts/release.mjs']],
    ['scripts/lib/changed.mjs', []],
  ]);
  const texts = new Map([
    ['scripts/ui-rules.test.mjs', 'const rules = await load(join(app, "eslint-rules", "ui.js"));'],
    ['scripts/release.test.mjs', "read('tauri.conf.json')"],
  ]);
  assert.deepEqual(relatedScriptTests(['scripts/lib/changed.mjs'], graph, texts), ['scripts/check.test.mjs']);
  assert.deepEqual(relatedScriptTests(['scripts/release.test.mjs'], graph, texts), ['scripts/release.test.mjs']);
  assert.deepEqual(relatedScriptTests(['apps/desktop/eslint-rules/ui.js'], graph, texts), ['scripts/ui-rules.test.mjs']);
  assert.deepEqual(relatedScriptTests(['apps/desktop/src-tauri/tauri.conf.json'], graph, texts), ['scripts/release.test.mjs']);
  assert.deepEqual(relatedScriptTests(['apps/desktop/src/lib/gui.js'], graph, texts), [], 'a name must stand whole');
  const p = plan(['scripts/lib/changed.mjs', 'scripts/release.test.mjs'], { scripts: { graph, texts }, exists: (f) => f !== 'scripts/release.test.mjs' });
  assert.deepEqual(p['script-test'].files, ['scripts/check.test.mjs'], 'a deleted test is not run');
});

test('the relative imports of a script', () => {
  const source = [
    "import { a } from './lib/a.mjs';",
    "import './lib/side.mjs';",
    "export { b } from '../b.mjs';",
    "const c = await import('./lib/c.mjs');",
    "import { test } from 'node:test';",
    "import ts from 'typescript-eslint';",
  ].join('\n');
  assert.deepEqual(importsOf(source), ['./lib/a.mjs', './lib/side.mjs', '../b.mjs', './lib/c.mjs']);
});

test('the changed files: committed since the merge base, staged, unstaged and untracked', () => {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'merge-base') return 'abc123\n';
    if (args[0] === 'diff') return 'b.ts\0a.rs\0';
    if (args[0] === 'ls-files') return 'new.ts\0b.ts\0';
    if (args[0] === 'rev-list') return '2\n';
    throw new Error(args.join(' '));
  };
  assert.deepEqual(changedFiles('main', git), { mergeBase: 'abc123', files: ['a.rs', 'b.ts', 'new.ts'], commits: 2 });
  assert.deepEqual(calls, [
    'merge-base HEAD main',
    'diff --name-only --no-renames -z abc123 --',
    'ls-files --others --exclude-standard -z',
    'rev-list --count abc123..HEAD',
  ]);
});

test('the workspace crates and the scripts import graph, read from a repository', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'changed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write('Cargo.toml', '[workspace]\nresolver = "3"\nmembers = ["crates/*", "apps/desktop/src-tauri"]\n');
  write('crates/one/Cargo.toml', '[package]\nname = "one-crate"\n');
  write('crates/notes/README.md', 'no crate');
  write('apps/desktop/src-tauri/Cargo.toml', '[package]\nname = "monolith-desktop"\n');
  assert.deepEqual(
    workspaceCrates(root).sort((a, b) => a.dir.localeCompare(b.dir)),
    [
      { name: 'monolith-desktop', dir: 'apps/desktop/src-tauri' },
      { name: 'one-crate', dir: 'crates/one' },
    ],
  );
  write('scripts/a.test.mjs', "import { x } from './lib/x.mjs';\n");
  write('scripts/lib/x.mjs', "export { y } from './y.mjs';\n");
  write('scripts/lib/y.mjs', 'export const y = 1;\n');
  write('apps/desktop/vite.config.js', "import { y } from '../../scripts/lib/y.mjs';\n");
  const { graph, texts } = scriptImports(root);
  assert.deepEqual(graph.get('scripts/a.test.mjs'), ['scripts/lib/x.mjs']);
  assert.deepEqual(graph.get('scripts/lib/x.mjs'), ['scripts/lib/y.mjs']);
  assert.deepEqual(graph.get('apps/desktop/vite.config.js'), ['scripts/lib/y.mjs']);
  assert.deepEqual([...texts.keys()], ['scripts/a.test.mjs']);
  assert.deepEqual(relatedScriptTests(['scripts/lib/y.mjs'], graph, texts), ['scripts/a.test.mjs']);
});

test('a stylesheet changed runs the app tests that read it by its name, which vitest related cannot see', () => {
  const texts = new Map([
    ['apps/desktop/src/lib/rules.test.ts', "const style = (name) => readFileSync(join(src, 'styles', name)); style('theme.css');"],
    ['apps/desktop/src/lib/palette.test.ts', "readFileSync(new URL('../styles/tokens.css', import.meta.url))"],
    ['apps/desktop/src/lib/age.test.ts', "import { fullTime } from './age';"],
  ]);
  assert.deepEqual(namingAppTests(['apps/desktop/src/styles/theme.css'], texts), ['apps/desktop/src/lib/rules.test.ts']);
  assert.deepEqual(namingAppTests(['apps/desktop/src/styles/tokens.css'], texts), ['apps/desktop/src/lib/palette.test.ts']);
  assert.deepEqual(namingAppTests(['scripts/check.mjs'], texts), []);
  const made = plan(['apps/desktop/src/styles/theme.css'], { appTests: texts });
  assert.deepEqual(made['js-test'].app.files, ['src/lib/rules.test.ts', 'src/styles/theme.css']);
});
