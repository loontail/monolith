// The texts of unsaved new files (`file:untitled:<n>`, the + menu's "New file"), until the Files area
// keeps them in its editor (FE-3): kept on this computer as they are typed, so quitting loses none of
// them, and gone with the tab. Closing one that holds text asks first.

import { SvelteMap } from 'svelte/reactivity';
import type { TabRef } from '$lib/layout/strip';

/** Where the texts are kept, by tab. */
export const UNTITLED_KEY = 'monolith.untitled';
/** They are written together this long after the last key. */
export const UNTITLED_SAVE_MS = 500;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export class UntitledTexts {
  readonly #texts = new SvelteMap<string, string>();
  /** Closed tabs whose text would be lost: the dialog asks. */
  asking = $state.raw<readonly TabRef[]>([]);
  /** Text that could not be kept: a quit asks about it. */
  #unkept = $state(false);
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #storage: Store | null;
  readonly #closeNow: (ids: string[]) => void;

  constructor(storage: Store | null, closeNow: (ids: string[]) => void) {
    this.#storage = storage;
    this.#closeNow = closeNow;
    try {
      const kept: unknown = JSON.parse(storage?.getItem(UNTITLED_KEY) ?? '{}');
      if (kept === null || typeof kept !== 'object') return;
      for (const [id, text] of Object.entries(kept)) if (typeof text === 'string') this.#texts.set(id, text);
    } catch {
      // Nothing that can be read was kept.
    }
  }

  text(id: string): string {
    return this.#texts.get(id) ?? '';
  }

  set(id: string, text: string): void {
    this.#texts.set(id, text);
    this.#timer ??= setTimeout(() => this.flush(), UNTITLED_SAVE_MS);
  }

  /** It holds text that is in no file. */
  isDirty(id: string): boolean {
    return this.text(id) !== '';
  }

  /** How many texts neither a file nor this store holds. */
  get unsafe(): number {
    return this.#unkept ? [...this.#texts.values()].filter((text) => text !== '').length : 0;
  }

  /** The tabs that stay open until the user has answered. */
  hold(tabs: readonly TabRef[]): string[] {
    const held = tabs.filter((tab) => this.isDirty(tab.id));
    if (held.length > 0) this.asking = held;
    return held.map((tab) => tab.id);
  }

  /** The tab is gone, or its text is in a file now. */
  forget(ids: readonly string[]): void {
    for (const id of ids) this.#texts.delete(id);
    this.flush();
  }

  /** The user's answer: the texts go with their tabs, or the tabs stay. */
  answer(discard: boolean): void {
    const ids = this.asking.map((tab) => tab.id);
    this.asking = [];
    if (!discard) return;
    this.forget(ids);
    this.#closeNow(ids);
  }

  /** Writes what has not been written yet. */
  flush(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    try {
      this.#storage?.setItem(UNTITLED_KEY, JSON.stringify(Object.fromEntries(this.#texts)));
      this.#unkept = this.#storage === null;
    } catch {
      this.#unkept = true;
    }
  }
}
