// Context and plan usage (W3-05), a sub-store of the session store (W2-00b): each
// account's plan windows as its chats reported them (`rate_limit_event`, "Check plan
// usage"), the reads of an open Context panel (D1, ADR 0009) and the "Check plan usage" click.
// Limits only inform (C5): nothing here picks, suggests or switches an account. Nothing
// sends on its own: `viewReads` is called only by an open, visible Context panel
// (`ContextReads`) and its "Try again", `checkPlanUsage` only from its button.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ChatEvent, RateLimit } from '$lib/chat/events';
import { mergeWindows } from '$lib/chat/usage';
import { call } from '$lib/runtime';
import type { CommandError, ProfileId, SessionId } from '$lib/runtime/types';
import type { SessionPart, SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

export class UsageStore implements SessionPart {
  /** Each account's plan windows, the latest per window (W3-11's status bar reads them too). */
  readonly limits = new SvelteMap<ProfileId, RateLimit[]>();
  /** Chats whose "Check plan usage" is on its way. */
  readonly checking = new SvelteSet<SessionId>();
  /** Why a chat's last "Check plan usage" failed. */
  readonly checkErrors = new SvelteMap<SessionId, CommandError>();
  /** Why the Context panel's last read of a chat's context was not answered. */
  readonly viewErrors = new SvelteMap<SessionId, CommandError>();
  /** Accounts whose stored record was read (not shown, so not reactive). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #loaded = new Set<ProfileId>();
  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /** An account's plan windows; null before any was reported. */
  of(profileId: ProfileId | null): RateLimit[] | null {
    if (!profileId) return null;
    const windows = this.limits.get(profileId);
    return windows && windows.length > 0 ? windows : null;
  }

  /** Reads an account's stored record once (later reports arrive with chat events). */
  async ensure(profileId: ProfileId | null): Promise<void> {
    if (!profileId || this.#loaded.has(profileId)) return;
    this.#loaded.add(profileId);
    const result = await call(() => this.#ctx.rt().usage.limits(profileId));
    if (result.status === 'ok') this.apply(profileId, result.data);
    else this.#loaded.delete(profileId);
  }

  /** Merges reported windows into an account's record. */
  apply(profileId: ProfileId, windows: readonly RateLimit[]): void {
    if (windows.length === 0) return;
    this.limits.set(profileId, mergeWindows(this.limits.get(profileId) ?? [], windows));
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

  /** "Check plan usage": `get_usage`, only on that click (the CLI calls its usage endpoint). */
  async checkPlanUsage(id: SessionId): Promise<boolean> {
    if (this.checking.has(id)) return false;
    this.checking.add(id);
    this.checkErrors.delete(id);
    const result = await call(() => this.#ctx.rt().usage.checkPlan(id));
    this.checking.delete(id);
    if (result.status === 'error') {
      this.checkErrors.set(id, result.error);
      return false;
    }
    const profile = this.#ctx.hooks.profileOf?.(id);
    if (profile) this.apply(profile, result.data);
    return true;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    if (event.type !== 'rateLimits' && event.type !== 'planUsage') return;
    const profile = this.#ctx.hooks.profileOf?.(session.id);
    if (profile) this.apply(profile, event.limits);
  }
}
