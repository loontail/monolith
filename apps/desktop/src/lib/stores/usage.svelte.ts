// The reads of an open Context panel (W3-05; D1, ADR 0009), a sub-store of the session store
// (W2-00b). Nothing sends on its own: `viewReads` is called only by an open, visible Context
// panel (`ContextReads`) and its "Try again". The plan limits of accounts are in
// stores/limits.svelte.ts.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { call } from '$lib/runtime';
import type { CommandError, SessionId } from '$lib/runtime/types';
import type { SessionsContext } from './sessionParts';

export class UsageStore {
  /** Chats whose Context panel's read of the context is on its way. */
  readonly viewing = new SvelteSet<SessionId>();
  /** Why the Context panel's last read of a chat's context was not answered. */
  readonly viewErrors = new SvelteMap<SessionId, CommandError>();
  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The reads of an open Context panel (D1): the CLI's context breakdown and applied settings,
   * answered as events. Only `ContextReads` and a "Try again" click (`again`) call it.
   */
  async viewReads(id: SessionId, again = false): Promise<void> {
    this.viewing.add(id);
    const result = await call(() => this.#ctx.rt().usage.view(id, again));
    this.viewing.delete(id);
    // The context breakdown is what the panel shows of these reads; the applied settings only
    // refine a row of Loaded, which keeps what it knew.
    const failed =
      result.status === 'ok'
        ? (result.data.failed.find((f) => f.subtype === 'get_context_usage')?.error ?? null)
        : result.error;
    if (failed) this.viewErrors.set(id, failed);
    else this.viewErrors.delete(id);
  }
}
