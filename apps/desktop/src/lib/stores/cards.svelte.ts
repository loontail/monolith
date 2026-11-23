// Interaction cards of every chat (docs/design/chat-structured.md 3), a sub-store of the
// session store (W2-00b): each chat's cards, the Inbox, and the answer path. An answer is
// sent only from the user's click on a full card (brief 8.4, C4); events only update what
// the card shows (C11).

import type { CardStatus } from '$lib/cards/model';
import type { ChatEvent } from '$lib/chat/events';
import { call } from '$lib/runtime';
import type { CommandError, InteractionAnswer, InteractionRequest, SessionId } from '$lib/runtime/types';
import type { SessionPart, SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

export interface CardEntry {
  request: InteractionRequest;
  status: CardStatus;
  /** The option the user picked, for the read-only "Answered" line. */
  answeredWith: string | null;
  /** Where the user chose to save an "always" rule (the option's own scope or another). */
  answeredScope?: string | null;
  error: CommandError | null;
}

/** One chat's cards (`session.parts.cards`). */
export class SessionCards {
  cards = $state.raw<CardEntry[]>([]);

  get open(): CardEntry[] {
    return this.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }
}

export class CardsStore implements SessionPart {
  /** The card the Inbox asked to show (scrolled into view and focused once). */
  focusRequest = $state<string | null>(null);

  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /** Every card that waits for the user, oldest first (the Inbox). */
  get inbox(): CardEntry[] {
    const out: CardEntry[] = [];
    for (const session of this.#ctx.live.values()) out.push(...session.openCards);
    return out;
  }

  card(requestId: string): CardEntry | undefined {
    for (const session of this.#ctx.live.values()) {
      const entry = session.cards.find((c) => c.request.id === requestId);
      if (entry) return entry;
    }
    return undefined;
  }

  /** The user's click on a full card (brief 8.4). */
  async answer(requestId: string, answer: InteractionAnswer): Promise<boolean> {
    const entry = this.card(requestId);
    if (!entry || entry.status !== 'open') return false;
    const sessionId = entry.request.sessionId;
    this.set(sessionId, requestId, { status: 'sending', error: null });
    const result = await call(() => this.#ctx.rt().interactions.answer(requestId, answer));
    if (result.status === 'error') {
      // A closed request is read-only now; anything else can be tried again by the user.
      const closed = result.error.code === 'notOpen';
      this.set(sessionId, requestId, {
        status: closed ? 'expired' : 'open',
        error: closed ? null : result.error,
      });
      return false;
    }
    const scope = entry.request.options.find((o) => o.id === answer.optionId)?.scope ?? null;
    this.set(sessionId, requestId, {
      status: 'answered',
      answeredWith: answer.optionId,
      answeredScope: answer.destination ?? scope,
    });
    return true;
  }

  /** The Inbox opened a card: the chat view scrolls to it. */
  requestFocus(requestId: string): void {
    this.focusRequest = requestId;
  }

  /** Picks up open cards (e.g. opened before this view attached). */
  async refresh(sessionId: SessionId | null): Promise<void> {
    const result = await call(() => this.#ctx.rt().interactions.open(sessionId));
    if (result.status !== 'ok') return;
    for (const request of result.data) this.#open(request);
  }

  #open(request: InteractionRequest): void {
    const session = this.#ctx.ensure(request.sessionId);
    const known = session.cards.find((c) => c.request.id === request.id);
    if (known) {
      // Re-attached: the replay closed it, the runtime says it is still open.
      if (known.status === 'sessionEnded') this.set(session.id, request.id, { status: 'open', request });
    } else {
      session.cards = [...session.cards, { request, status: 'open', answeredWith: null, error: null }];
      this.syncCount(session);
    }
    // Its place in the conversation comes from the replay; one the replay lacks goes last.
    if (session.attached && !session.timeline.get(`card:${request.id}`))
      session.timeline.apply([
        { type: 'cardOpened', request, seq: 0, ts: Date.now(), itemId: null } satisfies ChatEvent,
      ]);
  }

  set(sessionId: SessionId, requestId: string, patch: Partial<CardEntry>): void {
    const session = this.#ctx.live.get(sessionId);
    if (!session) return;
    session.cards = session.cards.map((c) => (c.request.id === requestId ? { ...c, ...patch } : c));
    this.syncCount(session);
  }

  closeOpen(session: LiveSession, status: CardStatus, quiet = false): void {
    if (!session.cards.some((c) => c.status === 'open' || c.status === 'sending')) return;
    session.cards = session.cards.map((c) =>
      c.status === 'open' || c.status === 'sending' ? { ...c, status } : c,
    );
    if (!quiet) this.syncCount(session);
  }

  syncCount(session: LiveSession): void {
    // A replay rebuilds old cards; the count follows once it ended.
    if (session.replaying) return;
    this.#ctx.hooks.patchSession(session.id, { openInteractions: session.openCards.length });
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    switch (event.type) {
      case 'cardOpened': {
        const known = session.cards.some((c) => c.request.id === event.request.id);
        if (!known) {
          session.cards = [
            ...session.cards,
            { request: event.request, status: 'open', answeredWith: null, error: null },
          ];
          this.syncCount(session);
        }
        break;
      }
      case 'cardAnswered':
        this.set(session.id, event.requestId, { status: 'answered', answeredWith: event.optionId });
        break;
      case 'cardClosed': {
        const entry = session.cards.find((c) => c.request.id === event.requestId);
        if (entry && (entry.status === 'open' || entry.status === 'sending')) {
          const status: CardStatus =
            event.reason === 'expired'
              ? 'expired'
              : event.reason === 'sessionEnded'
                ? 'sessionEnded'
                : 'closed';
          this.set(session.id, event.requestId, { status });
        }
        break;
      }
      default:
        break;
    }
  }
}
