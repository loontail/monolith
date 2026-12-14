// The columns of a table whose head resizes them (`ColumnHeads`). Each column has its width, the one
// it was dragged to or, until then, its own. A column may stand only in a table that has a room of
// its own for it (`from`): narrower, it is left out, dragged or not. A table may have one column that
// fills what the others leave: too narrow, it takes from the others, in their order of giving way,
// first down to what each keeps, then down to their least (one that may go goes then), before the one
// that fills goes under its own least, so that it never scrolls sideways. A table without one is as
// wide as its columns.
// What was dragged is kept per table as one record in a store, the webview's storage by default
// (never a setting, never sent anywhere); two views of one table share it.

/** One column. */
export interface ColumnSpec {
  readonly id: string;
  /** Px. */
  readonly min: number;
  readonly max: number;
  /** Px, until it is dragged; `prefer` changes it. Of the column that fills, its least. */
  readonly initial: number;
  /** It takes what the others leave; a table has one at most. */
  readonly fill?: boolean;
  /** Too narrow a table takes from the lowest first. */
  readonly give?: number;
  /**
   * Px: too narrow a table takes it down to this first, before any column goes or goes under what
   * it keeps, and gives it back first what a column that goes leaves over; then, in its turn, down
   * to its least. Without it a column gives in its turn only.
   */
  readonly keep?: number;
  /** Too narrow a table leaves it out (0 px) rather than keep it at its least. */
  readonly drop?: boolean;
  /**
   * Px: a table narrower than this leaves it out (0 px, no head, no edge), dragged or not, before
   * anything gives way; from this width on it stands.
   */
  readonly from?: number;
}

/**
 * The rules a ruled table (`ColumnHeads` `ruled`) carries on down its rows: one layer of 1 px lines
 * of the line's colour, each at a px from the list's left. The ground of its list (`--rules` on an
 * element with `data-ruled-rows`, theme.css; under glass over the pane's frost), or a layer under its
 * rows that leaves out the chosen ones, so that their band reads whole (the Git graph's).
 */
export function ruledGround(at: readonly number[]): string {
  if (at.length === 0) return 'none';
  const lines = at.map((x) => `transparent ${x}px, var(--line) ${x}px ${x + 1}px, transparent ${x + 1}px`);
  return `linear-gradient(to right, ${lines.join(', ')})`;
}

/** The record in the webview's storage. */
export const COLUMNS_KEY = 'monolith.columns';
/** Changes are written together this long after the last one. */
export const SAVE_MS = 300;
/** Tables kept at most; the ones dragged last stay. */
const MOST = 50;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Widths = Readonly<Record<string, number>>;
const NONE: Widths = Object.freeze({});

function own(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The widths that were dragged, of every table. */
export class ColumnStore {
  /** What this run changed, over what was read; null until it changes something. */
  #tables = $state.raw<Readonly<Record<string, Widths>> | null>(null);
  /**
   * What the storage had, read the first time a width is asked for. Not state: that is often from
   * inside a derived value, which may not change state.
   */
  #read: Readonly<Record<string, Widths>> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #store: () => Store | null;

  constructor(store: () => Store | null = own) {
    this.#store = store;
  }

  /** A table's dragged widths; the same record until they change. */
  of(table: string): Widths {
    return this.#all()[table] ?? NONE;
  }

  set(table: string, id: string, width: number): void {
    const { [table]: before = {}, ...rest } = this.#all();
    // The table dragged last goes last, so the first ones give way.
    const kept = Object.entries(rest).slice(-(MOST - 1));
    this.#change({ ...Object.fromEntries(kept), [table]: { ...before, [id]: width } });
  }

  /** Forgets a column's drag: it has its own width again. */
  clear(table: string, id: string): void {
    const all = this.#all();
    const widths = all[table];
    if (!widths || !(id in widths)) return;
    const left = Object.fromEntries(Object.entries(widths).filter(([key]) => key !== id));
    const rest = Object.fromEntries(Object.entries(all).filter(([key]) => key !== table));
    this.#change(Object.keys(left).length > 0 ? { ...rest, [table]: left } : rest);
  }

  /** Writes now what waits to be written. */
  flush(): void {
    if (this.#timer === null) return;
    clearTimeout(this.#timer);
    this.#timer = null;
    try {
      this.#store()?.setItem(COLUMNS_KEY, JSON.stringify({ v: 1, tables: this.#all() }));
    } catch {
      // A full or closed storage: the widths last for this run.
    }
  }

  #change(tables: Readonly<Record<string, Widths>>): void {
    this.#tables = tables;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), SAVE_MS);
  }

  #all(): Readonly<Record<string, Widths>> {
    return this.#tables ?? (this.#read ??= parse(this.#store()));
  }
}

/** The record in the storage; what cannot be read is nothing dragged. */
function parse(store: Store | null): Record<string, Widths> {
  let value: unknown;
  try {
    value = JSON.parse(store?.getItem(COLUMNS_KEY) ?? 'null');
  } catch {
    return {};
  }
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  if (record.v !== 1 || typeof record.tables !== 'object' || record.tables === null) return {};
  const tables: Record<string, Widths> = {};
  for (const [table, widths] of Object.entries(record.tables as Record<string, unknown>)) {
    if (typeof widths !== 'object' || widths === null) continue;
    const numbers = Object.entries(widths).filter(
      (e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]),
    );
    tables[table] = Object.fromEntries(numbers);
  }
  return tables;
}

/** The one of the app. */
export const columnStore = new ColumnStore();

// What the last moments dragged is written before the page goes.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => columnStore.flush());

const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)));
/** What a column keeps before it gives in its turn: without `keep`, all it has. */
const keeps = (spec: ColumnSpec) => (spec.keep === undefined ? Infinity : Math.max(spec.min, spec.keep));
/** The table is wide enough for the column to stand in it. */
const fits = (spec: ColumnSpec, room: number) => spec.from === undefined || room >= spec.from;

/** A view of a table: the widths its columns have in the room it has. */
export class ColumnWidths {
  /** Px the table has; 0 until it was laid out. */
  room = $state(0);
  #preferred = $state.raw<Widths>({});
  readonly #table: string;
  readonly #specs: readonly ColumnSpec[];
  /** The specs by id: a table of hundreds of columns asks for each one's. */
  readonly #byId: ReadonlyMap<string, ColumnSpec>;
  readonly #store: ColumnStore;

  constructor(table: string, specs: readonly ColumnSpec[], store: ColumnStore = columnStore) {
    this.#table = table;
    this.#specs = specs;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made once, never changed
    this.#byId = new Map(specs.map((s) => [s.id, s]));
    this.#store = store;
  }

  get specs(): readonly ColumnSpec[] {
    return this.#specs;
  }

  /** The width a column has until it is dragged, instead of its own (what its content takes). */
  prefer(id: string, width: number): void {
    if (this.#preferred[id] !== width) this.#preferred = { ...this.#preferred, [id]: width };
  }

  /** The width a column has until it is dragged. */
  initial(id: string): number {
    const spec = this.#spec(id);
    return spec ? clamp(this.#preferred[id] ?? spec.initial, spec.min, spec.max) : 0;
  }

  /**
   * The last widths worked out, with what they were of. Not state: a table of hundreds of columns
   * asks for each one's width, often from inside a derived value.
   */
  #laid: { dragged: Widths; preferred: Widths; room: number; widths: Widths } | null = null;

  /** Each column's width now. */
  get widths(): Widths {
    const dragged = this.#store.of(this.#table);
    const preferred = this.#preferred;
    const room = this.room;
    const laid = this.#laid;
    if (laid && laid.dragged === dragged && laid.preferred === preferred && laid.room === room) {
      return laid.widths;
    }
    const widths = this.#lay(dragged, room);
    this.#laid = { dragged, preferred, room, widths };
    return widths;
  }

  #lay(dragged: Widths, room: number): Widths {
    const out: Record<string, number> = {};
    let fill: ColumnSpec | undefined;
    for (const spec of this.#specs) {
      if (spec.fill) fill = spec;
      else if (!fits(spec, room)) out[spec.id] = 0;
      else out[spec.id] = clamp(dragged[spec.id] ?? this.initial(spec.id), spec.min, spec.max);
    }
    if (!fill) return out;
    const fixed = () => Object.values(out).reduce((a, b) => a + b, 0);
    if (room <= 0) {
      out[fill.id] = fill.min;
      return out;
    }
    let short = fill.min - (room - fixed());
    const giving = this.#specs
      .filter((s) => !s.fill && fits(s, room))
      .sort((a, b) => (a.give ?? 0) - (b.give ?? 0));
    // First each down to what it keeps, then each down to its least, or out.
    const gave: [ColumnSpec, number][] = [];
    for (const spec of giving) {
      if (short <= 0) break;
      const width = out[spec.id] ?? 0;
      const taken = Math.min(short, Math.max(0, width - keeps(spec)));
      out[spec.id] = width - taken;
      short -= taken;
      if (taken > 0) gave.push([spec, taken]);
    }
    for (const spec of giving) {
      if (short <= 0) break;
      const width = out[spec.id] ?? 0;
      const taken = spec.drop && short > width - spec.min ? width : Math.min(short, width - spec.min);
      out[spec.id] = width - taken;
      short -= taken;
    }
    // A column that went left more than was short: the ones that gave down to what they keep have
    // it back first, the last of them first.
    for (const [spec, taken] of gave.reverse()) {
      if (short >= 0) break;
      const back = Math.min(-short, taken);
      out[spec.id] = (out[spec.id] ?? 0) + back;
      short += back;
    }
    out[fill.id] = Math.max(0, room - fixed());
    return out;
  }

  width(id: string): number {
    return this.widths[id] ?? 0;
  }

  /** The widest a column may be dragged to: the one that fills, if any, keeps its least. */
  most(id: string): number {
    const spec = this.#spec(id);
    if (!spec) return 0;
    if (this.room <= 0 || !this.#specs.some((s) => s.fill)) return spec.max;
    const widths = this.widths;
    const others = this.#specs
      .filter((s) => s.id !== id && !s.fill)
      .reduce((sum, s) => sum + (widths[s.id] ?? 0), 0);
    const fill = this.#specs.find((s) => s.fill)?.min ?? 0;
    return Math.max(widths[id] ?? spec.min, Math.min(spec.max, this.room - others - fill));
  }

  /**
   * The column the edge after the `i`th of the columns shown (`ids`) sizes, and whether it stands
   * after the edge (`reverse`): before the column that fills, the one before the edge; from it on,
   * the one after the edge. Either way the dragged edge follows the pointer, and the column that fills
   * takes what it gives or leaves: dragging the edge before the last column moves that edge, never
   * another one. Without a column that fills, the one before. None after the last.
   */
  edge(ids: readonly string[], i: number): { id: string; reverse: boolean } | null {
    const here = ids[i];
    const next = ids[i + 1];
    if (here === undefined || next === undefined) return null;
    const fill = ids.findIndex((id) => this.#spec(id)?.fill);
    if (fill < 0 || i < fill) return { id: here, reverse: false };
    return this.#spec(next)?.fill ? null : { id: next, reverse: true };
  }

  /** A column was dragged. */
  set(id: string, width: number): void {
    const spec = this.#spec(id);
    if (!spec || spec.fill) return;
    this.#store.set(this.#table, id, clamp(width, spec.min, spec.max));
  }

  /** A column's drag is forgotten: it has its own width again, as its content changes it. */
  reset(id: string): void {
    this.#store.clear(this.#table, id);
  }

  /** The widths as the CSS variables `--col-<id>` the rows read. */
  get style(): string {
    return Object.entries(this.widths)
      .map(([id, width]) => `--col-${id}: ${width}px`)
      .join('; ');
  }

  #spec(id: string): ColumnSpec | undefined {
    return this.#byId.get(id);
  }
}
