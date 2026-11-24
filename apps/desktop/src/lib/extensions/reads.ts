// D1 (ADR 0009) for one Extensions view (the panel's Extensions tab, the Session popover):
// while the user has it open, the window is on screen and the chat's process is ready, it
// asks for the MCP servers' status when it opens, then only for the follow-ups the
// runtime's answer asks for (`nextInMs`: at 2, 5 and 15 s after the open while a server is
// pending), and stops when the view closes. The runtime enforces the same schedule. Nothing
// else calls `extensions.viewRead`: not the always-visible composer chip, not a hidden chat.

import type { McpRead } from '$lib/runtime';

/** The timer the follow-ups wait on (tests pass a fake one). */
export interface Clock {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const REAL: Clock = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class McpReads {
  /** The chat the view shows now, and whether it asked for this open. */
  #id: string | null = null;
  #asked = false;
  #visible = false;
  #ready = false;
  #timer: unknown = null;
  /** Counts opens, so a late answer of an earlier open schedules nothing. */
  #open = 0;

  constructor(
    private readonly ask: (id: string, opened: boolean) => Promise<McpRead | null>,
    private readonly clock: Clock = REAL,
  ) {}

  /**
   * The view's state changed: the chat it shows (null: none), whether it is open and on
   * screen, and whether the chat's process is ready. Returns whether it asked now.
   */
  update(id: string | null, visible: boolean, ready: boolean): boolean {
    if (id !== this.#id || !visible || !ready) {
      // Another chat, the view closed, or the process went away: that open is over.
      if (id !== this.#id || !visible || (this.#ready && !ready)) this.#asked = false;
      this.#stop();
    }
    this.#id = id;
    this.#visible = visible;
    this.#ready = ready;
    if (!visible || !ready || id === null || this.#asked) return false;
    this.#asked = true;
    this.#open += 1;
    void this.#run(id, true, this.#open);
    return true;
  }

  /** A click on an MCP action answered (`nextInMs`): an open view follows its schedule. */
  after(answer: McpRead | null): void {
    if (!this.#visible || !this.#ready || this.#id === null) return;
    this.#stop();
    this.#schedule(this.#id, answer?.nextInMs ?? null, this.#open);
  }

  /** The view goes away for good. */
  dispose(): void {
    this.#visible = false;
    this.#stop();
  }

  async #run(id: string, opened: boolean, open: number): Promise<void> {
    const answer = await this.ask(id, opened);
    if (open !== this.#open || id !== this.#id || !this.#visible || !this.#ready) return;
    this.#schedule(id, answer?.nextInMs ?? null, open);
  }

  #schedule(id: string, ms: number | null, open: number): void {
    if (ms === null) return;
    this.#timer = this.clock.set(
      () => {
        this.#timer = null;
        if (open === this.#open && id === this.#id && this.#visible && this.#ready)
          void this.#run(id, false, open);
      },
      Math.max(0, ms),
    );
  }

  #stop(): void {
    if (this.#timer !== null) this.clock.clear(this.#timer);
    this.#timer = null;
  }
}
