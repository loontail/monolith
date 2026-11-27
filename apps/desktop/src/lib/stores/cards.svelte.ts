// Interaction cards of every chat (docs/design/chat-structured.md 3), a sub-store of the
// session store (W2-00b): each chat's cards, the Inbox, the answer path, and what the user
// typed into a card before answering it (its draft, CU-08). An answer is sent only from the
// user's click on a full card (brief 8.4, C4); events only update what the card shows (C11).

import { SvelteSet } from 'svelte/reactivity';
import type { CardStatus } from '$lib/cards/model';
import type { FormValues } from '$lib/cards/schemaForm';
import type { AnswerRecord, ChatEvent } from '$lib/chat/events';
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
  /** What was answered, once the runtime said. */
  record?: AnswerRecord | null;
  error: CommandError | null;
  /**
   * The answer came back `notOpen` before the event that closed the card: its status is a
   * placeholder that the close event replaces (BT-16).
   */
  closedByAnswer?: boolean;
}

/**
 * What the user typed into an open card and has not sent: the card view binds to it, so it
 * survives a chat switch and the windowed list unmounting the card (CU-08). It goes once the
 * card is answered.
 */
export interface CardDraft {
  /** The free text of a deny-kind option (deny reason, plan feedback, own-words reply). */
  message: string;
  /** The question or elicitation form. */
  values: FormValues;
  /** The permission card's reason box is open. */
  reasonOpen: boolean;
  /** A question's own words after "Other…", by field (only with QUESTION_FREE_TEXT_VERIFIED). */
  other: Record<string, string>;
  /** The mode a plan continues in after Approve (ux-audit P1-6). */
  planMode: 'default' | 'acceptEdits' | 'auto';
}

/** The tool call a card asks about (`payload.toolUseId`), or null. */
export function cardToolUseId(request: InteractionRequest): string | null {
  const p = request.payload;
  const id = p !== null && typeof p === 'object' && !Array.isArray(p) ? p.toolUseId : null;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** One chat's cards (`session.parts.cards`). */
export class SessionCards {
  cards = $state.raw<CardEntry[]>([]);
  /** Cards by the tool call they ask about (a tool row shows its answered card, P0-4). */
  readonly byTool: Readonly<Record<string, CardEntry>> = $derived.by(() => {
    const out: Record<string, CardEntry> = {};
    for (const card of this.cards) {
      const id = cardToolUseId(card.request);
      if (id) out[id] = card;
    }
    return out;
  });
  /** Drafts by request id; each draft is reactive itself, the index is not state. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly drafts = new Map<string, CardDraft>();

  /** URL-mode elicitations their MCP server confirmed (`elicitationCompleted`, W3-07). */
  readonly completed = new SvelteSet<string>();

  get open(): CardEntry[] {
    return this.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }

  /** A server confirmed the elicitation `id` (shown on its answered card). */
  completeElicitation(id: string): void {
    if (this.completed.size >= 500) this.completed.clear();
    this.completed.add(id);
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

  /** The card that asked about a tool call, in any open chat. */
  forTool(toolUseId: string): CardEntry | undefined {
    for (const session of this.#ctx.live.values()) {
      const entry = session.parts.cards.byTool[toolUseId];
      if (entry) return entry;
    }
    return undefined;
  }

  card(requestId: string): CardEntry | undefined {
    for (const session of this.#ctx.live.values()) {
      const entry = session.cards.find((c) => c.request.id === requestId);
      if (entry) return entry;
    }
    return undefined;
  }

  /**
   * The draft of a card, created on its first view from the form's initial values; the
   * card binds its text, form and reason box to it (CU-08).
   */
  draft(request: InteractionRequest, initial: () => FormValues): CardDraft {
    const drafts = this.#ctx.live.get(request.sessionId)?.parts.cards.drafts;
    const known = drafts?.get(request.id);
    if (known) return known;
    const draft = $state<CardDraft>({
      message: '',
      values: initial(),
      reasonOpen: false,
      other: {},
      planMode: 'default',
    });
    drafts?.set(request.id, draft);
    return draft;
  }

  /** The user's click on a full card (brief 8.4). */
  async answer(requestId: string, answer: InteractionAnswer): Promise<boolean> {
    const entry = this.card(requestId);
    if (!entry || entry.status !== 'open') return false;
    const sessionId = entry.request.sessionId;
    this.set(sessionId, requestId, { status: 'sending', error: null });
    const result = await call(() => this.#ctx.rt().interactions.answer(requestId, answer));
    if (result.status === 'error') {
      // An event that came first (the card closed, the chat ended) keeps its status (BT-16).
      if (this.card(requestId)?.status !== 'sending') return false;
      // A request that is not open any more is read-only now, until its close event says
      // why; anything else can be tried again by the user.
      if (result.error.code === 'notOpen')
        this.set(sessionId, requestId, { status: 'closed', error: null, closedByAnswer: true });
      else this.set(sessionId, requestId, { status: 'open', error: result.error });
      return false;
    }
    const scope = entry.request.options.find((o) => o.id === answer.optionId)?.scope ?? null;
    this.#ctx.live.get(sessionId)?.parts.cards.drafts.delete(requestId);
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
    const closing = (c: CardEntry) =>
      c.status === 'open' || c.status === 'sending' || c.closedByAnswer === true;
    if (!session.cards.some(closing)) return;
    session.cards = session.cards.map((c) => (closing(c) ? { ...c, status, closedByAnswer: false } : c));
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
        this.set(session.id, event.requestId, {
          status: 'answered',
          answeredWith: event.optionId,
          record: event.record,
        });
        break;
      case 'cardClosed': {
        const entry = session.cards.find((c) => c.request.id === event.requestId);
        if (entry && (entry.status === 'open' || entry.status === 'sending' || entry.closedByAnswer)) {
          const status: CardStatus =
            event.reason === 'expired'
              ? 'expired'
              : event.reason === 'sessionEnded'
                ? 'sessionEnded'
                : event.reason === 'completed'
                  ? 'completed'
                  : 'closed';
          this.set(session.id, event.requestId, { status, closedByAnswer: false });
        }
        break;
      }
      case 'elicitationCompleted':
        session.parts.cards.completeElicitation(event.elicitationId);
        break;
      default:
        break;
    }
  }
}
