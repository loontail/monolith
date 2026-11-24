// The Permissions view's state (W3-07; docs/design/permissions.md): per chat, the rules its
// CLI reported at the last read, why the last read failed, and the view's filter. `read` is
// called only by an open, visible Permissions view (`PermissionReads`, on open and its
// Refresh click; ADR 0009 D1). Read-only (roadmap L2): there is no call that writes a rule.

import { SvelteMap } from 'svelte/reactivity';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, PermissionRules, SessionId } from '$lib/runtime/types';

/** One chat's rules as the view shows them. */
export interface ChatRules {
  /** The CLI's answer of the last read; null before one. */
  rules: PermissionRules | null;
  /** Why the last read failed (a too-soon read keeps the list and sets nothing). */
  error: CommandError | null;
  /** A read is on its way. */
  loading: boolean;
  /** The last read found no ready process (nothing was asked). */
  notRunning: boolean;
}

const EMPTY: ChatRules = { rules: null, error: null, loading: false, notRunning: false };

export interface PermissionsDeps {
  rt: () => Runtime;
  /** Shows the chat (when another one is open) with its panel on the Permissions tab. */
  openTab: (id: SessionId) => void;
}

export class PermissionsStore {
  readonly #deps: PermissionsDeps;
  readonly #chats = new SvelteMap<SessionId, ChatRules>();
  /** What the view lists: rules matching this (a tool name from a card, or what the user typed). */
  filter = $state('');

  constructor(deps: PermissionsDeps) {
    this.#deps = deps;
  }

  /** The chat's rules as last read (an empty entry before any read). */
  of(id: SessionId | null | undefined): ChatRules {
    return (id ? this.#chats.get(id) : undefined) ?? EMPTY;
  }

  /**
   * The read of an open Permissions view (on open, or its Refresh click). Only
   * `PermissionReads` calls it, for a view the user opened and sees.
   */
  async read(id: SessionId): Promise<void> {
    const before = this.of(id);
    if (before.loading) return;
    this.#chats.set(id, { ...before, loading: true });
    const result = await call(() => this.#deps.rt().permissions.rules(id));
    const now = this.of(id);
    if (result.status === 'ok')
      this.#chats.set(id, {
        rules: result.data ?? now.rules,
        error: null,
        loading: false,
        notRunning: result.data === null,
      });
    // Asked again within a second: nothing was written; the list stays.
    else if (result.error.code === 'tooSoon') this.#chats.set(id, { ...now, loading: false });
    else this.#chats.set(id, { ...now, error: result.error, loading: false });
  }

  /**
   * "View rules…" on a card: the chat panel's Permissions tab, filtered to the card's tool.
   * Opening the tab is what reads (the view's open), not this.
   */
  openFor(sessionId: SessionId, filter: string | null): void {
    this.filter = filter?.trim() ?? '';
    this.#deps.openTab(sessionId);
  }

  /** The chat left the app (deleted): its rules go. */
  forget(id: SessionId): void {
    this.#chats.delete(id);
  }
}
