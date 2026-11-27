// Autosave (W3-14, roadmap L11): on by default (Settings, Save automatically), after 1 s without
// edits and when the editor loses focus (the tab switches, the window blurs; that save formats the
// file where the user has it so). It never saves across a conflict, and
// never while an agent writes the same file (an Edit, Write, MultiEdit or NotebookEdit that
// started and has not finished, or an open permission card for that path): it checks
// again every half second and saves once the write is over. A save is version-checked, so
// when the agent did change the file the save returns a conflict instead of overwriting it.
// While a quit asks about unsaved files it is held: the user's answer decides about them, and
// nothing that waited (an agent's write is over, the window lost the focus) saves before it.
// What it does not save (switched off, an unsaved new file, a guarded file, text from last time)
// a draft holds (drafts.svelte.ts, files-editor.md 2.13).

import { SvelteMap } from 'svelte/reactivity';

/** Why a buffer may not autosave now. */
export type AutosaveBlock =
  /** An agent writes this file: wait and check again. */
  | 'agent'
  /** A save is running: check again after it. */
  | 'saving'
  /** The disk changed under unsaved edits: only the user's choice in its strip writes. */
  | 'conflict'
  /** Read-only here (view-only, linked, decode errors, a read-only root or attribute). */
  | 'readOnly'
  /** The last save failed: wait for the next edit or an explicit save. */
  | 'failed'
  /** Save automatically is off (Settings): the user saves. */
  | 'off'
  /** Agents read the file as they start: only the user's own save writes it. */
  | 'guarded'
  /** An unsaved new file: it has no place until the user gives it one. */
  | 'untitled'
  /** Edits from last time came back with the file: the user saves or discards them. */
  | 'restored';

export interface AutosaveTarget {
  readonly key: string;
  dirty(): boolean;
  blocker(): AutosaveBlock | null;
  /** `left`: the focus left it. */
  save(left?: boolean): Promise<unknown>;
}

export interface AutosaveTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const AUTOSAVE_IDLE_MS = 1000;
export const AUTOSAVE_RETRY_MS = 500;

const RETRY: ReadonlySet<AutosaveBlock> = new Set(['agent', 'saving']);

export class Autosave {
  readonly #timers: AutosaveTimers;
  readonly #idle: number;
  readonly #retry: number;
  readonly #pending = new Map<string, unknown>();
  /** The switch, as state: whether a file saves itself shows in its strips and drafts. */
  readonly #switch = new SvelteMap<'on', boolean>();
  /** A quit asks ([`hold`]). */
  #held = false;

  constructor(
    timers: AutosaveTimers = {
      set: (run, ms) => setTimeout(run, ms),
      clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    idleMs = AUTOSAVE_IDLE_MS,
    retryMs = AUTOSAVE_RETRY_MS,
  ) {
    this.#timers = timers;
    this.#idle = idleMs;
    this.#retry = retryMs;
  }

  /** The user's switch (Settings, Save automatically); on until it is set. */
  get enabled(): boolean {
    return this.#switch.get('on') ?? true;
  }

  set enabled(on: boolean) {
    if (this.#switch.get('on') !== on) this.#switch.set('on', on);
  }

  /** The buffer changed: save it once it has been idle for a second. */
  edited(target: AutosaveTarget): void {
    this.#schedule(target, this.#idle, false);
  }

  /** Focus left the buffer: save now when nothing blocks it. */
  flush(target: AutosaveTarget): void {
    if (!target.dirty()) return;
    this.#schedule(target, 0, true);
  }

  /** The buffer is gone or saved by the user: forget its timer. */
  cancel(key: string): void {
    const handle = this.#pending.get(key);
    if (handle !== undefined) this.#timers.clear(handle);
    this.#pending.delete(key);
  }

  /** Forgets every timer and saves nothing until `release`. */
  hold(): void {
    this.#held = true;
    for (const key of [...this.#pending.keys()]) this.cancel(key);
  }

  /** Saves again what is edited from now on (the store says what was edited before). */
  release(): void {
    this.#held = false;
  }

  /** A timer is set for `key` (tests). */
  pending(key: string): boolean {
    return this.#pending.has(key);
  }

  #schedule(target: AutosaveTarget, ms: number, left: boolean): void {
    if (!this.enabled || this.#held) return;
    this.cancel(target.key);
    this.#pending.set(
      target.key,
      this.#timers.set(() => void this.#run(target, left), ms),
    );
  }

  async #run(target: AutosaveTarget, left: boolean): Promise<void> {
    this.#pending.delete(target.key);
    if (!this.enabled || this.#held || !target.dirty()) return;
    const block = target.blocker();
    if (block === null) {
      await target.save(left);
      return;
    }
    if (RETRY.has(block)) this.#schedule(target, this.#retry, left);
  }
}
