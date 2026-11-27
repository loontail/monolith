// The confirm step in front of every external link (docs/design/redesign/browser.md 2.10): request()
// checks the link and shows the dialog; only confirm() or confirmPane() (a click in that dialog) opens
// it, in the system browser or in Monolith's own. Whether Monolith's own may show it is asked of the
// core when the dialog opens (`browser_check`); until it answered, "Open here" waits. What opening it
// goes on to do (a server's request answered, chat.md 2.18) runs only once it opened; Cancel drops it.

import { checkExternalUrl, type LinkRefusal } from '$lib/links';
import type { Api } from '$lib/ipc/client';

export type LinkApi = Pick<Api, 'openExternalUrl'>;

/** Monolith's own browser, as the link dialog sees it. */
export interface LinkPane {
  open(url: string): void;
  /**
   * Whether it would show the address: its engine runs here and nothing refuses the address (an AI
   * vendor's site, the organization's policy, a port of the app). Nothing opens.
   */
  check(url: string): Promise<boolean>;
}

export interface PendingLink {
  url: string;
  host: string;
  secure: boolean;
  /** Monolith's browser may be offered: false where a page's own menu asks for the system's. */
  pane: boolean;
}

/** "Open here": asked of the core, allowed, or not offered. */
export type HereState = 'checking' | 'yes' | 'no';

export type LinkProblem = { kind: 'refused'; reason: LinkRefusal } | { kind: 'openFailed'; message: string };

export class LinkPrompt {
  pending = $state<PendingLink | null>(null);
  problem = $state<LinkProblem | null>(null);
  busy = $state(false);
  here = $state<HereState>('no');

  /** Set once the stores exist. */
  pane: LinkPane | null = null;

  /** What runs once the shown address opened, on that click; nothing on Cancel. */
  #then: (() => void) | null = null;

  readonly #api: LinkApi;
  /** Links asked for so far: an answer about one that is no longer shown counts for nothing. */
  #asked = 0;

  constructor(api: LinkApi) {
    this.#api = api;
  }

  /**
   * Shows the confirm dialog for a link, or the reason it cannot be opened. `pane: false`: the
   * system browser only (asked for from a page in Monolith's browser). `then`: what opening it goes
   * on to do, once it opened.
   */
  request(raw: string, options: { pane?: boolean; then?: () => void } = {}): boolean {
    const turn = ++this.#asked;
    // An open of the link shown before is not this one's, nor is what it went on to do.
    this.busy = false;
    this.#then = null;
    const check = checkExternalUrl(raw);
    if (!check.ok) {
      this.pending = null;
      this.here = 'no';
      this.problem = { kind: 'refused', reason: check.reason };
      return false;
    }
    this.problem = null;
    const pane = (options.pane ?? true) && this.pane !== null;
    this.pending = { url: check.url, host: check.host, secure: check.secure, pane: options.pane ?? true };
    this.#then = options.then ?? null;
    this.here = pane ? 'checking' : 'no';
    if (pane) void this.#check(turn, check.url);
    return true;
  }

  async #check(turn: number, url: string): Promise<void> {
    // A check that fails offers the system browser alone.
    const shows = await (this.pane?.check(url) ?? Promise.resolve(false)).catch(() => false);
    if (turn === this.#asked && this.pending?.url === url) this.here = shows ? 'yes' : 'no';
  }

  /**
   * Opens exactly the address the dialog shows; whether it did. The answer is the dialog's only while
   * that dialog is still the one shown: one cancelled meanwhile, or put aside for another link, takes
   * nothing of it, neither its failure nor its end, and what it would have gone on to do never runs.
   */
  async confirm(): Promise<boolean> {
    const link = this.pending;
    if (!link || this.busy) return false;
    const turn = this.#asked;
    this.busy = true;
    let failed: string | null = null;
    try {
      const result = await this.#api.openExternalUrl(link.url);
      if (result.status === 'error') failed = result.error.message;
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
    }
    if (turn !== this.#asked) return failed === null;
    this.busy = false;
    if (failed !== null) {
      this.problem = { kind: 'openFailed', message: failed };
      return false;
    }
    const then = this.#then;
    this.#close();
    then?.();
    return true;
  }

  /** Opens exactly the address the dialog shows, in Monolith's browser, once the core allowed it. */
  confirmPane(): boolean {
    const link = this.pending;
    if (!link || this.busy || !this.pane || !link.pane || this.here !== 'yes') return false;
    const then = this.#then;
    this.#close();
    this.pane.open(link.url);
    then?.();
    return true;
  }

  cancel(): void {
    this.#close();
  }

  #close(): void {
    ++this.#asked;
    this.#then = null;
    this.pending = null;
    this.problem = null;
    this.here = 'no';
    this.busy = false;
  }
}
