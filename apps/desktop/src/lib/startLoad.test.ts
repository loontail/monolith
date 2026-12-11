// What the window loads at start: the static
// imports from the page reach none of the parts that only a click brings on screen. Each of them is
// a chunk of its own, asked for at its first use, so the start loads and compiles none of it.

import { readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const LIB = join(SRC, 'lib');
/** The design system's package, whose sources the app imports by its name. */
const KIT = fileURLToPath(new URL('../../../../packages/design-system/', import.meta.url));
const KIT_SRC = join(KIT, 'src');
const KIT_NAME = '@monolith/design-system';
const EXPORTS: Record<string, string | Record<string, string>> = JSON.parse(
  readFileSync(join(KIT, 'package.json'), 'utf8'),
).exports;

/** The file of the design system a specifier names, by the package's exports. */
function kitFile(spec: string): string | null {
  const sub = `.${spec.slice(KIT_NAME.length)}`;
  const target = (to: string | Record<string, string> | undefined) =>
    to === undefined ? null : join(KIT, typeof to === 'string' ? to : (to.default ?? ''));
  if (sub in EXPORTS) return target(EXPORTS[sub]);
  for (const [key, to] of Object.entries(EXPORTS)) {
    const [head = '', tail = ''] = key.split('*');
    if (!key.includes('*') || !sub.startsWith(head) || !sub.endsWith(tail)) continue;
    const stem = sub.slice(head.length, sub.length - tail.length);
    if (typeof to === 'string') return file(join(KIT, to.replace('*', stem)));
  }
  return null;
}

/** The modules a file imports statically, as written: not `import type`, not `import()`. */
function staticImports(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '');
  const found: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+([^;]*?)\s*from\s*['"]([^'"]+)['"]/gmu)) {
    const [, what = '', from = ''] = m;
    // A type-only import or export loads nothing.
    if (/^type\s/u.test(what)) continue;
    found.push(from);
  }
  for (const m of code.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gmu)) found.push(m[1] ?? '');
  return found;
}

function file(path: string): string | null {
  for (const candidate of [path, `${path}.ts`, `${path}.js`, join(path, 'index.ts')]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not this one.
    }
  }
  return null;
}

/** Every module the files reach through static imports: source files by path, packages by name. */
function reach(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const at = queue.pop() as string;
    if (seen.has(at)) continue;
    seen.add(at);
    if (!at.startsWith(SRC) && !at.startsWith(KIT_SRC)) continue;
    for (const spec of staticImports(readFileSync(at, 'utf8'))) {
      let target: string | null;
      if (spec.startsWith('$lib/') || spec === '$lib') target = file(join(LIB, spec.slice(5)));
      else if (spec === KIT_NAME || spec.startsWith(`${KIT_NAME}/`)) target = kitFile(spec);
      else if (spec.startsWith('.')) target = file(resolve(dirname(at), spec));
      else target = spec.replace(/^((?:@[^/]+\/)?[^/]+).*$/u, '$1');
      if (target) queue.push(target);
    }
  }
  return seen;
}

const name = (path: string) =>
  path.startsWith(SRC)
    ? relative(SRC, path).replaceAll('\\', '/')
    : path.startsWith(KIT_SRC)
      ? `design-system/${relative(KIT_SRC, path).replaceAll('\\', '/')}`
      : path;

describe('the start', () => {
  const start = [...reach([join(SRC, 'routes', '+layout.svelte'), join(SRC, 'routes', '+page.svelte')])].map(
    name,
  );

  it('is found: the shell, its registries and the chat are in it', () => {
    expect(start).toContain('lib/components/shell/AppShell.svelte');
    expect(start).toContain('lib/components/shell/registry.ts');
    expect(start).toContain('lib/components/ChatView.svelte');
    expect(start).toContain('svelte');
  });

  it('holds no terminal emulator, no editor, no diff or blame view, no formula or 3D engine', () => {
    const late = [
      '@xterm/xterm',
      '@xterm/addon-fit',
      '@xterm/addon-unicode11',
      '@xterm/addon-web-links',
      'lib/components/terminal/TerminalPanel.svelte',
      'lib/components/Terminal.svelte',
      'lib/components/git/DiffView.svelte',
      'lib/components/file/FileBlame.svelte',
      'lib/components/file/FileLog.svelte',
      'lib/components/git/merge/MergeTool.svelte',
      '@codemirror/view',
      '@codemirror/state',
      '@codemirror/merge',
      'katex',
      'three',
    ];
    expect(late.filter((m) => start.includes(m))).toEqual([]);
  });

  it('holds neither the table of the file-type icons nor their pictures', () => {
    expect(start).toContain('design-system/icons/FileTypeIcon.svelte');
    expect(
      start.filter((m) => m.startsWith('design-system/icons/files/') && !m.endsWith('/load.svelte.ts')),
    ).toEqual([]);
  });

  it('holds the emoji’s pictures’ addresses, not their table, which the icon editor loads', () => {
    expect(start).toContain('design-system/base/emoji/index.ts');
    expect(start.filter((m) => m.endsWith('.json'))).toEqual([]);
  });

  it('reads imports as the bundler does', () => {
    expect(
      staticImports(
        [
          "import A from './a.svelte';",
          "import { b, type C } from '$lib/b';",
          "import type { D } from '@pkg/d';",
          "export { e } from './e';",
          "export type { F } from './f';",
          "import './g.css';",
          "const h = () => import('./h.svelte');",
          "// import i from './i';",
          'import {\n  j,\n  k,\n} from "./jk";',
        ].join('\n'),
      ),
    ).toEqual(['./a.svelte', '$lib/b', './e', './jk', './g.css']);
  });
});
