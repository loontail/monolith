// Bypass permissions in a chat, in any folder (hard constraint 7), a sub-store of the
// session store: each chat's opt-in as the runtime reports it, the opt-in's question (at the
// permission plate, bypass/BypassConfirm), and the two clicks that change it. The question comes
// each time the user turns the opt-in on; only its "Turn on" click reaches the runtime, and "Turn
// off". New chat's question is the draft's: its "Turn on" picks Bypass for the chat the draft
// starts, which starts with the opt-in (stores/home.svelte.ts). Events only update what the UI
// shows (constraint 11); nothing here turns bypass on by itself.

import { chosenMode, type LiveBypass } from '$lib/bypass/model';
import type { ChatEvent } from '$lib/chat/events';
import {
  BYPASS_MODE,
  type BypassResult,
  type ChatMode,
  type ChatOptions,
  type CommandError,
  type SessionId,
} from '$lib/runtime/types';
import type { SessionPart, SessionsContext } from './sessionParts';
import type { LiveSession } from './sessions.svelte';

/** One chat's bypass state (`session.parts.bypass`). */
export class SessionBypass {
  /** The runtime told this chat's opt-in in this run (its replay or a change). */
  known = $state(false);
  /** The chat's opt-in. */
  optIn = $state(false);
  /** A process launched with the other setting runs: it restarts at the next message. */
  restartPending = $state(false);
  /** Whether the running process got the opt-in's flag; null before it started in this run. */
  flag = $state<boolean | null>(null);
}

/** The opt-in's question of one chat, or of New chat's draft (`sessionId` null). */
export interface BypassPrompt {
  sessionId: SessionId | null;
  busy: boolean;
  error: CommandError | null;
  /** The draft's "Turn on": the chat it starts starts in Bypass. */
  draft?: () => void;
}

export class BypassStore implements SessionPart {
  /** The question on screen, if any. */
  prompt = $state.raw<BypassPrompt | null>(null);

  readonly #ctx: SessionsContext;
  /** The mode chip's pick (the options sub-store), for Bypass after the opt-in. */
  readonly #pick: (id: SessionId, mode: ChatMode) => Promise<void>;

  constructor(ctx: SessionsContext, pick: (id: SessionId, mode: ChatMode) => Promise<void>) {
    this.#ctx = ctx;
    this.#pick = pick;
  }

  /** Bypass picked before the opt-in: its question, at the plate. Nothing reaches the runtime. */
  ask(id: SessionId): void {
    this.prompt = { sessionId: id, busy: false, error: null };
  }

  /**
   * Bypass in New chat's mode menu: the question for the chat the draft starts; its "Turn on" runs
   * `pick`. Nothing reaches the runtime until that chat starts.
   */
  askDraft(pick: () => void): void {
    this.prompt = { sessionId: null, busy: false, error: null, draft: pick };
  }

  /** Cancel, Esc or a click outside: nothing changes. */
  cancel(): void {
    if (this.prompt?.busy) return;
    this.prompt = null;
  }

  /**
   * "Turn on" in the question, the user's click: the chat's opt-in, then the pick that asked it
   * (Bypass), as one action. The question goes at once and the plate shows Bypass on its way while
   * the opt-in (and the restart it may take) runs. A refusal (policy, a removed worktree) brings
   * the question back with the runtime's reason.
   */
  async confirm(): Promise<boolean> {
    const prompt = this.prompt;
    if (!prompt || prompt.busy) return false;
    const id = prompt.sessionId;
    this.prompt = null;
    if (id === null) {
      prompt.draft?.();
      return prompt.draft !== undefined;
    }
    const session = this.#ctx.ensure(id);
    const part = session.parts.options;
    const picked: ChatOptions = { ...part.options, permissionMode: BYPASS_MODE };
    const shown = part.pending === null ? { kind: 'mode' as const, options: picked } : null;
    if (shown) part.pending = shown;
    let result: BypassResult | null = null;
    const ok = await this.#ctx.action(session, 'mode', async () => {
      const r = await this.#ctx.rt().sessions.setBypassOptIn(id, true);
      if (r.status === 'ok') result = r.data;
      return r;
    });
    if (shown && part.pending === shown) part.pending = null;
    if (!ok || !result) {
      this.prompt = { ...prompt, busy: false, error: session.actionError };
      session.actionError = null;
      return false;
    }
    this.#apply(session, result);
    await this.#pick(id, BYPASS_MODE);
    return true;
  }

  /** "Turn off Bypass for this chat" in the mode menu, the user's click. */
  async turnOff(id: SessionId): Promise<boolean> {
    const session = this.#ctx.ensure(id);
    let result: BypassResult | null = null;
    const ok = await this.#ctx.action(session, 'mode', async () => {
      const r = await this.#ctx.rt().sessions.setBypassOptIn(id, false);
      if (r.status === 'ok') result = r.data;
      return r;
    });
    if (ok && result) this.#apply(session, result);
    return ok;
  }

  #apply(session: LiveSession, result: BypassResult): void {
    const part = session.parts.bypass;
    part.known = true;
    part.optIn = result.optIn;
    part.restartPending = result.restartAtNextMessage;
    // Turning it off leaves Bypass for Manual (the runtime says which mode it is now).
    if (!result.optIn && session.options.permissionMode === BYPASS_MODE)
      session.options = { ...session.options, permissionMode: result.permissionMode as ChatMode };
  }

  onEvent(session: LiveSession, event: ChatEvent): void {
    const part = session.parts.bypass;
    switch (event.type) {
      case 'replayDone':
        if (event.bypassOptIn !== undefined) {
          part.known = true;
          part.optIn = event.bypassOptIn;
        }
        break;
      case 'bypassChanged':
        part.known = true;
        part.optIn = event.optIn;
        // A replayed change says nothing about the process running now.
        if (!session.replaying) part.restartPending = event.restartAtNextMessage;
        break;
      case 'processStarted':
        if (session.replaying || !event.bypass) break;
        part.flag = event.bypass.flag;
        // Not known yet in this run (a new chat before its start's answer): the opt-in the process
        // launched with is the chat's.
        if (!part.known) {
          part.known = true;
          part.optIn = event.bypass.optIn;
        }
        part.restartPending = event.bypass.optIn !== part.optIn;
        break;
      case 'processExited':
        if (!session.replaying) part.restartPending = false;
        break;
      // In another account the chat starts without the opt-in; its undo puts back the
      // one it had. A replay's end says the opt-in now in any case.
      case 'accountMoved':
        part.known = true;
        part.optIn = false;
        break;
      case 'accountMoveUndone':
        if (event.bypassOptIn === undefined) break;
        part.known = true;
        part.optIn = event.bypassOptIn;
        break;
      default:
        break;
    }
  }
}

/** What this run knows of a chat's bypass, for `isBypassChat` ($lib/bypass/model). */
export function liveBypass(session: LiveSession | undefined): LiveBypass | null {
  if (!session) return null;
  const part = session.parts.bypass;
  return {
    known: part.known,
    optIn: part.optIn,
    mode: chosenMode(session.options.permissionMode, session.init?.permissionMode),
  };
}
