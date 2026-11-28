// A table's head (ColumnHeads) over its columns (ColumnWidths): it draws the widths that were kept,
// read from inside the values derived of them.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ColumnHeads } from '.';
import { COLUMNS_KEY, ColumnStore, ColumnWidths, type ColumnSpec } from './columns.svelte';

const SPECS: readonly ColumnSpec[] = [
  { id: 'refs', min: 50, max: 300, initial: 120 },
  { id: 'graph', min: 40, max: 600, initial: 80 },
  { id: 'message', min: 200, max: 1e5, initial: 200, fill: true },
];

let mounted: Record<string, unknown>[] = [];
afterEach(async () => {
  for (const component of mounted) await unmount(component);
  mounted = [];
  document.body.innerHTML = '';
});

function heads(columns: ColumnWidths): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  const props = {
    columns,
    heads: SPECS.map((s) => ({ id: s.id, label: s.id })),
  };
  mounted.push(mount(ColumnHeads as unknown as Component<Record<string, unknown>>, { target, props }));
  flushSync();
  return target;
}

const width = (root: HTMLElement, id: string) =>
  root.querySelector<HTMLElement>(`[data-column="${id}"]`)?.style.width;

describe('ColumnHeads', () => {
  it('draws the widths that were kept, first read while it draws', () => {
    const kept = JSON.stringify({ v: 1, tables: { t: { refs: 100 } } });
    const store = new ColumnStore(() => ({
      getItem: (key) => (key === COLUMNS_KEY ? kept : null),
      setItem: () => {},
    }));
    const columns = new ColumnWidths('t', SPECS, store);
    expect(width(heads(columns), 'refs')).toBe('100px');
  });
});
