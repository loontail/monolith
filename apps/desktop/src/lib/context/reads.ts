// When the Context panel asks the chat's CLI for anything (context-tools.md 2.4; D1, ADR 0009): one
// schedule for Loaded and Usage. Nothing while the panel is closed, the window hidden, or on the
// Log tab. The settings files (no process involved) are read when the panel opens, the window
// comes back, the chat's process changes, or Monolith changed one of the chat's account or project
// (`tools-changed`, from Tools and Permissions). Loaded asks `mcp_status` once when it opens, the chat
// or its process changes, the window comes back or a turn ends, then only the follow-ups the
// runtime's answer asks for (`nextInMs`, while a server is pending). Usage asks for the context
// breakdown when it opens and once per finished turn. The runtime bounds every request again.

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

export interface ContextAsks {
  /** `session_context_files`: what the files say; no process is asked. */
  files(id: string): void;
  /** `session_extensions_view`; the answer says when to ask again. */
  mcp(id: string, opened: boolean): Promise<McpRead | null>;
  /** `session_usage_view`: the context breakdown and the applied settings. */
  usage(id: string): void;
}

export interface ContextView {
  /** The chat the panel shows; null: none. */
  id: string | null;
  /** Its account and project. */
  profileId: string | null;
  projectId: string | null;
  /** The panel is open and the window on screen. */
  open: boolean;
  tab: 'loaded' | 'usage' | 'log';
  /** The chat's process runs and finished starting. */
  ready: boolean;
  /** Counts the chat's process starts. */
  process: number;
  /** Finished turns. */
  turns: number;
  /** Counts the times the window came back. */
  focus: number;
}

export class ContextReads {
  #files: string | null = null;
  #mcp: string | null = null;
  #usage: string | null = null;
  /** Counts opens of the panel and of a tab, so a late answer of an earlier one schedules nothing. */
  #open = 0;
  /** Counts opens of the panel on a chat. */
  #shown = 0;
  #tab: ContextView['tab'] | null = null;
  #view: ContextView | null = null;
  #timer: unknown = null;

  constructor(
    private readonly asks: ContextAsks,
    private readonly clock: Clock = REAL,
  ) {}

  /** The panel's state changed. */
  update(view: ContextView): void {
    const was = this.#view;
    this.#view = view;
    if (!view.open || view.id === null) {
      this.#stop();
      this.#files = this.#mcp = this.#usage = null;
      this.#tab = null;
      return;
    }
    if (!was?.open || was.id !== view.id) this.#shown += 1;
    if (!was?.open || was.id !== view.id || this.#tab !== view.tab) {
      // A new open of the panel or of a tab, or another chat: that view opens now.
      this.#open += 1;
      this.#tab = view.tab;
      this.#mcp = this.#usage = null;
      this.#stop();
    }
    const files = `${view.id}|${view.process}|${view.focus}|${this.#shown}`;
    if (this.#files !== files) {
      this.#files = files;
      this.asks.files(view.id);
    }
    const shown = { ...view, id: view.id };
    if (view.tab === 'loaded') this.#loaded(shown);
    else if (view.tab === 'usage') this.#usageRead(shown);
  }

  #loaded(view: ContextView & { id: string }): void {
    if (!view.ready) {
      this.#stop();
      this.#mcp = null;
      return;
    }
    const key = `${view.id}|${view.process}|${view.focus}|${view.turns}|${this.#open}`;
    if (this.#mcp === key) return;
    this.#mcp = key;
    this.#stop();
    void this.#ask(view.id, true, this.#open);
  }

  #usageRead(view: ContextView & { id: string }): void {
    const key = `${view.id}|${view.turns}|${this.#open}`;
    if (this.#usage === key) return;
    // A view that opens while nothing runs uses up its open: the next finished turn asks.
    this.#usage = key;
    if (view.ready) this.asks.usage(view.id);
  }

  /**
   * Monolith changed a settings file of `profileId` (`tools-changed`): of one project when
   * `projectId` is set, else the account's own. The shown chat's files are read again when they are
   * among them: the CLI picks up hooks and skill states from the files at once (2.7).
   */
  toolsChanged(profileId: string, projectId: string | null): void {
    const view = this.#view;
    if (!view?.open || view.id === null || view.profileId !== profileId) return;
    if (projectId !== null && projectId !== view.projectId) return;
    this.asks.files(view.id);
  }

  /** A click's answer (Reconnect, Restart, Turn on): an open Loaded tab follows its schedule. */
  after(answer: McpRead | null): void {
    const view = this.#view;
    if (!view?.open || view.tab !== 'loaded' || !view.ready || view.id === null) return;
    this.#stop();
    this.#schedule(view.id, answer?.nextInMs ?? null, this.#open);
  }

  /** The panel goes away for good. */
  dispose(): void {
    this.#view = null;
    this.#stop();
  }

  #current(id: string, open: number): boolean {
    const view = this.#view;
    return (
      !!view && view.open && view.tab === 'loaded' && view.ready && view.id === id && open === this.#open
    );
  }

  async #ask(id: string, opened: boolean, open: number): Promise<void> {
    const answer = await this.asks.mcp(id, opened);
    if (this.#current(id, open)) this.#schedule(id, answer?.nextInMs ?? null, open);
  }

  #schedule(id: string, ms: number | null, open: number): void {
    if (ms === null) return;
    this.#timer = this.clock.set(
      () => {
        this.#timer = null;
        if (this.#current(id, open)) void this.#ask(id, false, open);
      },
      Math.max(0, ms),
    );
  }

  #stop(): void {
    if (this.#timer !== null) this.clock.clear(this.#timer);
    this.#timer = null;
  }
}
