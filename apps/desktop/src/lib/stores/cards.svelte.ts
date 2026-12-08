// Interaction cards of every chat, a sub-store of the
// session store: each chat's cards, the Inbox, the answer path, and what the user
// typed into a card before answering it (its draft). An answer is sent only from the
// user's click on a full card (hard constraint 4); events only update what the card shows (constraint 11).

import { SvelteSet } from 'svelte/reactivity';
import type { CardStatus, PlanMode } from '$lib/cards/model';
import type { QuestionDraft } from '$lib/cards/question';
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
   * placeholder that the close event replaces.
   */
  closedByAnswer?: boolean;
  /**
   * The runtime said the card is open: its list of open cards (`refresh`, `settle`), or its event as
   * it came, not one a replay of stored events rebuilt (a later part of the replay may close that
   * one). A chat that waits on such a card may show with it before its events are read (`ShownChat`).
   */
  live?: boolean;
}

/**
 * What the user typed or chose on an open card and has not sent: the card binds to it, so it
 * survives a chat switch, another card shown in its place and the card going while the user
 * types (answers stay). It goes once the card is answered.
 */
export interface CardDraft {
  /** An elicitation's form. */
  values: FormValues;
  /** What a Deny says to do instead (a permission card). */
  reason: string;
  /** Each question's choices and own words, by its field. */
  own: Record<string, QuestionDraft>;
  /** The question shown. */
  step: number;
  /** The mode a plan continues in after Approve. */
  planMode: PlanMode;
  /** What to change in a plan: sent with Keep planning, or after Approve as the next message. */
  feedback: string;
}

/**
 * How long a chat's view waits for the runtime to say which of its cards are open, ms: past it the
 * chat shows its cards as its events left them, and the answer corrects them in place. Shorter than
 * the moment after which a view shows its wait (LoadingState's `LATE_MS`), so no spinner comes and
 * goes meanwhile.
 */
export const ANSWER_WAIT_MS = 150;

/** A card that waits, or whose answer is on its way: what a chat's end closes. */
const closing = (c: CardEntry): boolean =>
  c.status === 'open' || c.status === 'sending' || c.closedByAnswer === true;

/** The tool call a card asks about (`payload.toolUseId`), or null. */
export function cardToolUseId(request: InteractionRequest): string | null {
  const p = request.payload;
  const id = p !== null && typeof p === 'object' && !Array.isArray(p) ? p.toolUseId : null;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** One chat's cards (`session.parts.cards`). */
export class SessionCards {
  cards = $state.raw<CardEntry[]>([]);
  /** Cards by the tool call they ask about (a tool row shows its answered card). */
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

  /** URL-mode elicitations their MCP server confirmed (`elicitationCompleted`). */
  readonly completed = new SvelteSet<string>();

  /** The card the user paged to, or the Inbox asked for; the oldest open one without it. */
  pick = $state<string | null>(null);

  get open(): CardEntry[] {
    return this.cards.filter((c) => c.status === 'open' || c.status === 'sending');
  }

  /** The card in the composer's place: the one picked while it is open, else the oldest. */
  get current(): CardEntry | null {
    const open = this.open;
    return open.find((c) => c.request.id === this.pick) ?? open[0] ?? null;
  }

  /** The open card before (`-1`) or after (`1`) the current one becomes the current one. */
  page(by: -1 | 1): void {
    const open = this.open;
    const at = open.findIndex((c) => c.request.id === this.current?.request.id);
    const next = open[at + by];
    if (next) this.pick = next.request.id;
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
   * card binds its text, form and reason box to it.
   */
  draft(request: InteractionRequest, initial: () => FormValues): CardDraft {
    const drafts = this.#ctx.live.get(request.sessionId)?.parts.cards.drafts;
    const known = drafts?.get(request.id);
    if (known) return known;
    const draft = $state<CardDraft>({
      values: initial(),
      reason: '',
      own: {},
      step: 0,
      planMode: 'default',
      feedback: '',
    });
    drafts?.set(request.id, draft);
    return draft;
  }

  /** The user's click on a full card. */
  async answer(requestId: string, answer: InteractionAnswer): Promise<boolean> {
    const entry = this.card(requestId);
    if (!entry || entry.status !== 'open') return false;
    const sessionId = entry.request.sessionId;
    this.set(sessionId, requestId, { status: 'sending', error: null });
    const result = await call(() => this.#ctx.rt().interactions.answer(requestId, answer));
    if (result.status === 'error') {
      // An event that came first (the card closed, the chat ended) keeps its status.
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

  /** The Inbox, Ctrl+J or a notification opened a card: its chat shows it and it takes the focus. */
  requestFocus(requestId: string): void {
    const entry = this.card(requestId);
    const part = entry ? this.#ctx.live.get(entry.request.sessionId)?.parts.cards : undefined;
    if (part) part.pick = requestId;
    this.focusRequest = requestId;
  }

  /** Picks up open cards (e.g. opened before this view attached). */
  async refresh(sessionId: SessionId | null): Promise<void> {
    const result = await call(() => this.#ctx.rt().interactions.open(sessionId));
    if (result.status !== 'ok') return;
    for (const request of result.data) this.#open(request);
  }

  /**
   * A chat's stored events were read, which rebuilt every card of its history: of those the replay
   * left open, the ones the runtime has open stay open and the others close, in one step once it
   * answered (a card that waits is never closed and opened again, so its chat never shows the
   * composer for a moment in its place). Then its dock knows its card (`cardsKnown`). An answer later
   * than `ANSWER_WAIT_MS` lets the chat show first, with its cards as the replay left them, and
   * corrects them in place when it comes. A card that opened since the replay ended stays as its
   * events leave it.
   */
  async settle(session: LiveSession): Promise<void> {
    const replayed = session.cards.filter(closing).map((c) => c.request.id);
    const late = setTimeout(() => (session.cardsKnown = true), ANSWER_WAIT_MS);
    const result = await call(() => this.#ctx.rt().interactions.open(session.id));
    clearTimeout(late);
    const open = result.status === 'ok' ? result.data : [];
    const ids = open.map((request) => request.id);
    // One the runtime has open and that waits as it did stays; any other the replay left closes.
    const stays = (c: CardEntry) =>
      ids.includes(c.request.id) && (c.status === 'open' || c.status === 'sending');
    const ending = session.cards.filter((c) => replayed.includes(c.request.id) && !stays(c));
    this.closeOpen(
      session,
      'sessionEnded',
      true,
      ending.map((c) => c.request.id),
    );
    for (const request of open) this.#open(request);
    this.#known(session);
  }

  #known(session: LiveSession): void {
    session.cardsKnown = true;
    this.syncCount(session);
  }

  #open(request: InteractionRequest): void {
    const session = this.#ctx.ensure(request.sessionId);
    const known = session.cards.find((c) => c.request.id === request.id);
    if (known) {
      // Re-attached: the replay closed it, the runtime says it is still open.
      if (known.status === 'sessionEnded')
        this.set(session.id, request.id, { status: 'open', request, live: true });
      // One the replay rebuilt, which the runtime says is open: the count stays as it is.
      else if (!known.live)
        session.cards = session.cards.map((c) => (c === known ? { ...c, live: true } : c));
    } else {
      session.cards = [
        ...session.cards,
        { request, status: 'open', answeredWith: null, error: null, live: true },
      ];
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

  /** Closes the chat's open cards, or of them those whose ids are `only`. */
  closeOpen(session: LiveSession, status: CardStatus, quiet = false, only?: readonly string[]): void {
    const ends = (c: CardEntry) => closing(c) && (only === undefined || only.includes(c.request.id));
    if (!session.cards.some(ends)) return;
    session.cards = session.cards.map((c) => (ends(c) ? { ...c, status, closedByAnswer: false } : c));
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
            {
              request: event.request,
              status: 'open',
              answeredWith: null,
              error: null,
              live: !session.replaying,
            },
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
