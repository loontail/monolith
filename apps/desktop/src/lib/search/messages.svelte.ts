// Finds what was written in the chats for Search: prompts and
// answers, from the core's index (`chats_search`), as they are typed for. It only reads.

import { api, type ChatHit } from '$lib/ipc/client';
import { wordsOf } from './all';

/** Chats in an answer at most. */
export const FOUND_CHATS = 50;
/** After a key, before the core is asked. */
const TYPE_MS = 80;
/** From then on it says that it looks. */
const SLOW_MS = 300;

/** The core's last answer and the text it answers; `hits` null: it could not search. */
interface Answer {
  readonly query: string;
  readonly hits: readonly ChatHit[] | null;
}

export class MessageFinder {
  readonly #text: () => string;
  /** What it looks for now. */
  #query = $derived.by(() => this.#text().trim());
  #answer = $state.raw<Answer>({ query: '', hits: [] });
  /** The hits are to another text, or are not there yet. */
  looking = $state(false);
  /** It has been looking for a while. */
  slow = $state(false);
  #again = $state(0);

  /** In a component's setup: it follows `text` ('': nothing to find). */
  constructor(text: () => string) {
    this.#text = text;
    $effect(() => {
      const query = this.#query;
      void this.#again;
      if (query === '') {
        this.#answered({ query, hits: [] });
        return;
      }
      let alive = true;
      const ask = async (): Promise<void> => {
        const hits = await api
          .chatsSearch(query, FOUND_CHATS)
          .then((r) => (r.status === 'ok' ? r.data : null))
          .catch(() => null);
        if (!alive) return;
        clearTimeout(slow);
        this.#answered({ query, hits });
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

  #answered(answer: Answer): void {
    this.looking = false;
    this.slow = false;
    this.#answer = answer;
  }

  /** The answer, while it is to what is typed now. */
  get #current(): Answer | null {
    return this.#answer.query === this.#query ? this.#answer : null;
  }

  /**
   * Best first. While the text that is typed now is not answered yet, those of the last answer whose
   * passage holds every word of it: no row comes and goes with each letter, and none shows (or opens)
   * that does not match what is typed.
   */
  get hits(): readonly ChatHit[] {
    const current = this.#current;
    if (current) return current.hits ?? [];
    const words = wordsOf(this.#query);
    return (this.#answer.hits ?? []).filter((hit) => holds(hit, words));
  }

  /** The core could not search for what is typed now. */
  get failed(): boolean {
    return this.#current?.hits === null;
  }

  retry(): void {
    this.#again += 1;
  }
}

/** Every word is in the hit's passage. */
function holds(hit: ChatHit, words: readonly string[]): boolean {
  const passage = wordsOf(hit.parts.map((part) => part.text).join('')).join(' ');
  return words.every((word) => passage.includes(word));
}
