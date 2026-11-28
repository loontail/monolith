// The columns of a table whose head resizes them (`ColumnHeads`). One column fills what the others
// leave; each other one has its width, the one it was dragged to or, until then, its own. Too narrow
// a table takes from the others, in their order of giving way, down to their least (one that may go
// goes then), before the one that fills goes under its own least: a table never scrolls sideways. What was dragged is kept per
// table in the webview's storage as one record (never a setting, never sent anywhere); two views of
// one table share it.

/** One column. */
export interface ColumnSpec {
  readonly id: string;
  /** Px. */
  readonly min: number;
  readonly max: number;
  /** Px, until it is dragged; `prefer` changes it. Of the column that fills, its least. */
  readonly initial: number;
  /** It takes what the others leave; a table has one. */
  readonly fill?: boolean;
  /** Too narrow a table takes from the lowest first. */
  readonly give?: number;
  /** Too narrow a table leaves it out (0 px) rather than keep it at its least. */
  readonly drop?: boolean;
}

/** The record in the webview's storage. */
export const COLUMNS_KEY = 'monolith.columns';
/** Changes are written together this long after the last one. */
export const SAVE_MS = 300;
/** Tables kept at most; the ones dragged last stay. */
const MOST = 50;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Widths = Readonly<Record<string, number>>;

function own(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The widths that were dragged, of every table. */
export class ColumnStore {
  #tables = $state.raw<Readonly<Record<string, Widths>>>({});
  #loaded = false;
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #store: () => Store | null;

  constructor(store: () => Store | null = own) {
    this.#store = store;
  }

  /** A table's dragged widths. */
  of(table: string): Widths {
    this.#load();
    return this.#tables[table] ?? {};
  }

  set(table: string, id: string, width: number): void {
    this.#load();
    const { [table]: before = {}, ...rest } = this.#tables;
    // The table dragged last goes last, so the first ones give way.
    const kept = Object.entries(rest).slice(-(MOST - 1));
    this.#tables = { ...Object.fromEntries(kept), [table]: { ...before, [id]: width } };
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), SAVE_MS);
  }

  /** Writes now what waits to be written. */
  flush(): void {
    if (this.#timer === null) return;
    clearTimeout(this.#timer);
    this.#timer = null;
    try {
      this.#store()?.setItem(COLUMNS_KEY, JSON.stringify({ v: 1, tables: this.#tables }));
    } catch {
      // A full or closed storage: the widths last for this run.
    }
  }

  #load(): void {
    if (this.#loaded) return;
    this.#loaded = true;
    try {
      const value: unknown = JSON.parse(this.#store()?.getItem(COLUMNS_KEY) ?? 'null');
      const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
      if (record.v !== 1 || typeof record.tables !== 'object' || record.tables === null) return;
      const tables: Record<string, Widths> = {};
      for (const [table, widths] of Object.entries(record.tables as Record<string, unknown>)) {
        if (typeof widths !== 'object' || widths === null) continue;
        const numbers = Object.entries(widths).filter(
          (e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]),
        );
        tables[table] = Object.fromEntries(numbers);
      }
      this.#tables = tables;
    } catch {
      // Unreadable: nothing was dragged.
    }
  }
}

/** The one of the app. */
export const columnStore = new ColumnStore();

const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)));

/** A view of a table: the widths its columns have in the room it has. */
export class ColumnWidths {
  /** Px the table has; 0 until it was laid out. */
  room = $state(0);
  #preferred = $state.raw<Widths>({});
  readonly #table: string;
  readonly #specs: readonly ColumnSpec[];
  readonly #store: ColumnStore;

  constructor(table: string, specs: readonly ColumnSpec[], store: ColumnStore = columnStore) {
    this.#table = table;
    this.#specs = specs;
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

  /** Each column's width now. */
  get widths(): Widths {
    const dragged = this.#store.of(this.#table);
    const out: Record<string, number> = {};
    let fill: ColumnSpec | undefined;
    for (const spec of this.#specs) {
      if (spec.fill) fill = spec;
      else out[spec.id] = clamp(dragged[spec.id] ?? this.initial(spec.id), spec.min, spec.max);
    }
    if (!fill) return out;
    const fixed = () => Object.values(out).reduce((a, b) => a + b, 0);
    if (this.room <= 0) {
      out[fill.id] = fill.min;
      return out;
    }
    let short = fill.min - (this.room - fixed());
    const giving = this.#specs.filter((s) => !s.fill).sort((a, b) => (a.give ?? 0) - (b.give ?? 0));
    for (const spec of giving) {
      if (short <= 0) break;
      const width = out[spec.id] ?? 0;
      const taken = spec.drop && short > width - spec.min ? width : Math.min(short, width - spec.min);
      out[spec.id] = width - taken;
      short -= taken;
    }
    out[fill.id] = Math.max(0, this.room - fixed());
    return out;
  }

  width(id: string): number {
    return this.widths[id] ?? 0;
  }

  /** The widest a column may be dragged to: the one that fills keeps its least. */
  most(id: string): number {
    const spec = this.#spec(id);
    if (!spec) return 0;
    if (this.room <= 0) return spec.max;
    const widths = this.widths;
    const others = this.#specs
      .filter((s) => s.id !== id && !s.fill)
      .reduce((sum, s) => sum + (widths[s.id] ?? 0), 0);
    const fill = this.#specs.find((s) => s.fill)?.min ?? 0;
    return Math.max(widths[id] ?? spec.min, Math.min(spec.max, this.room - others - fill));
  }

  /** A column was dragged. */
  set(id: string, width: number): void {
    const spec = this.#spec(id);
    if (!spec || spec.fill) return;
    this.#store.set(this.#table, id, clamp(width, spec.min, spec.max));
  }

  /** The widths as the CSS variables `--col-<id>` the rows read. */
  get style(): string {
    return Object.entries(this.widths)
      .map(([id, width]) => `--col-${id}: ${width}px`)
      .join('; ');
  }

  #spec(id: string): ColumnSpec | undefined {
    return this.#specs.find((s) => s.id === id);
  }
}
