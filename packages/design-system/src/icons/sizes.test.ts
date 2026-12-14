// Every icon is drawn at a size of the scale: each size written in a component, for an icon of the
// registry (or the `Icon` a component was given), for `iconSize` and for a primitive's table of them.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ICON_SIZES } from './sizes';

/** The app's components and the kit's. */
const LIB = fileURLToPath(new URL('../../../../apps/desktop/src/lib/', import.meta.url));
const KIT = fileURLToPath(new URL('../', import.meta.url));
const INDEX = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8');
const REGISTRY = new Set([...INDEX.matchAll(/export \{ default as (\w+) \}/gu)].map((m) => m[1] as string));
const SCALE = new Set<number>(ICON_SIZES);

function components(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return components(path);
    return name.endsWith('.svelte') ? [path] : [];
  });
}

/** The names a component draws icons by: imported from the registry, or bound to one of those. */
export function iconNames(source: string): Set<string> {
  const names = new Set(['Icon']);
  const from = /import\s*\{([^}]*)\}\s*from\s*'(?:@monolith\/design-system\/icons|\.{1,2}\/icons)'/gu;
  for (const m of source.matchAll(from))
    for (const part of (m[1] as string).split(',')) {
      const [name, alias] = part.trim().split(/\s+as\s+/u);
      if (name && REGISTRY.has(name)) names.add(alias ?? name);
    }
  for (const m of source.matchAll(/(?:\{@const|let)\s+(\w+)\s*=\s*([^\n;}]*)/gu))
    if ([...names].some((n) => n !== 'Icon' && new RegExp(`\\b${n}\\b`, 'u').test(m[2] as string)))
      names.add(m[1] as string);
  return names;
}

/** The literal sizes a component gives its icons, as `<line>: <size>`. */
export function sizesOf(source: string): { at: number; size: number }[] {
  const names = iconNames(source);
  const out: { at: number; size: number }[] = [];
  const line = (index: number) => source.slice(0, index).split('\n').length;
  // A dotted tag (`<bar.icon>`, `<look.Icon>`) draws the component a value holds, an icon here.
  const tags = /<([A-Z]\w*|[A-Za-z_$][\w$]*(?:\.[\w$]+)+)\b[^<>]*?\bsize=\{([^}]*)\}/gu;
  for (const m of source.matchAll(tags))
    if (names.has(m[1] as string) || (m[1] as string).includes('.'))
      // A sum is a size worked out from another (`size - 2`), not one written.
      for (const n of (m[2] as string).replace(/[-+*/]\s*\d+/gu, '').matchAll(/\b\d+\b/gu))
        out.push({ at: line(m.index), size: Number(n[0]) });
  for (const m of source.matchAll(/\biconSize(?:=\{|\s*=\s*)(\d+)/gu))
    out.push({ at: line(m.index), size: Number(m[1]) });
  for (const m of source.matchAll(/const ICON = \{([^}]*)\}/gu))
    for (const n of (m[1] as string).matchAll(/:\s*(\d+)/gu))
      out.push({ at: line(m.index), size: Number(n[1]) });
  return out;
}

describe('the sizes of icons', () => {
  it('are even, the small ones too', () => {
    expect(ICON_SIZES.every((size) => size % 2 === 0)).toBe(true);
  });

  it('are read where a component writes them', () => {
    const source = [
      "<script>import { Check, File as Doc } from '@monolith/design-system/icons';",
      'let Mark = $derived(on ? Check : Doc);',
      'const ICON = { sm: 14, md: 18 } as const;</script>',
      '<Check size={15} /><Doc class="x" size={on ? 12 : 13} /><Mark size={16} />',
      '<Spinner size={9} /><IconButton iconSize={17} /><Icon size={size - 2} />',
      '<bar.icon size={17} /><look.Icon',
      '  class="x" size={11} />',
    ].join('\n');
    expect(sizesOf(source).map((s) => s.size)).toEqual([15, 12, 13, 16, 17, 11, 17, 14, 18]);
  });

  it('are of the scale in every component', () => {
    const off = [LIB, KIT].flatMap((dir) =>
      components(dir).flatMap((path) =>
        sizesOf(readFileSync(path, 'utf8'))
          .filter(({ size }) => !SCALE.has(size))
          .map(({ at, size }) => `${relative(dir, path).replaceAll('\\', '/')}:${at}: ${size}`),
      ),
    );
    expect(off).toEqual([]);
  });
});
