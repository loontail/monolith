// Attention (W3-11, AI-4; docs/design/attention.md): when a chat needs the user or finished, a
// Windows notification while the user is elsewhere; what the taskbar count, the tray icon and a
// quit are told; what a notification click and the tray's Inbox open; a limit that has reset. It
// reads every chat's live events after the session store's sub-stores (`sessions.observe`); a
// replay is history, never news.
//
// - Needs you: a card opened (once per card).
// - Finished: a turn completed, the chat is not working any more (a queued message keeps it
//   working), no card waits and no agent, workflow, MCP task or cloud session of it runs
//   (amendments CLM-52); while one runs it waits for the last one to end. A background command
//   or a watcher does not hold it back: a chat that started a dev server is finished while the
//   server runs. It also waits while the CLI says its session is `running`
//   (`session_state_changed`): after a background agent ends, the CLI runs a turn of its own to
//   deliver the result, and only then is the chat done. Scheduled wakeups and crons are not
//   tasks that run, so they do not hold it back.
// - Both only with their switch on. Whether the user is at the window is the core's to say, and only
//   the core's: the page's focus is not the window's (it leaves the page for a preview's frame or
//   the browser pane). It builds the text from the store (the chat's name and the tool only).
// - A limit's reset comes from the core, which says with it whether the UI tells it: a notice with
//   the same words, exactly when Windows did not.
// - A click (`activate`) only opens the chat and shows the card, or the Inbox: nothing here can
//   answer a card or write to a CLI (brief 8.4, C4). Nothing here names or offers an account (C5);
//   a limit's notice names its own.

import type { ToastTarget } from '$lib/attention/model';
import type { ChatEvent } from '$lib/chat/events';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { InteractionRequest, LimitReset, NotifyKind, SessionId } from '$lib/runtime/types';
import type { SessionPart } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

export interface AttentionDeps {
  readonly rt: () => Runtime;
  /** The kind's switch of "Notify when" is on. */
  enabled(kind: NotifyKind): boolean;
  /** The agents' work that runs in the chat now (the CLI's live set, no commands). */
  agentsRunning(id: SessionId): number;
  /** A click: the chat opens. False: it is gone. */
  openChat(id: SessionId): boolean;
  /** A click on a card's notification: the card scrolls into view in its chat. */
  showCard(requestId: string): void;
  /** The chat after the one on screen that waits for the user, and its oldest card. */
  nextWaiting(): { id: SessionId; requestId: string | null } | null;
  /**
   * The Inbox comes on screen: a click on a notification whose chat is not known or gone, Inbox in
   * the tray menu, and the next chat that needs the user when none does.
   */
  openInbox(): void;
  /** A limit has reset and Windows did not say it: said in the app. */
  limitNotice(reset: LimitReset): void;
  /** A chat's result said when its login ends (its account is read again when it differs). */
  expiryReported?(id: SessionId, at: number): void;
  /** A chat's CLI reported another version (the CLI facts are read again). */
  cliChanged?(): void;
}

/** Cards remembered as notified (older ones may notify again; they never reopen). */
const MAX_NOTIFIED = 500;

export class AttentionStore implements SessionPart {
  /** Cards already notified (not shown, so not reactive). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #notified = new Set<string>();
  /** Chats whose finished turn waits for their work to end. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #pending = new Set<SessionId>();
  /** What the core was told last ('': nothing yet). */
  #told = '';
  #stops: (() => void)[] = [];
  readonly #deps: AttentionDeps;

  constructor(deps: AttentionDeps) {
    this.#deps = deps;
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    if (session.replaying) return;
    switch (event.type) {
      case 'cardOpened':
        this.#needsYou(session, event.request);
        break;
      case 'turnCompleted':
        if (event.credentialExpiresAt !== null)
          this.#deps.expiryReported?.(session.id, event.credentialExpiresAt);
        this.#pending.add(session.id);
        break;
      case 'turnFailed':
        // A failed or interrupted turn is not "finished" (the chat shows why).
        if (event.credentialExpiresAt !== null)
          this.#deps.expiryReported?.(session.id, event.credentialExpiresAt);
        this.#pending.delete(session.id);
        break;
      case 'cliVersionChanged':
        this.#deps.cliChanged?.();
        break;
      default:
        break;
    }
    if (this.#pending.has(session.id)) this.#finishIfDone(session);
  }

  #needsYou(session: LiveSession, request: InteractionRequest): void {
    if (this.#notified.has(request.id)) return;
    if (this.#notified.size >= MAX_NOTIFIED) this.#notified.clear();
    this.#notified.add(request.id);
    // The card is the news; the turn's end that may follow is not.
    this.#pending.delete(session.id);
    this.#notify('needsYou', session.id, request.id);
  }

  #finishIfDone(session: LiveSession): void {
    if (session.working) return;
    if (session.openCards.length > 0) {
      this.#pending.delete(session.id);
      return;
    }
    if (this.#deps.agentsRunning(session.id) > 0) return;
    // The CLI goes on by itself (a task notification's turn follows); its `idle` says done.
    if (session.parts.activity.cliState === 'running') return;
    this.#pending.delete(session.id);
    this.#notify('finished', session.id, null);
  }

  #notify(kind: NotifyKind, sessionId: SessionId, requestId: string | null): void {
    if (!this.#deps.enabled(kind)) return;
    void call(() => this.#deps.rt().attention.notify(kind, sessionId, requestId));
  }

  /**
   * Tells the core what the user should know of, when it changed: the chats that wait, whether
   * something works, and the files that are not saved.
   */
  sync(needsYou: number, working: boolean, unsaved: number): void {
    const count = (n: number) => Math.max(0, Math.floor(n));
    const facts = [count(needsYou), working, count(unsaved)] as const;
    const told = facts.join(' ');
    if (told === this.#told) return;
    this.#told = told;
    void call(() => this.#deps.rt().attention.state(...facts)).then((result) => {
      // Not heard: the next call says it again, also when nothing changed since.
      if (result.status === 'error' && this.#told === told) this.#told = '';
    });
  }

  /** A notification click: the chat opens and, for a card, the card shows; else the Inbox. */
  activate(target: ToastTarget): void {
    if (target.sessionId === null || !this.#deps.openChat(target.sessionId)) this.#deps.openInbox();
    else if (target.requestId) this.#deps.showCard(target.requestId);
  }

  /**
   * Ctrl+J: the next chat that needs the user, the longest wait first and around, with its card;
   * the Inbox when none waits. It opens only, as a notification click does.
   */
  openNext(): void {
    const next = this.#deps.nextWaiting();
    if (!next || !this.#deps.openChat(next.id)) this.#deps.openInbox();
    else if (next.requestId) this.#deps.showCard(next.requestId);
  }

  /** A limit has reset: the core says who tells it. */
  onLimitReset(reset: LimitReset): void {
    if (reset.notice) this.#deps.limitNotice(reset);
  }

  /** Follows notification clicks, limit resets and the tray (once; after the runtime is chosen). */
  listen(): void {
    if (this.#stops.length > 0) return;
    const port = this.#deps.rt().attention;
    this.#stops = [
      port.onActivated((target) => this.activate(target)),
      port.onLimitReset((reset) => this.onLimitReset(reset)),
      port.onOpenInbox(() => this.#deps.openInbox()),
    ];
  }

  stop(): void {
    for (const stop of this.#stops) stop();
    this.#stops = [];
  }
}
