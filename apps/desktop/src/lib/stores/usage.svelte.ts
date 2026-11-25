// The reads of an open Context panel (W3-05; D1, ADR 0009), a sub-store of the session store
// (W2-00b). The plan limits of accounts are in stores/limits.svelte.ts. Nothing sends on its own:
// `viewReads` is called only by an open, visible Context panel (`ContextReads`) and its "Try again".

import { SvelteMap } from 'svelte/reactivity';
import { call } from '$lib/runtime';
import type { CommandError, SessionId } from '$lib/runtime/types';
import type { SessionsContext } from './sessionParts';

export class UsageStore {
  /** Why the Context panel's last read of a chat's context was not answered. */
  readonly viewErrors = new SvelteMap<SessionId, CommandError>();
  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The reads of an open Context panel (D1): the CLI's context breakdown and applied settings,
   * answered as events. Only `ContextReads` and a "Try again" click call it.
   */
  async viewReads(id: SessionId): Promise<void> {
    const result = await call(() => this.#ctx.rt().usage.view(id));
    if (result.status === 'ok') this.viewErrors.delete(id);
    else this.viewErrors.set(id, result.error);
  }
}
