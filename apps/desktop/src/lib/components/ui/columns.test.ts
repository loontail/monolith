// The columns a table's head resizes (ColumnWidths): their widths in the room the table has, what
// stands only in a table wide enough for it, what gives way when it is too narrow, how far a column
// may be dragged, and that what was dragged is kept per table, shared by two views of one, written
// once a moment after the last change, and forgotten on a double click.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { COLUMNS_KEY, ColumnStore, ColumnWidths, SAVE_MS, type ColumnSpec } from './columns.svelte';

const SPECS: readonly ColumnSpec[] = [
  { id: 'refs', min: 50, max: 300, initial: 120, give: 2 },
  { id: 'graph', min: 40, max: 600, initial: 80, give: 0 },
  { id: 'message', min: 200, max: 1e5, initial: 200, fill: true },
  { id: 'when', min: 40, max: 120, initial: 60, give: 1, drop: true },
];

function memory(initial: string | null = null) {
  const items = new Map<string, string>();
  if (initial !== null) items.set(COLUMNS_KEY, initial);
  const store = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void items.set(key, value)),
  };
  return { store, items };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the columns of a table', () => {
  it('have their own widths, and the one that fills takes the rest', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => memory().store));
    columns.room = 1000;
    expect(columns.widths).toEqual({ refs: 120, graph: 80, when: 60, message: 740 });
    expect(columns.style).toBe(
      '--col-refs: 120px; --col-graph: 80px; --col-when: 60px; --col-message: 740px',
    );
    // What the content takes, until it is dragged, within its limits.
    columns.prefer('graph', 2000);
    expect(columns.width('graph')).toBe(600);
  });

  it('give way in their order when the table is too narrow, one that may go going', () => {
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => memory().store));
    columns.room = 430;
    // 430 - 120 - 80 - 60 = 170: the graph gives 30.
    expect(columns.widths).toEqual({ refs: 120, graph: 50, when: 60, message: 200 });
    columns.room = 380;
    // The graph is at its least, so when goes before the names give.
    expect(columns.widths).toEqual({ refs: 120, graph: 40, when: 0, message: 220 });
    columns.room = 100;
    expect(columns.widths).toEqual({ refs: 50, graph: 40, when: 0, message: 10 });
  });

  it('give first down to what they keep, then in their order down to their least', () => {
    const specs: readonly ColumnSpec[] = [
      { id: 'refs', min: 50, max: 300, initial: 140, give: 2, keep: 110 },
      { id: 'graph', min: 40, max: 600, initial: 200, give: 1 },
      { id: 'message', min: 200, max: 1e5, initial: 200, fill: true },
      { id: 'when', min: 60, max: 120, initial: 60, give: 0, drop: true },
    ];
    const columns = new ColumnWidths('t', specs, new ColumnStore(() => memory().store));
    // 4 px short: the names give them, nothing goes.
    columns.room = 596;
    expect(columns.widths).toEqual({ refs: 136, graph: 200, when: 60, message: 200 });
    // Short of more than the names keep: when goes whole, then the graph gives.
    columns.room = 500;
    expect(columns.widths).toEqual({ refs: 110, graph: 190, when: 0, message: 200 });
    // When gone leaves more than was short: the names have it back.
    columns.room = 560;
    expect(columns.widths).toEqual({ refs: 140, graph: 200, when: 0, message: 220 });
    columns.room = 530;
    expect(columns.widths).toEqual({ refs: 130, graph: 200, when: 0, message: 200 });
    // The graph at its least, the names give the rest.
    columns.room = 330;
    expect(columns.widths).toEqual({ refs: 90, graph: 40, when: 0, message: 200 });
    // When is its own width or none, never between.
    for (let room = 300; room <= 700; room += 1) {
      columns.room = room;
      expect([0, 60], String(room)).toContain(columns.width('when'));
    }
    // Dragged narrower than it keeps, a column has what it was dragged to.
    columns.set('refs', 80);
    columns.room = 596;
    expect(columns.widths).toEqual({ refs: 80, graph: 200, when: 60, message: 256 });
  });

  it('leave a column out under the width it stands from, dragged or not, before any gives way', () => {
    const specs: readonly ColumnSpec[] = [
      { id: 'refs', min: 50, max: 300, initial: 140, give: 2, keep: 110 },
      { id: 'message', min: 200, max: 1e5, initial: 200, fill: true },
      { id: 'author', min: 80, max: 200, initial: 120, give: 0, drop: true, from: 500 },
    ];
    const columns = new ColumnWidths('t', specs, new ColumnStore(() => memory().store));
    // Not laid out yet: out.
    expect(columns.width('author')).toBe(0);
    columns.room = 499;
    expect(columns.widths).toEqual({ refs: 140, author: 0, message: 359 });
    // From its width on it stands; then it gives way in its turn as ever.
    columns.room = 500;
    expect(columns.widths).toEqual({ refs: 140, author: 120, message: 240 });
    columns.room = 600;
    columns.set('author', 180);
    expect(columns.widths).toEqual({ refs: 140, author: 180, message: 280 });
    columns.room = 500;
    expect(columns.widths).toEqual({ refs: 120, author: 180, message: 200 });
    // Dragged, it is left out all the same, and has its drag back once there is the room.
    columns.room = 480;
    expect(columns.widths).toEqual({ refs: 140, author: 0, message: 340 });
    columns.room = 900;
    expect(columns.width('author')).toBe(180);
  });

  it('leave a column the room the others leave at their widths, or once they give what they keep', () => {
    const specs: readonly ColumnSpec[] = [
      { id: 'refs', min: 50, max: 300, initial: 140, give: 2, keep: 110 },
      { id: 'graph', min: 40, max: 600, initial: 200, give: 1 },
      { id: 'message', min: 200, max: 1e5, initial: 200, fill: true },
      { id: 'when', min: 60, max: 120, initial: 60, give: 0, drop: true },
    ];
    const columns = new ColumnWidths('t', specs, new ColumnStore(() => memory().store));
    expect([columns.spare('graph'), columns.spare('graph', true)]).toEqual([0, 0]);
    columns.room = 748;
    // The names at their width, or down to what they keep; when; the message's least.
    expect(columns.spare('graph')).toBe(748 - 140 - 60 - 200);
    expect(columns.spare('graph', true)).toBe(748 - 110 - 60 - 200);
    // What it prefers itself does not count; a drag of another does.
    columns.prefer('graph', 300);
    expect(columns.spare('graph', true)).toBe(378);
    columns.set('refs', 90);
    expect([columns.spare('graph'), columns.spare('graph', true)]).toEqual([398, 398]);
    expect(columns.spare('refs')).toBe(748 - 300 - 60 - 200);
    columns.room = 500;
    expect(columns.spare('refs')).toBe(0);
  });

  it('are dragged as far as the one that fills keeps its least, and the drag is kept', () => {
    vi.useFakeTimers();
    const { store, items } = memory();
    const shared = new ColumnStore(() => store);
    const columns = new ColumnWidths('git', SPECS, shared);
    columns.room = 1000;
    expect(columns.most('graph')).toBe(600);
    columns.room = 600;
    expect(columns.most('graph')).toBe(220);
    columns.set('graph', 150);
    columns.set('graph', 160);
    columns.set('message', 10);
    // Another view of the same table has it at once; nothing is written yet.
    const other = new ColumnWidths('git', SPECS, shared);
    other.room = 900;
    expect(other.width('graph')).toBe(160);
    expect(store.setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SAVE_MS);
    expect(store.setItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(items.get(COLUMNS_KEY) ?? '')).toEqual({ v: 1, tables: { git: { graph: 160 } } });
    // The next start reads it.
    const again = new ColumnWidths('git', SPECS, new ColumnStore(() => store));
    expect(again.width('graph')).toBe(160);
  });

  it('read what cannot be read as nothing dragged', () => {
    for (const raw of ['{', '{"v":2,"tables":{"t":{"refs":200}}}', '{"v":1,"tables":{"t":{"refs":"x"}}}']) {
      const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => memory(raw).store));
      columns.room = 1000;
      expect(columns.width('refs')).toBe(120);
    }
    const none = new ColumnWidths('t', SPECS, new ColumnStore(() => null));
    none.set('refs', 200);
    expect(none.width('refs')).toBe(200);
  });

  it('forget a drag, and have their own width again as their content changes it', () => {
    vi.useFakeTimers();
    const { store, items } = memory('{"v":1,"tables":{"t":{"refs":100},"u":{"refs":90}}}');
    const columns = new ColumnWidths('t', SPECS, new ColumnStore(() => store));
    columns.room = 1000;
    columns.prefer('graph', 100);
    columns.set('graph', 300);
    expect(columns.width('graph')).toBe(300);
    columns.reset('graph');
    expect(columns.width('graph')).toBe(100);
    columns.prefer('graph', 240);
    expect(columns.width('graph')).toBe(240);
    columns.reset('refs');
    columns.reset('when');
    vi.advanceTimersByTime(SAVE_MS);
    expect(JSON.parse(items.get(COLUMNS_KEY) ?? '')).toEqual({ v: 1, tables: { u: { refs: 90 } } });
  });

  it('without one that fills are as wide as their own, however narrow the table', () => {
    const specs: readonly ColumnSpec[] = [
      { id: 'a', min: 30, max: 500, initial: 100 },
      { id: 'b', min: 30, max: 500, initial: 200 },
    ];
    const columns = new ColumnWidths('grid', specs, new ColumnStore(() => null));
    columns.room = 150;
    expect(columns.widths).toEqual({ a: 100, b: 200 });
    expect(columns.most('a')).toBe(500);
    columns.set('a', 450);
    expect(columns.width('a')).toBe(450);
  });

  it('of a wide sheet are laid out once for all, not once for each column asked for', () => {
    let read = 0;
    const specs: ColumnSpec[] = Array.from({ length: 512 }, (_, c) => ({
      id: String(c),
      min: 32,
      max: 1600,
      get initial() {
        read += 1;
        return 80;
      },
    }));
    const columns = new ColumnWidths('sheet', specs, new ColumnStore(() => null));
    const each = () => specs.map((s) => columns.width(s.id) + columns.initial(s.id));
    expect(each().every((w) => w === 160)).toBe(true);
    // One layout reads each column's own width once, and each `initial` once more.
    expect(read).toBe(2 * 512);
    read = 0;
    columns.set('7', 200);
    expect(each()[7]).toBe(280);
    // Laid out once again; the dragged one's own width is not needed for it.
    expect(read).toBe(2 * 512 - 1);
  });
});
