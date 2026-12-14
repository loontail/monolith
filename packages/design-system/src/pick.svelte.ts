// What a pick list and its field share: which row is highlighted, the keys
// that move it, and what a screen reader hears. The field may stand outside the list (the
// composer, the browser's address): it takes `{@attach control.field}` of a control that is handed
// to `PickList.Root`.

import { getContext, setContext, untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';
import { SvelteMap } from 'svelte/reactivity';
import { isHeld } from './press';

export interface PickOptions {
  /** `none`: no row is highlighted until an arrow asks for one, Enter stays the field's. */
  highlight?: 'first' | 'none';
  /** Tab runs the highlighted row (the composer's `/` and `@` lists). */
  tab?: boolean;
}

/** How many rows a page key moves by. */
const PAGE = 8;
/** How many rows stand over the current one when a list opens on it. */
const AMID = 3;

let lists = 0;

export class PickControl {
  readonly listId: string;
  highlight: 'first' | 'none';
  readonly #tab: boolean;

  /** The value of the highlighted row. */
  #active = $state<string | null>(null);
  /** The ids of the rows' elements, by value. */
  readonly #ids = new SvelteMap<string, string>();
  #count = $state(0);
  #loading = $state(0);
  #fields = $state(0);
  #list = $state.raw<HTMLElement | null>(null);
  /** The user chose a row since the text changed. */
  #moved = false;
  /** The row that is the choice now, lit in place of the first while the user chose none. */
  current: () => string | null = () => null;

  constructor(options: PickOptions = {}) {
    this.listId = `pick-${++lists}`;
    this.highlight = options.highlight ?? 'first';
    this.#tab = options.tab ?? false;
  }

  get active(): string | null {
    return this.#active;
  }

  /** The element the field points a screen reader at. */
  get activeId(): string | undefined {
    return this.#active === null ? undefined : this.#ids.get(this.#active);
  }

  /** The list is on screen. */
  get open(): boolean {
    return this.#list !== null;
  }

  /** How many rows there are; 0 while nothing matches. The row that adds is none of them. */
  get count(): number {
    return this.#count;
  }

  /** There is a row to pick, also one that adds. */
  get hasRows(): boolean {
    return this.#ids.size > 0;
  }

  get loading(): boolean {
    return this.#loading > 0;
  }

  get hasField(): boolean {
    return this.#fields > 0;
  }

  /** The list's element, while it is mounted. */
  readonly mount: Attachment<HTMLElement> = (list) => {
    this.#list = list;
    const changes = new MutationObserver(() => this.settle());
    changes.observe(list, {
      childList: true,
      subtree: true,
      // A row may become another one in its place, or one that cannot be picked.
      attributes: true,
      attributeFilter: ['data-value', 'aria-disabled'],
    });
    this.typed();
    return () => {
      changes.disconnect();
      if (untrack(() => this.#list) === list) this.#list = null;
    };
  };

  /** A row, while it is mounted. */
  add(value: string, id: string, counts = true): () => void {
    const by = counts ? 1 : 0;
    this.#ids.set(value, id);
    untrack(() => (this.#count += by));
    return () => {
      untrack(() => {
        if (this.#ids.get(value) === id) this.#ids.delete(value);
        this.#count -= by;
      });
    };
  }

  /** A row that says more is on its way, while it is mounted. */
  wait(): () => void {
    untrack(() => this.#loading++);
    return () => untrack(() => this.#loading--);
  }

  /** A field of the list, while it is mounted: without one the list takes the focus. */
  own(): () => void {
    untrack(() => this.#fields++);
    return () => untrack(() => this.#fields--);
  }

  /** The text changed: the first row (or the current one) again, in sight. */
  typed(): void {
    this.#moved = false;
    this.settle(true);
  }

  /**
   * The rows changed: keep the user's row while it is there, else the current one (`current`) or the
   * first. A row that stays is brought into sight again only for new text (`reveal`): a list scrolled
   * away from it, whose rows grow as its end comes near, stays where it was scrolled.
   */
  settle(reveal = false): void {
    untrack(() => {
      const rows = this.#rows();
      if (this.#moved && rows.some((r) => r.dataset.value === this.#active)) return;
      this.#moved = false;
      const now = this.current();
      const first =
        this.highlight === 'first' ? (rows.find((r) => r.dataset.value === now) ?? rows[0]) : undefined;
      const next = first?.dataset.value ?? null;
      const other = next !== this.#active;
      this.#active = next;
      if (first && (reveal || other)) this.#reveal(first, rows, next === now);
    });
  }

  /** The pointer moved over a row. Where Enter belongs to the field, only keys highlight. */
  point(value: string): void {
    if (this.highlight === 'none') return;
    this.#moved = true;
    this.#active = value;
  }

  /** Highlights the first row (a search that asks for its engine first). */
  first(): void {
    this.#go(0);
  }

  /** Whether the key was the list's; it is not the field's then. */
  key(e: KeyboardEvent): boolean {
    if (!this.open || e.isComposing || e.keyCode === 229) return false;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
    // The Enter that opened the list is still down: it does not go on to take a row.
    const held = e.key === 'Enter' && isHeld(e);
    if (!held && !this.#run(e.key)) return false;
    e.preventDefault();
    return true;
  }

  /**
   * Makes a field outside the list its field: it keeps the focus, hands over the keys and says the
   * highlighted row.
   */
  readonly field: Attachment<HTMLElement> = (el) => {
    const keydown = (e: KeyboardEvent) => {
      if (this.key(e)) e.stopImmediatePropagation();
    };
    el.addEventListener('keydown', keydown);
    const disown = this.own();
    $effect(() => {
      for (const [name, value] of Object.entries(this.aria)) {
        if (value === undefined) el.removeAttribute(name);
        else el.setAttribute(name, value);
      }
    });
    return () => {
      el.removeEventListener('keydown', keydown);
      disown();
      for (const name of Object.keys(untrack(() => this.aria))) el.removeAttribute(name);
    };
  };

  /** What the field says of the list. */
  get aria() {
    return {
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-expanded': this.open ? 'true' : 'false',
      'aria-controls': this.open ? this.listId : undefined,
      'aria-activedescendant': this.open ? this.activeId : undefined,
    } as const;
  }

  #run(key: string): boolean {
    const rows = this.#rows();
    const at = rows.findIndex((r) => r.dataset.value === this.#active);
    const last = rows.length - 1;
    switch (key) {
      case 'ArrowDown':
        return this.#go(at >= last ? 0 : at + 1);
      case 'ArrowUp':
        return this.#go(at <= 0 ? last : at - 1);
      case 'PageDown':
        return this.#go(Math.min(last, at + PAGE));
      case 'PageUp':
        return this.#go(Math.max(0, at - PAGE));
      // Where no row is highlighted at first they are the caret's.
      case 'Home':
        return this.highlight === 'first' && this.#go(0);
      case 'End':
        return this.highlight === 'first' && this.#go(last);
      case 'Tab':
        return this.#tab && this.#take(rows[at]);
      case 'Enter':
        return this.#take(rows[at]);
      default:
        return false;
    }
  }

  #take(row: HTMLElement | undefined): boolean {
    row?.click();
    return row !== undefined;
  }

  /** Highlights the row at `index`; in an empty list the key is the field's. */
  #go(index: number): boolean {
    const rows = this.#rows();
    const row = rows[index];
    if (!row) return false;
    this.#moved = true;
    this.#active = row.dataset.value ?? null;
    this.#reveal(row, rows);
    return true;
  }

  /** The rows that can be picked, in the order they stand. */
  #rows(): HTMLElement[] {
    const list = untrack(() => this.#list);
    return list ? [...list.querySelectorAll<HTMLElement>('[data-pick-row]:not([aria-disabled="true"])')] : [];
  }

  /**
   * Brings a row into sight. The current one (`amid`) stands under some of the rows before it, the
   * list's top at the top of one of them, so that the list still ends at a row's foot.
   */
  #reveal(row: HTMLElement, rows: HTMLElement[], amid = false): void {
    // The list, or the part of it that scrolls where its rows that add stand under it.
    const mounted = untrack(() => this.#list);
    const list = mounted?.querySelector<HTMLElement>('[data-pick-scroll]') ?? mounted;
    const top = amid ? (rows[Math.max(0, rows.indexOf(row) - AMID)] ?? row) : row;
    // The label over the first row belongs to it.
    if (top === rows[0]) list?.scrollTo?.({ top: 0 });
    else if (amid) list?.scrollTo?.({ top: top.offsetTop });
    else row.scrollIntoView?.({ block: 'nearest' });
  }
}

const KEY = Symbol('pick-list');

export interface PickState {
  readonly control: PickControl;
  /** What is typed. */
  value: string;
  readonly label: string;
}

export function setPick(pick: PickState): PickState {
  return setContext(KEY, pick);
}

export function pickOf(): PickState {
  const pick = getContext<PickState | undefined>(KEY);
  if (!pick) throw new Error('A part of a pick list stands outside PickList.Root.');
  return pick;
}
