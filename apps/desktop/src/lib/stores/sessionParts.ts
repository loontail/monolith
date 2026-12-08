// The contract between the session store (sessions.svelte.ts) and its sub-stores:
// cards, options, home, activity and extensions, one file each. A sub-store keeps its own
// per-session state in a part of LiveSession (`session.parts.<area>`) and reads its events
// in `onEvent`; it reaches the runtime and the rest of the store only through this context.
// Everything here runs on the user's action or on an event; nothing sends on its own (hard constraint 4).

import type { SvelteMap } from 'svelte/reactivity';
import type { ChatEvent, ChatState, McpServer, SlashCommand } from '$lib/chat/events';
import type { DraftAttachment } from '$lib/chat/composer';
import type { Runtime } from '$lib/runtime/ports';
import type { Effort, ProjectId, Result, SessionEvent, SessionId, WorktreeId } from '$lib/runtime/types';
import type { LiveSession, SessionHooks, TrustPrompt } from './sessions.svelte';

export type SessionAction =
  'interrupt' | 'stop' | 'retry' | 'model' | 'mode' | 'effort' | 'rename' | 'stopIdle';

/** What the init event told about the running CLI. */
export interface InitInfo {
  model: string | null;
  permissionMode: string | null;
  cwd: string | null;
  /** The `/` menu: from the init event, then the richer `commandsChanged` list. */
  commands: SlashCommand[];
  tools: string[];
  mcpServers: McpServer[];
  /** The effort the CLI runs with (chosen when the chat started). */
  effort: Effort | null;
}

export const emptyInit = (): InitInfo => ({
  model: null,
  permissionMode: null,
  cwd: null,
  commands: [],
  tools: [],
  mcpServers: [],
  effort: null,
});

/** What a sub-store may use of the session store. */
export interface SessionsContext {
  readonly rt: () => Runtime;
  readonly hooks: SessionHooks;
  readonly live: SvelteMap<SessionId, LiveSession>;
  /** The chat's live state, created on first use. */
  ensure(id: SessionId): LiveSession;
  /** Sets the chat's state; the sidebar row follows live states only. */
  setState(session: LiveSession, state: ChatState, reason: string | null, ts?: number): void;
  /** Runs one control action (one at a time per chat); a failure lands in `actionError`. */
  action(session: LiveSession, action: SessionAction, run: () => Promise<Result<unknown>>): Promise<boolean>;
  /** The same, with the runtime's answer; null when another action of the chat is pending. */
  control<T>(
    session: LiveSession,
    action: SessionAction,
    run: () => Promise<Result<T>>,
  ): Promise<Result<T> | null>;
  /**
   * Sends a message from the user's Enter or click: what the user wrote (`send`, a refused one goes
   * back to the draft, before what was typed meanwhile), or one the app wrote for the click
   * (`command`, as a session command goes: the draft stays as it is, a refused one goes only into an
   * empty box, and the trust gate sends exactly it again).
   */
  send(
    session: LiveSession,
    text: string,
    attachments: DraftAttachment[],
    via?: 'send' | 'command',
  ): Promise<boolean>;
  /**
   * Opens the trust gate; `resume` runs only on the user's "Trust". With the
   * chat a send or retry continues, the gate also lists its session mods; with a worktree
   * (a new chat in it), the gate looks at the worktree's own folder.
   */
  askTrust(
    projectId: ProjectId,
    then: TrustPrompt['then'],
    resume: () => Promise<unknown>,
    sessionId?: SessionId | null,
    worktreeId?: WorktreeId | null,
  ): void;
  /** Where a runtime channel delivers a chat's events. */
  onEvents(batch: SessionEvent[]): void;
  /**
   * Runs a call that may change the user's own setup (the adopted default login): asks once
   * per account and run of the app when the core refuses with `ownSetupConfirm`; null: not
   * confirmed, nothing ran.
   */
  ownSetup<T>(id: SessionId, run: (confirmed: boolean) => Promise<Result<T>>): Promise<Result<T> | null>;
}

/** A sub-store: reads the chat events of its area (after the session store's own). */
export interface SessionPart {
  onEvent?(session: LiveSession, event: ChatEvent): void;
}
