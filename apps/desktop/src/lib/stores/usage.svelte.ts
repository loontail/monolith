// The reads of an open Usage view (W3-05; D1, ADR 0009), a sub-store of the session store (W2-00b). The
// plan limits of accounts are in stores/limits.svelte.ts.

import { call } from '$lib/runtime';
import type { SessionId } from '$lib/runtime/types';
import type { SessionsContext } from './sessionParts';

export class UsageStore {
  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The reads of an open Usage view (D1): the CLI's context breakdown and applied effort,
   * answered as events. Only `UsageReads` calls it, for a view the user opened and sees.
   */
  async viewReads(id: SessionId): Promise<void> {
    await call(() => this.#ctx.rt().usage.view(id));
  }
}
