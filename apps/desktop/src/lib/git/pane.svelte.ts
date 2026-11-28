// Which files of a pane are selected: a click selects one, Ctrl and
// Shift extend. What is not listed any more is not selected.

import { SvelteSet } from 'svelte/reactivity';
import type { ChangeEntry } from './api';
import { entryKey } from './changes';

export class PaneSelection {
  readonly #picked = new SvelteSet<string>();
  #anchor: string | null = null;

  has(entry: ChangeEntry): boolean {
    return this.#picked.has(entryKey(entry));
  }

  /** The selected ones of `list`, when `entry` is one of them; else `entry` alone. */
  with(entry: ChangeEntry, list: readonly ChangeEntry[]): ChangeEntry[] {
    if (!this.has(entry)) return [entry];
    const same = list.filter((e) => e.group === entry.group && this.has(e));
    return same.length > 0 ? same : [entry];
  }

  only(entry: ChangeEntry): void {
    this.#anchor = entryKey(entry);
    this.#set([this.#anchor]);
  }

  toggle(entry: ChangeEntry): void {
    const key = entryKey(entry);
    if (!this.#picked.delete(key)) this.#picked.add(key);
    this.#anchor = key;
  }

  /** From the last one that was chosen to this one, in the order of the lists. */
  extend(entry: ChangeEntry, order: readonly ChangeEntry[]): void {
    const keys = order.map(entryKey);
    const to = keys.indexOf(entryKey(entry));
    const from = this.#anchor === null ? to : keys.indexOf(this.#anchor);
    if (from < 0) this.only(entry);
    else this.#set(keys.slice(Math.min(from, to), Math.max(from, to) + 1));
  }

  all(order: readonly ChangeEntry[]): void {
    this.#set(order.map(entryKey));
  }

  clear(): void {
    this.#anchor = null;
    this.#set([]);
  }

  #set(keys: readonly string[]): void {
    this.#picked.clear();
    for (const key of keys) this.#picked.add(key);
  }
}
