// Finds what was written in the chats for Search (docs/design/redesign/shell.md 2.9): prompts and
// answers, from the core's index (`chats_search`), as they are typed for. It only reads.

import { api, type ChatHit } from '$lib/ipc/client';

/** Chats in an answer at most. */
export const FOUND_CHATS = 50;
/** After a key, before the core is asked. */
const TYPE_MS = 80;
/** From then on it says that it looks. */
const SLOW_MS = 300;

export class MessageFinder {
  #hits = $state.raw<readonly ChatHit[]>([]);
  /** The core could not search. */
  failed = $state(false);
  /** The hits are to another text, or are not there yet. */
  looking = $state(false);
  /** It has been looking for a while. */
  slow = $state(false);
  #again = $state(0);

  /** In a component's setup: it follows `text` ('': nothing to find). */
  constructor(text: () => string) {
    $effect(() => {
      const query = text().trim();
      void this.#again;
      if (query === '') {
        this.#answer([]);
        return;
      }
      let alive = true;
      const ask = async (): Promise<void> => {
        const answer = await api
          .chatsSearch(query, FOUND_CHATS)
          .then((r) => (r.status === 'ok' ? r.data : null))
          .catch(() => null);
        if (!alive) return;
        clearTimeout(slow);
        this.#answer(answer);
      };
      this.looking = true;
      const asking = setTimeout(() => void ask(), TYPE_MS);
      const slow = setTimeout(() => (this.slow = true), SLOW_MS);
      return () => {
        alive = false;
        clearTimeout(asking);
        clearTimeout(slow);
      };
    });
  }

  #answer(hits: readonly ChatHit[] | null): void {
    this.looking = false;
    this.slow = false;
    this.failed = hits === null;
    this.#hits = hits ?? [];
  }

  /** Best first; while it looks for another text, those of the text before. */
  get hits(): readonly ChatHit[] {
    return this.#hits;
  }

  retry(): void {
    this.#again += 1;
  }
}
