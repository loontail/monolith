// What a view shows while the next thing it is to show is on its way: the last one that was ready
// stays as it was for a moment (`GRACE_MS`), so what comes at once takes its place with no flash;
// past that moment it gives way to a spinner in the middle of the view's room, and the next takes
// the spinner's place as it is ready. What showed stays seen while the spinner fades in over it
// (`FADE_MS`, theme.css `give-way`), so no frame shows neither; once it is unseen the spinner stays
// at least `ALONE_MS`, so it never blinks. Where nothing showed yet there is a wait to show only
// (`Steady`, whose spinner is LoadingState's). An answer to an older ask never replaces a newer one.
//
// - `Held`: of what a store has, or not yet (a commit read by id, a repository's first reads): its
//   value while it is ready, else the one it had last.
// - `Latest`: of what a view asks for itself, by a key: the newest ask wins, whenever each answers.
// - `Overdue`: a wait past `GRACE_MS`, where what showed gives way to the spinner.

/**
 * How long what showed stays while the next is on its way, ms, before it gives way to a spinner: an
 * answer within about a tenth of a second reads as at once, so one that comes in that time takes its
 * place with no spinner coming and going, and anything later is a wait the user sees as one.
 */
export const GRACE_MS = 100;

/**
 * How long a spinner takes to fade in over what showed, ms (tokens.css `--motion-wait`): what showed
 * stays seen meanwhile, and an answer within it takes its place at once.
 */
export const FADE_MS = 150;

/**
 * How long a spinner left alone in the place of what showed stays at least, ms: an answer that
 * lands right after what showed went unseen waits for it, so the view never blinks (content, a
 * spinner for a frame, content).
 */
export const ALONE_MS = 250;

/** What `Steady` reads of a `Held` or a `Latest`. */
export interface SteadyOf<T> {
  /** What shows: undefined while nothing was ready yet. */
  readonly value: T | undefined;
  /** The one asked for is not ready: `value` is an older one, or none. */
  readonly pending: boolean;
}

/**
 * What `read` gives while it is ready, else what it gave last when it was read (as a view draws it).
 * `read` says "not yet" with null or undefined; where null is a value of its own, it gives it
 * wrapped (`{ repo: null }`). Make it where a component's `$derived` would stand.
 */
export class Held<T> implements SteadyOf<T> {
  readonly #read: () => T | null | undefined;
  /** The last ready value: bookkeeping of the derivation, never rendered by itself. */
  #last: T | undefined = undefined;
  readonly #now: T | undefined = $derived.by(() => this.#read() ?? undefined);

  readonly value: T | undefined = $derived.by(() => {
    const now = this.#now;
    if (now !== undefined) this.#last = now;
    return this.#last;
  });

  readonly pending: boolean = $derived.by(() => {
    // What is read of it keeps the last ready value, whichever of the two is read.
    void this.value;
    return this.#now === undefined;
  });

  constructor(read: () => T | null | undefined) {
    this.#read = read;
  }
}

/** An IPC command's answer. */
export type Result<T, E> =
  { readonly status: 'ok'; readonly data: T } | { readonly status: 'error'; readonly error: E };

/**
 * What a view reads itself, by a key: `load` asks (a throw is its failure), `read` asks a command
 * that answers a `Result`. The newest ask wins over every older one, whichever answers last. What
 * showed stays while the next is on its way; a refresh of the same key keeps it through a failure
 * too, a failure of another key stands in its place (`error`, `value` gone).
 */
export class Latest<T, E = unknown> implements SteadyOf<T> {
  /** What shows: the answer of the newest ask that answered. */
  value = $state.raw<T | undefined>(undefined);
  /** The key of what shows, or of the failure. */
  key = $state.raw<string | undefined>(undefined);
  /** The key of the newest ask. */
  asked = $state.raw<string | undefined>(undefined);
  /** An ask is on its way. */
  pending = $state(false);
  /** The newest ask failed; null when it did not. */
  error = $state.raw<E | null>(null);

  /** Counts the asks: an answer of another than the newest is not heard. */
  #turn = 0;

  /** Asks for `key`'s value; it shows once it comes, unless a newer ask was made meanwhile. */
  load(key: string, read: () => Promise<T>): Promise<void> {
    return this.#ask(key, async () => ({ status: 'ok', data: await read() }));
  }

  /** Asks a command for `key`'s value: its `{ status: 'error' }` is the failure. */
  read(key: string, read: () => Promise<Result<T, E>>): Promise<void> {
    return this.#ask(key, read);
  }

  async #ask(key: string, read: () => Promise<Result<T, E>>): Promise<void> {
    const turn = ++this.#turn;
    this.asked = key;
    this.pending = true;
    let answer: Result<T, E>;
    try {
      answer = await read();
    } catch (e) {
      answer = { status: 'error', error: e as E };
    }
    if (turn !== this.#turn) return;
    this.pending = false;
    if (answer.status === 'ok') {
      this.value = answer.data;
      this.error = null;
    } else {
      // A thing of its own failed: its failure stands where the last thing stood.
      if (key !== this.key) this.value = undefined;
      this.error = answer.error;
    }
    this.key = key;
  }

  /** A value at hand (kept from before): it shows at once, and an ask on its way is not heard. */
  set(key: string, value: T): void {
    this.#turn++;
    this.asked = key;
    this.key = key;
    this.value = value;
    this.error = null;
    this.pending = false;
  }

  /** Nothing shows, and no ask on its way is heard: the view starts over, or went. */
  clear(): void {
    this.#turn++;
    this.asked = undefined;
    this.key = undefined;
    this.value = undefined;
    this.error = null;
    this.pending = false;
  }
}

/**
 * `pending` held longer than `GRACE_MS`: what showed gives way to the spinner (`late`), until it is
 * no longer pending. `FADE_MS` after, as the spinner faded in, what showed is unseen (`away`); from
 * then the spinner stays at least `ALONE_MS`, whatever came meanwhile. A wait that goes on through
 * another ask does not start its moment again. Make it where a component's `$derived` would stand:
 * it runs effects.
 */
export class Overdue {
  readonly #pending: () => boolean;
  readonly #now: boolean = $derived.by(() => this.#pending());
  /** The moment passed while it was pending: bookkeeping, `late` is what is read. */
  #over = $state(false);
  /** The spinner faded in while it was late: bookkeeping, `away` is what is read. */
  #gone = $state(false);
  /** The spinner has not stood alone its time yet: bookkeeping too. */
  #alone = $state(false);

  /** Pending past the moment, or its spinner alone for less than its time. */
  readonly late: boolean = $derived.by(() => (this.#now && this.#over) || this.#alone);
  /**
   * Late, and the spinner faded in: what showed is unseen now (theme.css `give-way` hides it in the
   * same time); what stands over it by itself (a viewer frame) goes then, not before.
   */
  readonly away: boolean = $derived.by(() => this.late && this.#gone);

  constructor(pending: () => boolean) {
    this.#pending = pending;
    $effect(() => {
      if (!this.#now) {
        this.#over = false;
        return;
      }
      const timer = setTimeout(() => (this.#over = true), GRACE_MS);
      return () => clearTimeout(timer);
    });
    // An answer while the spinner fades in takes its place at once: what showed is still seen.
    $effect(() => {
      if (!(this.#now && this.#over)) return;
      const timer = setTimeout(() => {
        this.#gone = true;
        this.#alone = true;
      }, FADE_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      if (!this.#alone) return;
      const timer = setTimeout(() => (this.#alone = false), ALONE_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      if (!this.late) this.#gone = false;
    });
  }
}
