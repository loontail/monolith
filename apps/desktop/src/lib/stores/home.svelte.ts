// New chat's draft and its start, a sub-store of the session
// store: one click or Enter starts the chat and sends its first message, text, files or both; a
// refused start keeps text and files and says why. Nothing starts later on its own (hard constraint 4).
//
// The draft (text, files and the chips' picks) lives here, not in the component, so it survives
// opening a chat and coming back. The first pick of a model that bills usage credits asks once;
// a chat started from a confirmed draft counts as confirmed.
//
// The account's and the worktree's picks belong to the draft too: they
// choose for this one chat in this one project, and end when the project changes or the chat starts.
//
// So does Bypass (hard constraint 7): turned on in Monolith's own question for the chat this draft
// starts, in its project under its account, it is never remembered and never a default. It holds
// that account for the draft (the one the question was answered for), and the chat starts with the
// opt-in whatever mode is picked by then, so it switches to and from Bypass at once. Another project
// or account picked, or the start, ends it; the next Bypass asks again.

import type { DraftAttachment } from '$lib/chat/composer';
import { isFable } from '$lib/chat/models';
import type { SessionListItem } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import {
  BYPASS_MODE,
  DEFAULT_OPTIONS,
  type ChatMode,
  type ChatOptions,
  type CommandError,
  type ModelInfo,
  type Effort,
  type ProfileId,
  type ProjectId,
  type Result,
  type SessionId,
  type WorktreeId,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import type { SessionsContext } from './sessionParts';

export interface StartRequest {
  projectId: ProjectId;
  profileId: ProfileId;
  options: ChatOptions;
  text: string;
  attachments: DraftAttachment[];
  /** Start in this Monolith worktree: its folder asks for its own trust. */
  worktreeId?: WorktreeId | null;
  /** The chat whose summary this one starts with (the hand-off). */
  handoffFrom?: SessionId | null;
  /** The user turned Bypass on for this chat in its question: it starts with the opt-in. */
  bypass?: boolean;
  /** The chat exists and its first message is on its way (the view opens it). */
  onStarted?: (id: SessionId) => void;
}

/** A chat's name from its first message, as the core names it (sessions/lifecycle.rs `title_from`). */
export function titleFrom(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .find((l) => l.trim() !== '')
      ?.trim() ?? '';
  const chars = [...line.replace(/\p{Cc}/gu, '')];
  return chars.slice(0, 80).join('') + ([...line].length > 80 ? '…' : '');
}

/** What the list says of a new chat beside its request: its account, its folder, a hand-off's source. */
export interface StartedFacts {
  readonly profile: { readonly providerId: string; readonly label: string; readonly color: string } | null;
  readonly projectPath: string;
  /** The stored title of the chat a hand-off continues. */
  readonly sourceTitle?: string | null;
}

/**
 * The list's row of chat `id`, just started from `request`, as the core lists it once its first
 * message went (a hand-off under its source's name, any other chat named by its first line): until
 * the list is read again.
 */
export function startedRow(
  id: SessionId,
  request: StartRequest,
  { profile, projectPath, sourceTitle = null }: StartedFacts,
  now: number = Date.now(),
): SessionListItem {
  return {
    session: {
      id,
      providerId: profile?.providerId ?? 'claude',
      profileId: request.profileId,
      projectId: request.projectId,
      worktreeId: request.worktreeId ?? null,
      vendorSessions: [],
      title: request.handoffFrom ? (sourceTitle ?? '') : titleFrom(request.text),
      status: { state: 'starting' },
      parentSessionId: request.handoffFrom ?? null,
      createdAt: now,
      archived: false,
      startedIdentity: null,
      fork: null,
      moves: [],
    },
    projectPath,
    profileLabel: profile?.label ?? '',
    profileColor: profile?.color ?? '',
    lastEventAt: now,
    openInteractions: 0,
    runningSubagents: 0,
    interrupted: false,
    bypass: request.bypass === true && request.options.permissionMode === BYPASS_MODE,
    limitStop: null,
  };
}

export class HomeStore {
  /** A home-composer start in flight. */
  starting = $state(false);
  /** Why the last home-composer start was refused (shown above the composer). */
  startError = $state.raw<CommandError | null>(null);
  /** The start that was refused (its account names the cap refusal; it can run once more). */
  refused = $state.raw<StartRequest | null>(null);

  /** The draft's text. */
  draft = $state('');
  /** The draft's images. */
  attachments = $state.raw<DraftAttachment[]>([]);
  /** The draft's chips: what the chat starts with. */
  options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  /** The user confirmed Fable once for this draft. */
  fableConfirmed = $state(false);
  /** A Fable pick that waits for the user's confirmation: its model value. */
  fableAsk = $state.raw<{ model: string | null } | null>(null);
  /** The account picked for this draft, in this project (null: `resolveAccount` decides). */
  accountPick = $state.raw<{ id: ProfileId; projectId: ProjectId | null } | null>(null);
  /** The draft's model is not offered for the chosen account: it fell back to the default. */
  modelDropped = $state<{ account: string; model: string } | null>(null);
  /** The worktree picked for this draft, in this project (null: the project's own folder). */
  worktreePick = $state.raw<{ id: WorktreeId; projectId: ProjectId } | null>(null);
  /** Bypass, turned on in its dialog for the chat this draft starts there (module docs). */
  bypass = $state.raw<{ projectId: ProjectId; profileId: ProfileId } | null>(null);
  /** The user picked a model or an effort for this draft: the remembered defaults do not apply. */
  #picked = false;
  /** The remembered defaults were applied to this draft: a later change of a setting is no pick. */
  #defaulted = false;

  readonly #ctx: SessionsContext;
  readonly #markFable: (id: SessionId) => void;
  /**
   * Every chat's events, for the life of its channel. Made once: a closure made in `launch` would
   * share that call's scope, and so keep its request, the `onStarted` of the view that sent it and
   * with it that whole view, for as long as the chat's channel lives.
   */
  readonly #onEvents = (batch: Parameters<SessionsContext['onEvents']>[0]) => this.#ctx.onEvents(batch);

  constructor(ctx: SessionsContext, markFable: (id: SessionId) => void = () => {}) {
    this.#ctx = ctx;
    this.#markFable = markFable;
  }

  // -------------------------------------------------------------------------------------
  // The draft

  editDraft(text: string): void {
    this.draft = text;
  }

  addAttachments(added: DraftAttachment[]): void {
    this.attachments = [...this.attachments, ...added];
  }

  /** The draft holds something to send: text or files. */
  get sendable(): boolean {
    return this.draft.trim() !== '' || this.attachments.length > 0;
  }

  removeAttachment(id: string): void {
    this.attachments = this.attachments.filter((a) => a.id !== id);
  }

  setOptions(patch: Partial<ChatOptions>): void {
    this.options = { ...this.options, ...patch };
  }

  /**
   * The model menu's pick for the draft. The draft's first Fable pick asks first; nothing
   * changes until the user confirms. Returns whether it asked.
   */
  pickModel(model: string | null, catalog: readonly ModelInfo[]): boolean {
    const asks = isFable(catalog, model) && !this.fableConfirmed && !isFable(catalog, this.options.model);
    if (asks) {
      this.fableAsk = { model };
      return true;
    }
    this.fableAsk = null;
    this.modelDropped = null;
    this.#picked = true;
    this.setOptions({ model });
    return false;
  }

  /**
   * The mode menu's pick for the draft. The draft's opt-in of Bypass stays: Bypass picked again does
   * not ask again.
   */
  pickMode(mode: ChatMode): void {
    this.setOptions({ permissionMode: mode });
  }

  /**
   * "Turn on" in New chat's question about Bypass (the user's click): the chat this draft starts in
   * `projectId` under `profileId` starts with the opt-in, in Bypass. The draft keeps that account:
   * where none was picked, the one New chat chooses by itself may change meanwhile (it follows the
   * latest chats), and the opt-in was given for this one.
   */
  pickBypass(projectId: ProjectId, profileId: ProfileId): void {
    this.bypass = { projectId, profileId };
    if (this.pickFor(projectId) === null) this.accountPick = { id: profileId, projectId };
    this.setOptions({ permissionMode: BYPASS_MODE });
  }

  /** The draft's Bypass holds for a chat of `profileId` in `projectId`. */
  bypassIn(projectId: ProjectId | null, profileId: ProfileId | null): boolean {
    return this.bypass !== null && this.bypass.projectId === projectId && this.bypass.profileId === profileId;
  }

  /** The effort menu's pick for the draft. */
  pickEffort(effort: Effort | null, ultracode: boolean): void {
    this.#picked = true;
    this.setOptions({ effort, ultracode });
  }

  /**
   * The model and effort the last new chat used, once per draft, unless it picked its own already.
   * A model the account does not offer was dropped since: it does not come back.
   */
  useDefaults(defaults: { model: string | null; effort: Effort | null; ultracode: boolean }): void {
    if (this.#picked || this.#defaulted) return;
    this.#defaulted = true;
    this.setOptions(defaults);
  }

  /** "Use Fable": confirmed for this draft, and the pick is the draft's model. */
  confirmFable(): void {
    const ask = this.fableAsk;
    this.fableAsk = null;
    if (!ask) return;
    this.fableConfirmed = true;
    this.#picked = true;
    this.setOptions({ model: ask.model });
  }

  /** "Keep": nothing changes. */
  cancelFable(): void {
    this.fableAsk = null;
  }

  /** The account the user picked for the draft, in the project it stands in. */
  pickAccount(id: ProfileId, projectId: ProjectId | null): void {
    this.accountPick = { id, projectId };
    this.modelDropped = null;
    if (this.bypass?.profileId !== id) this.bypass = null;
  }

  /** The draft stands in this project now: picks made in another one are over. */
  inProject(projectId: ProjectId | null): void {
    if (this.accountPick && this.accountPick.projectId !== projectId) this.accountPick = null;
    if (this.worktreePick && this.worktreePick.projectId !== projectId) this.worktreePick = null;
    if (this.bypass && this.bypass.projectId !== projectId) this.bypass = null;
  }

  /** The branch plate's pick of a worktree (null: the project's own folder). */
  pickWorktree(projectId: ProjectId, id: WorktreeId | null): void {
    this.worktreePick = id === null ? null : { id, projectId };
  }

  /** The worktree that holds in this project. */
  worktreeFor(projectId: ProjectId | null): WorktreeId | null {
    return this.worktreePick?.projectId === projectId ? (this.worktreePick?.id ?? null) : null;
  }

  /** The pick that holds in this project. */
  pickFor(projectId: ProjectId | null): ProfileId | null {
    return this.accountPick?.projectId === projectId ? (this.accountPick?.id ?? null) : null;
  }

  /**
   * The chosen account does not offer the draft's model (its CLI's catalog): the draft
   * starts on the account's default model, and a note says so.
   */
  dropModel(account: string, model: string): void {
    this.setOptions({ model: null });
    this.modelDropped = { account, model };
  }

  /**
   * New chat's Send for the draft: the start request for `projectId` under `profileId` (in the
   * picked worktree) with the draft's options, text and files, in the mode the composer shows (Bypass
   * only with the draft's opt-in there), and with the opt-in wherever the draft has it there, whatever
   * the mode. The sent text and files leave the draft once the chat started, and the mode that was
   * picked for it, the opt-in with it; a later edit stays.
   */
  draftRequest(
    projectId: ProjectId,
    profileId: ProfileId,
    mode: ChatMode,
    onStarted?: (id: SessionId) => void,
  ): StartRequest {
    const text = this.draft;
    const sent = this.attachments;
    const confirmed = this.fableConfirmed;
    const bypass = this.bypassIn(projectId, profileId);
    return {
      projectId,
      profileId,
      options: { ...this.options, permissionMode: mode === BYPASS_MODE && !bypass ? 'default' : mode },
      text,
      attachments: sent,
      worktreeId: this.worktreeFor(projectId),
      ...(bypass ? { bypass } : {}),
      // Also after the trust gate, when the user's "Trust" continued it.
      onStarted: (id) => {
        if (this.draft === text) this.draft = '';
        this.attachments = this.attachments.filter((a) => !sent.includes(a));
        // The Fable pick was confirmed for this draft: the chat does not ask again. The
        // next draft asks again.
        if (confirmed) this.#markFable(id);
        this.fableConfirmed = false;
        this.fableAsk = null;
        this.setOptions({ permissionMode: null });
        this.bypass = null;
        // The picks were this draft's; the next draft resolves its account again and starts
        // from the remembered model and effort.
        this.accountPick = null;
        this.worktreePick = null;
        this.modelDropped = null;
        this.#picked = false;
        this.#defaulted = false;
        onStarted?.(id);
      },
    };
  }

  /** Starts the draft's chat (`draftRequest`, then `start`). */
  startDraft(
    projectId: ProjectId,
    profileId: ProfileId,
    mode: ChatMode,
    onStarted?: (id: SessionId) => void,
  ): Promise<SessionId | null> {
    return this.start(this.draftRequest(projectId, profileId, mode, onStarted));
  }

  // -------------------------------------------------------------------------------------
  // The start

  /**
   * New chat's Send: starts the chat and sends the typed text and files as its first message, both
   * as the result of that one click. Returns the new chat's id, or null (refused, or waiting for the
   * trust gate).
   */
  async start(request: StartRequest): Promise<SessionId | null> {
    if (this.starting || (request.text.trim() === '' && request.attachments.length === 0)) return null;
    this.starting = true;
    this.startError = null;
    this.refused = null;
    const worktreeId = request.worktreeId ?? null;
    try {
      const result = await this.launch(request);
      if (result.status === 'error') {
        // A worktree's own folder asks for its own trust.
        if (needsTrust(result.error))
          this.#ctx.askTrust(request.projectId, 'start', () => this.start(request), null, worktreeId);
        else {
          this.startError = result.error;
          this.refused = request;
        }
        return null;
      }
      return result.data;
    } finally {
      this.starting = false;
    }
  }

  /**
   * Starts a chat and sends its first message, both as the result of one click; a refused start is
   * the caller's (the home composer's line, or the hand-off dialog's). The chat is there as soon as
   * it exists: its row stands in the list (`listed`) and its view comes (`onStarted`) with the
   * message in it, while the CLI starts and the message goes. A refused message is the chat's own,
   * as any send's: its notice in the chat, the text back in its draft, before what was typed there
   * meanwhile; the trust gate's "Trust" sends exactly it again.
   */
  async launch(request: StartRequest): Promise<Result<SessionId>> {
    const worktreeId = request.worktreeId ?? null;
    const handoffFrom = request.handoffFrom ?? null;
    const onEvents = this.#onEvents;
    const sessions = this.#ctx.rt().sessions;
    const result = await call(() =>
      request.bypass === true
        ? sessions.start(
            request.projectId,
            request.profileId,
            request.options,
            onEvents,
            worktreeId,
            null,
            true,
          )
        : handoffFrom
          ? sessions.start(
              request.projectId,
              request.profileId,
              request.options,
              onEvents,
              worktreeId,
              handoffFrom,
            )
          : worktreeId
            ? sessions.start(request.projectId, request.profileId, request.options, onEvents, worktreeId)
            : sessions.start(request.projectId, request.profileId, request.options, onEvents),
    );
    if (result.status === 'error') return result;
    const session = this.#ctx.ensure(result.data.sessionId);
    this.#ctx.hooks.listed?.(session.id, request);
    // A new chat has nothing stored to read, so no card to know: the view does not wait for a replay.
    session.attached = true;
    session.running = true;
    session.loaded = true;
    session.options = request.options;
    // The opt-in its question gave: the process started with its flag, nothing waits for a restart.
    if (request.bypass === true) {
      session.parts.bypass.known = true;
      session.parts.bypass.optIn = true;
      session.parts.bypass.restartPending = false;
    }
    if (!session.state || session.state === 'exited') this.#ctx.setState(session, 'starting', null);
    // The message goes on the same click; it shows in the chat at once, before the CLI is up.
    const sent = this.#ctx.send(session, request.text, request.attachments);
    request.onStarted?.(session.id);
    void sent.then(async () => {
      await this.#ctx.hooks.reloadSessions();
      // The project remembers the account now.
      this.#ctx.hooks.started?.();
    });
    // The worktree's own trust is behind the start: its setup may run now, beside the chat.
    if (result.data.setup) this.#ctx.hooks.setupDue?.(result.data.setup, request.projectId);
    return { status: 'ok', data: session.id };
  }

  dismissStartError(): void {
    this.startError = null;
    this.refused = null;
  }

  /**
   * "Stop idle chats of <account>" on a refused start (the user's click): the checked
   * chats of the refused start's account end, then that start runs once more, on the same
   * click. Nothing closes or retries otherwise (hard constraint 4).
   */
  async stopIdleAndStart(chats: SessionId[]): Promise<SessionId | null> {
    const request = this.refused;
    if (!request || this.starting || chats.length === 0) return null;
    this.starting = true;
    try {
      const result = await call(() => this.#ctx.rt().sessions.stopIdle(request.profileId, chats));
      if (result.status === 'error') {
        this.startError = result.error;
        return null;
      }
    } finally {
      this.starting = false;
    }
    return this.start(request);
  }
}
