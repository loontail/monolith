// What a preview tab keeps while it is hidden (W5-05): a tab's view is made again each time it
// shows, so the sheet or chapter it was on, and what has to be given back when the tab closes
// (the core's copy of a workbook, a converted PDF), live here by tab id. Not state: nothing
// renders from it.

interface Kept {
  memo: Map<string, unknown>;
  close: Map<string, () => void>;
}

export class PreviewTabs {
  readonly #tabs = new Map<string, Kept>();

  #tab(id: string): Kept {
    let t = this.#tabs.get(id);
    if (!t) {
      t = { memo: new Map(), close: new Map() };
      this.#tabs.set(id, t);
    }
    return t;
  }

  get<T>(id: string, key: string): T | undefined {
    return this.#tabs.get(id)?.memo.get(key) as T | undefined;
  }

  set(id: string, key: string, value: unknown): void {
    this.#tab(id).memo.set(key, value);
  }

  /** Runs `fn` when the tab closes, or when another `fn` takes its key. */
  onClose(id: string, key: string, fn: () => void): void {
    const t = this.#tab(id);
    t.close.get(key)?.();
    t.close.set(key, fn);
  }

  /** Runs and forgets what `onClose` holds under a key. */
  finish(id: string, key: string): void {
    const t = this.#tabs.get(id);
    const fn = t?.close.get(key);
    t?.close.delete(key);
    fn?.();
  }

  /** Forgets the tabs that are gone. */
  sweep(open: ReadonlySet<string>): void {
    for (const [id, t] of [...this.#tabs]) {
      if (open.has(id)) continue;
      this.#tabs.delete(id);
      for (const fn of t.close.values()) fn();
    }
  }
}

export const previewTabs = new PreviewTabs();
