// The confirm step in front of every external link: request() checks the link and shows
// the dialog; only confirm() (a click in that dialog) asks the core to open it.

import { checkExternalUrl, type LinkRefusal } from '$lib/links';
import type { Api } from '$lib/ipc/client';

export type LinkApi = Pick<Api, 'openExternalUrl'>;

export interface PendingLink {
  url: string;
  host: string;
  secure: boolean;
}

export type LinkProblem = { kind: 'refused'; reason: LinkRefusal } | { kind: 'openFailed'; message: string };

export class LinkPrompt {
  pending = $state<PendingLink | null>(null);
  problem = $state<LinkProblem | null>(null);
  busy = $state(false);

  readonly #api: LinkApi;

  constructor(api: LinkApi) {
    this.#api = api;
  }

  /** Shows the confirm dialog for a link, or the reason it cannot be opened. */
  request(raw: string): boolean {
    const check = checkExternalUrl(raw);
    if (!check.ok) {
      this.pending = null;
      this.problem = { kind: 'refused', reason: check.reason };
      return false;
    }
    this.problem = null;
    this.pending = { url: check.url, host: check.host, secure: check.secure };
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

  cancel(): void {
    this.pending = null;
    this.problem = null;
  }
}
