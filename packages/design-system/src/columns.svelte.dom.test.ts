// A table's head (ColumnHeads) over its columns (ColumnWidths): it draws the widths that were kept,
// read from inside the values derived of them, and a double click on a line forgets the drag, so that
// the column follows its content again; ruled, its lines and a rule after every column but the last.
// The edges over a table's rows (ColumnEdges) take the keys, or leave them to a head row's.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ColumnEdges, ColumnHeads } from '.';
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

function heads(
  columns: ColumnWidths,
  component: unknown = ColumnHeads,
  more: Record<string, unknown> = {},
  specs: readonly ColumnSpec[] = SPECS,
): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  const props = {
    columns,
    heads: specs.map((s) => ({ id: s.id, label: s.id, class: s.id === 'when' ? 'justify-end' : 'px-2' })),
    ...more,
  };
  mounted.push(mount(component as Component<Record<string, unknown>>, { target, props }));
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

  it('forgets a drag on a double click: the column has its content’s width again', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    columns.room = 1000;
    columns.prefer('graph', 90);
    const root = heads(columns);
    columns.set('graph', 300);
    flushSync();
    expect(width(root, 'graph')).toBe('300px');
    root
      .querySelector('[data-column-resize="graph"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(width(root, 'graph')).toBe('90px');
    // Another repository's lanes: the column follows them.
    columns.prefer('graph', 200);
    flushSync();
    expect(width(root, 'graph')).toBe('200px');
  });
});

describe('ColumnHeads ruled', () => {
  const TABLE: readonly ColumnSpec[] = [
    ...SPECS,
    { id: 'author', min: 80, max: 200, initial: 120, drop: true, from: 1200 },
    { id: 'when', min: 40, max: 120, initial: 60, drop: true },
  ];

  it('draws its lines and a rule after every column it shows but the last; each name stands as its cells', () => {
    const columns = new ColumnWidths('t', TABLE, new ColumnStore(() => null));
    columns.room = 1000;
    const root = heads(columns, ColumnHeads, { ruled: true }, TABLE);
    const row = root.querySelector<HTMLElement>('[data-column-heads]');
    expect(row?.hasAttribute('data-ruled')).toBe(true);
    expect(row?.className).toContain('ruled');
    expect(row?.className).toContain('h-7');
    expect(row?.className).not.toContain('border-b');
    // Who is left out under 1200: no head, no rule, no edge of its own.
    const cells = [...root.querySelectorAll<HTMLElement>('[data-column]')];
    expect(cells.map((c) => c.dataset.column)).toEqual(['refs', 'graph', 'message', 'when']);
    expect(cells.map((c) => c.classList.contains('rule'))).toEqual([true, true, true, false]);
    // The edge after the message sizes when, the next column it shows; none after the last.
    const sized = () =>
      [...root.querySelectorAll<HTMLElement>('[data-column-resize]')].map((e) => e.dataset.columnResize);
    expect(sized()).toEqual(['refs', 'graph', 'when']);
    // When's name stands at its right, as its cells do; the rest at their left.
    expect(cells.at(-1)?.className).toContain('justify-end');
    expect(cells[2]?.className).toContain('px-2');
    columns.room = 1200;
    flushSync();
    const wide = [...root.querySelectorAll<HTMLElement>('[data-column]')];
    expect(wide.map((c) => c.dataset.column)).toEqual(['refs', 'graph', 'message', 'author', 'when']);
    expect(wide.map((c) => c.classList.contains('rule'))).toEqual([true, true, true, true, false]);
    // After the message each edge sizes the column after it: the one before when, when.
    expect(sized()).toEqual(['refs', 'graph', 'author', 'when']);
  });

  it('moves the edge it drags with the pointer, the one before the last column too; the message takes the rest', () => {
    const columns = new ColumnWidths('t', TABLE, new ColumnStore(() => null));
    columns.room = 1200;
    const root = heads(columns, ColumnHeads, { ruled: true }, TABLE);
    /** Each edge, px from the table's left. */
    const edges = () => {
      let x = 0;
      return ['refs', 'graph', 'message', 'author'].map((id) => (x += columns.width(id)));
    };
    const drag = (id: string, from: number, by: number) => {
      const edge = root.querySelectorAll<HTMLElement>(`[data-column-resize="${id}"]`)[0];
      if (!edge) throw new Error(`no edge sizes ${id}`);
      edge.setPointerCapture = () => {};
      const at = (type: string, x: number) =>
        edge.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, pointerId: 1 }));
      at('pointerdown', from);
      at('pointermove', from + by / 2);
      at('pointermove', from + by);
      at('pointerup', from + by);
      flushSync();
    };
    expect(edges()).toEqual([120, 200, 1020, 1140]);
    // Between Author and When, 30 px to the left: that edge is 30 px to the left, Author as wide.
    drag('when', 1140, -30);
    expect(edges()).toEqual([120, 200, 990, 1110]);
    expect([columns.width('author'), columns.width('when')]).toEqual([120, 90]);
    // Between Message and Author, 30 px to the right: that edge alone moves.
    drag('author', 990, 30);
    expect(edges()).toEqual([120, 200, 1020, 1110]);
    // Between the first two, 20 px to the right: that edge, and the message gives the room.
    drag('refs', 120, 20);
    expect(edges()).toEqual([140, 220, 1020, 1110]);
  });

  it('is plain without it: no lines but its foot, no rules', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    columns.room = 1000;
    const root = heads(columns);
    const row = root.querySelector<HTMLElement>('[data-column-heads]');
    expect(row?.hasAttribute('data-ruled')).toBe(false);
    expect(row?.className).toContain('border-b');
    expect(root.querySelectorAll('.rule')).toHaveLength(0);
  });
});

describe('ColumnEdges', () => {
  it('lays edges over the list that take no click but their own, as wide as the head would', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    columns.room = 1000;
    const root = heads(columns, ColumnEdges);
    const layer = root.querySelector<HTMLElement>('[data-column-edges]');
    expect(layer?.classList.contains('pointer-events-none')).toBe(true);
    expect(root.querySelector('[data-column-heads]')).toBeNull();
    // An edge after each column that is sized, none after the one that fills.
    const edges = [...root.querySelectorAll<HTMLElement>('[data-column-resize]')];
    expect(edges.map((e) => e.dataset.columnResize)).toEqual(['refs', 'graph']);
    for (const edge of edges) {
      expect([...edge.classList]).toEqual(expect.arrayContaining(['pointer-events-auto', 'w-[3px]']));
      expect(edge.getAttribute('role')).toBe('separator');
    }
    expect(width(root, 'refs')).toBe('120px');
    // Each takes the keys, one Tab stop each.
    expect(edges.map((e) => e.tabIndex)).toEqual([0, 0]);
  });

  it('leave the keys to a head row’s edges: the pointer’s only', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    columns.room = 1000;
    const root = heads(columns, ColumnEdges, { keys: false });
    const edges = [...root.querySelectorAll<HTMLElement>('[data-column-resize]')];
    expect(edges.map((e) => e.getAttribute('tabindex'))).toEqual(['-1', '-1']);
  });

  it('moves with the keys, and forgets a drag on a double click', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    columns.room = 1000;
    columns.prefer('graph', 90);
    const root = heads(columns, ColumnEdges);
    const edge = root.querySelector<HTMLElement>('[data-column-resize="graph"]');
    edge?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    expect(width(root, 'graph')).toBe('106px');
    edge?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(width(root, 'graph')).toBe('90px');
  });
});
