// The dock shows one notice at a time, the newest of those that hold (docs/design/redesign/chat.md
// 2.7): each says when it came by the order its key first appeared in.

import { untrack } from 'svelte';

export interface Keyed {
  readonly key: string;
}

let next = 0;
const ids = new WeakMap<object, number>();

/** A key for one object (a refusal, an error): a new object is a new notice. */
export function keyOf(prefix: string, value: object): string {
  let id = ids.get(value);
  if (id === undefined) {
    id = ++next;
    ids.set(value, id);
  }
  return `${prefix}:${id}`;
}

/** Follows `items` (an `$effect.pre` reads them) and names the newest. */
export class Newest<T extends Keyed> {
  #order = $state.raw<readonly string[]>([]);
  readonly #items: () => readonly T[];

  constructor(items: () => readonly T[]) {
    this.#items = items;
    $effect.pre(() => {
      const keys = this.#items().map((i) => i.key);
      untrack(() => {
        const kept = this.#order.filter((k) => keys.includes(k));
        for (const k of keys) if (!kept.includes(k)) kept.push(k);
        if (kept.length !== this.#order.length || kept.some((k, i) => k !== this.#order[i]))
          this.#order = kept;
      });
    });
  }

  /** The newest that holds; null: none. */
  get top(): T | null {
    const items = this.#items();
    const last = this.#order.at(-1);
    return items.find((i) => i.key === last) ?? items.at(-1) ?? null;
  }
}
