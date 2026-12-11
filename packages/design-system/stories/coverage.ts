// Which components the stories show. A component is covered when a story file imports it (by its
// path, or by name from an index that re-exports it: the kit's `src/index.ts`, `src/icons`), or when
// a story names it in its `covers` list: a part that only renders inside its parent.
//
//   const { Story } = defineMeta({
//     title: 'Kit/Overlays/Menu',
//     component: MenuContent,
//     parameters: { covers: ['src/menu/MenuRow.svelte', 'src/menu/MenuDivider.svelte'] },
//   });
//
// Components are named from their root: the kit's as `src/<path>.svelte`, the app's as
// `$lib/components/<path>.svelte`. Pure but for the file reads; the test is ./coverage.test.ts.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';

/** The package's folder and the app's `src/lib`, which `$lib` names. */
export interface Roots {
  kit: string;
  lib: string;
}

const slash = (path: string) => path.split(sep).join('/');

/** Every file under `dir` that `keep` takes, as full paths. */
function walk(dir: string, keep: (path: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules') return [];
    return statSync(path).isDirectory() ? walk(path, keep) : keep(path) ? [path] : [];
  });
}

/** A test's own component: a fixture, or a harness a test mounts. */
const forTests = (path: string) => /[\\/]fixtures[\\/]/.test(path) || /Harness\.svelte$/.test(path);

/** A component's name for the lists: `src/…` or `$lib/components/…`. */
export function componentId(path: string, roots: Roots): string | null {
  const inKit = slash(relative(roots.kit, path));
  if (!inKit.startsWith('..')) return inKit;
  const inLib = slash(relative(roots.lib, path));
  if (!inLib.startsWith('..')) return `$lib/${inLib}`;
  return null;
}

/** The full path an id names. */
export function pathOf(id: string, roots: Roots): string {
  return id.startsWith('$lib/') ? join(roots.lib, id.slice(5)) : join(roots.kit, id);
}

/** Every component there is to show: the kit's and the app's, the tests' own aside. */
export function allComponents(roots: Roots): string[] {
  const svelte = (path: string) => path.endsWith('.svelte') && !forTests(path);
  return [...walk(join(roots.kit, 'src'), svelte), ...walk(join(roots.lib, 'components'), svelte)]
    .map((path) => componentId(path, roots) as string)
    .sort();
}

/** The story files, as full paths. */
export function storyFiles(roots: Roots): string[] {
  return walk(join(roots.kit, 'stories'), (path) => path.endsWith('.stories.svelte')).sort();
}

const IMPORT = /\bimport\s+(?:type\s+)?([\w$*\s{},]+?)\s+from\s+['"]([^'"]+)['"]/g;
const REEXPORT = /export\s*\{\s*default\s+as\s+(\w+)\s*\}\s*from\s*['"](\.[^'"]+\.svelte)['"]/g;

/** The file a specifier names from `from` (a full path), or null when it is not ours. */
function resolveSpec(spec: string, from: string, roots: Roots): string | null {
  let base: string;
  if (spec === '$lib' || spec.startsWith('$lib/')) base = join(roots.lib, spec.slice(5));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return null;
}

/** The components a module re-exports, by the name it gives each. */
function reexports(module: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, spec] of readFileSync(module, 'utf8').matchAll(REEXPORT))
    found.set(name as string, resolve(dirname(module), spec as string));
  return found;
}

/** The ids a story file covers: what it imports, and its `covers` list. */
export function coveredBy(file: string, roots: Roots): { covered: string[]; unknown: string[] } {
  const text = readFileSync(file, 'utf8');
  const paths = new Set<string>();
  for (const [, what, spec] of text.matchAll(IMPORT)) {
    const target = resolveSpec(spec as string, file, roots);
    if (!target) continue;
    if (target.endsWith('.svelte')) {
      paths.add(target);
      continue;
    }
    const names = reexports(target);
    if (names.size === 0) continue;
    const clause = (what as string).trim();
    if (clause.startsWith('*')) for (const path of names.values()) paths.add(path);
    const braces = /\{([^}]*)\}/.exec(clause)?.[1] ?? '';
    for (const part of braces.split(',')) {
      const name = part
        .trim()
        .split(/\s+as\s+/)[0]
        ?.replace(/^type\s+/, '');
      const path = name ? names.get(name) : undefined;
      if (path) paths.add(path);
    }
  }
  const covered = [...paths].map((p) => componentId(p, roots)).filter((id): id is string => id !== null);
  const unknown: string[] = [];
  for (const [, list] of text.matchAll(/\bcovers:\s*\[([^\]]*)\]/g)) {
    for (const [, id] of (list as string).matchAll(/['"]([^'"]+)['"]/g)) {
      if (existsSync(pathOf(id as string, roots))) covered.push(id as string);
      else unknown.push(id as string);
    }
  }
  return { covered: [...new Set(covered)].sort(), unknown };
}

/** Every id some story covers, with the `covers` entries that name nothing. */
export function coverage(roots: Roots): { covered: Set<string>; unknown: string[] } {
  const covered = new Set<string>();
  const unknown: string[] = [];
  for (const file of storyFiles(roots)) {
    const found = coveredBy(file, roots);
    for (const id of found.covered) covered.add(id);
    for (const id of found.unknown) unknown.push(`${posix.basename(slash(file))}: ${id}`);
  }
  return { covered, unknown };
}
