// The confirm step in front of every external link: request() checks the link and shows
// the dialog; only confirm() or confirmPane() (a click in that dialog) opens it, in the system
// browser or, when the user picks it, in Monolith's own (W4-08b).

import { checkExternalUrl, type LinkRefusal } from '$lib/links';
import type { Api } from '$lib/ipc/client';

export type LinkApi = Pick<Api, 'openExternalUrl'>;

/** Monolith's own browser, as the link dialog sees it. */
export interface LinkPane {
  open(url: string): void;
}

export interface PendingLink {
  url: string;
  host: string;
  secure: boolean;
  /** Monolith's browser may be offered: false for a page it refuses (an AI vendor's). */
  pane: boolean;
}

export type LinkProblem = { kind: 'refused'; reason: LinkRefusal } | { kind: 'openFailed'; message: string };

export class LinkPrompt {
  pending = $state<PendingLink | null>(null);
  problem = $state<LinkProblem | null>(null);
  busy = $state(false);

  /** Set once the stores exist; the dialog offers it when the engine can. */
  pane: LinkPane | null = null;

  readonly #api: LinkApi;

  constructor(api: LinkApi) {
    this.#api = api;
  }

  /**
   * Shows the confirm dialog for a link, or the reason it cannot be opened. `pane: false`: the
   * system browser only (a page Monolith's browser would refuse).
   */
  request(raw: string, options: { pane?: boolean } = {}): boolean {
    const check = checkExternalUrl(raw);
    if (!check.ok) {
      this.pending = null;
      this.problem = { kind: 'refused', reason: check.reason };
      return false;
    }
    this.problem = null;
    this.pending = { url: check.url, host: check.host, secure: check.secure, pane: options.pane ?? true };
    return true;
  }

  /** Opens exactly the address the dialog shows. */
  async confirm(): Promise<boolean> {
    const link = this.pending;
    if (!link || this.busy) return false;
    this.busy = true;
    try {
      const result = await this.#api.openExternalUrl(link.url);
      if (result.status === 'error') {
        this.problem = { kind: 'openFailed', message: result.error.message };
        return false;
      }
      this.pending = null;
      return true;
    } catch (e) {
      this.problem = { kind: 'openFailed', message: e instanceof Error ? e.message : String(e) };
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** Opens exactly the address the dialog shows, in Monolith's browser. */
  confirmPane(): boolean {
    const link = this.pending;
    if (!link || this.busy || !this.pane || !link.pane) return false;
    this.pending = null;
    this.problem = null;
    this.pane.open(link.url);
    return true;
  }

  cancel(): void {
    this.pending = null;
    this.problem = null;
  }
}
