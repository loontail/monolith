// Storybook shows every component: the kit's and the app's. One that no story covers yet stands in
// ./uncovered.ts under its sidebar group, and leaves it once a story covers it.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allComponents, coverage, pathOf, type Roots } from './coverage';
import { GROUPS, UNCOVERED } from './uncovered';

const roots: Roots = {
  kit: fileURLToPath(new URL('..', import.meta.url)),
  lib: fileURLToPath(new URL('../../../apps/desktop/src/lib', import.meta.url)),
};
const { covered, unknown } = coverage(roots);
const listed = Object.values(UNCOVERED).flat();

describe('the stories', () => {
  it('cover every component, or it waits in the list of those not covered yet', () => {
    const waiting = new Set(listed);
    expect(allComponents(roots).filter((id) => !covered.has(id) && !waiting.has(id))).toEqual([]);
  });

  it('leave none in the list that a story covers now: take it out', () => {
    expect(listed.filter((id) => covered.has(id))).toEqual([]);
  });

  it('list only components that exist, once each, in a group of the sidebar', () => {
    expect(listed.filter((id) => !existsSync(pathOf(id, roots)))).toEqual([]);
    expect(listed.filter((id, at) => listed.indexOf(id) !== at)).toEqual([]);
    expect(Object.keys(UNCOVERED).filter((group) => !(GROUPS as readonly string[]).includes(group))).toEqual(
      [],
    );
  });

  it('name in their covers lists only components that exist', () => {
    expect(unknown).toEqual([]);
  });

  it('find the components there are: the kit, its icons and menus, the app’s', () => {
    const all = allComponents(roots);
    expect(all).toEqual(
      expect.arrayContaining(['src/Button.svelte', 'src/icons/Git.svelte', 'src/menu/MenuRow.svelte']),
    );
    expect(all.some((id) => id.startsWith('$lib/components/chat/'))).toBe(true);
    expect(all.some((id) => id.includes('/fixtures/') || id.endsWith('Harness.svelte'))).toBe(false);
  });
});
