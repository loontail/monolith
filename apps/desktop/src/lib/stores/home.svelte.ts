// The home composer's draft and its start, a sub-store of the session store (W2-00b): one
// click or Enter starts the chat and sends its first message (docs/design/chat-structured.md
// 5); a refused start keeps the text and says why. Nothing starts later on its own (C4).
//
// The draft (text, images and the chips' options) lives here, not in the component, so it
// survives opening a chat and coming back (CU-16). The first Fable pick of a draft asks
// once (L18); a chat started from a confirmed draft counts as confirmed.
//
// The account's pick belongs to the draft too (accounts-settings.md A9): it chooses the account of this
// one chat in this one project, and ends when the project changes or the chat starts.

import type { DraftAttachment } from '$lib/chat/composer';
import { isFable } from '$lib/chat/models';
import { call } from '$lib/runtime';
import {
  DEFAULT_OPTIONS,
  type ChatOptions,
  type CommandError,
  type ModelInfo,
  type PermissionMode,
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
  /** Start in this Monolith worktree (W2-11): its folder asks for its own trust. */
  worktreeId?: WorktreeId | null;
  /** The chat whose summary this one starts with (the hand-off, accounts-settings.md 6.7). */
  handoffFrom?: SessionId | null;
  /** The chat exists and its first message went out (the view opens it). */
  onStarted?: (id: SessionId) => void;
}

export class HomeStore {
  /** A home-composer start in flight. */
  starting = $state(false);
  /** Why the last home-composer start was refused (shown above the composer). */
  startError = $state.raw<CommandError | null>(null);
  /** The start that was refused (its account names the cap refusal; it can run once more). */
  refused = $state.raw<StartRequest | null>(null);

  /** The draft's text (CU-16). */
  draft = $state('');
  /** The draft's images. */
  attachments = $state.raw<DraftAttachment[]>([]);
  /** The draft's chips: what the chat starts with. */
  options = $state.raw<ChatOptions>(DEFAULT_OPTIONS);
  /** The user confirmed Fable once for this draft (L18). */
  fableConfirmed = $state(false);
  /** A Fable pick that waits for the user's confirmation: its model value. */
  fableAsk = $state.raw<{ model: string | null } | null>(null);
  /** The account picked for this draft, in this project (null: `resolveAccount` decides). */
  accountPick = $state.raw<{ id: ProfileId; projectId: ProjectId | null } | null>(null);
  /** The draft's model is not offered for the chosen account: it fell back to the default. */
  modelDropped = $state<{ account: string } | null>(null);

  readonly #ctx: SessionsContext;
  readonly #markFable: (id: SessionId) => void;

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
    this.setOptions({ model });
    return false;
  }

  /** "Use Fable": confirmed for this draft, and the pick is the draft's model. */
  confirmFable(): void {
    const ask = this.fableAsk;
    this.fableAsk = null;
    if (!ask) return;
    this.fableConfirmed = true;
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
  }

  /** The draft stands in this project now: a pick made in another one is over. */
  inProject(projectId: ProjectId | null): void {
    if (this.accountPick && this.accountPick.projectId !== projectId) this.accountPick = null;
  }

  /** The pick that holds in this project. */
  pickFor(projectId: ProjectId | null): ProfileId | null {
    return this.accountPick?.projectId === projectId ? (this.accountPick?.id ?? null) : null;
  }

  /**
   * The chosen account does not offer the draft's model (its CLI's catalog, T13): the draft
   * starts on the account's default model, and a note says so.
   */
  dropModel(account: string): void {
    this.setOptions({ model: null });
    this.modelDropped = { account };
  }

  /**
   * The home composer's Send for the draft: the start request for `projectId` under
   * `profileId` with the draft's options, text and images (run by `start`, or by the
   * worktree dialog, W2-11), in the mode the composer shows. The sent text and images leave the
   * draft once the chat started, and the mode that was picked for it; a later edit stays.
   */
  draftRequest(
    projectId: ProjectId,
    profileId: ProfileId,
    mode: PermissionMode,
    onStarted?: (id: SessionId) => void,
  ): StartRequest {
    const text = this.draft;
    const sent = this.attachments;
    const confirmed = this.fableConfirmed;
    return {
      projectId,
      profileId,
      options: { ...this.options, permissionMode: mode },
      text,
      attachments: sent,
      // Also after the trust gate, when the user's "Trust this folder" continued it.
      onStarted: (id) => {
        if (this.draft === text) this.draft = '';
        this.attachments = this.attachments.filter((a) => !sent.includes(a));
        // The Fable pick was confirmed for this draft: the chat does not ask again. The
        // next draft asks again.
        if (confirmed) this.#markFable(id);
        this.fableConfirmed = false;
        this.fableAsk = null;
        this.setOptions({ permissionMode: null });
        // The pick was this draft's; the next draft resolves its account again.
        this.accountPick = null;
        this.modelDropped = null;
        onStarted?.(id);
      },
    };
  }

  /** Starts the draft's chat (`draftRequest`, then `start`). */
  startDraft(
    projectId: ProjectId,
    profileId: ProfileId,
    mode: PermissionMode,
    onStarted?: (id: SessionId) => void,
  ): Promise<SessionId | null> {
    return this.start(this.draftRequest(projectId, profileId, mode, onStarted));
  }

  // -------------------------------------------------------------------------------------
  // The start

  /**
   * The home composer's Send: starts the chat and sends the typed text as its first
   * message, both as the result of that one click (chat-structured.md 5). Returns the new
   * chat's id, or null (refused, or waiting for the trust gate).
   */
  async start(request: StartRequest): Promise<SessionId | null> {
    if (this.starting || request.text.trim() === '') return null;
    this.starting = true;
    this.startError = null;
    this.refused = null;
    const worktreeId = request.worktreeId ?? null;
    try {
      const result = await this.launch(request);
      if (result.status === 'error') {
        // A worktree's own folder asks for its own trust (W2-11).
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
   * Starts a chat and sends its first message, both as the result of one click; the refusal is
   * the caller's (the home composer's line, or the hand-off dialog's).
   */
  async launch(request: StartRequest): Promise<Result<SessionId>> {
    const worktreeId = request.worktreeId ?? null;
    const handoffFrom = request.handoffFrom ?? null;
    const onEvents = (batch: Parameters<SessionsContext['onEvents']>[0]) => this.#ctx.onEvents(batch);
    const sessions = this.#ctx.rt().sessions;
    const result = await call(() =>
      handoffFrom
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
    // A new chat has nothing stored to read: the view does not wait for a replay.
    session.attached = true;
    session.running = true;
    session.loaded = true;
    session.options = request.options;
    if (!session.state || session.state === 'exited') this.#ctx.setState(session, 'starting', null);
    await this.#ctx.send(session, request.text, request.attachments);
    await this.#ctx.hooks.reloadSessions();
    // The project remembers the account now.
    this.#ctx.hooks.started?.();
    request.onStarted?.(session.id);
    // The worktree's own trust is behind the start: its setup may run now, beside the chat.
    if (result.data.setup) this.#ctx.hooks.setupDue?.(result.data.setup, request.projectId);
    return { status: 'ok', data: session.id };
  }

  dismissStartError(): void {
    this.startError = null;
    this.refused = null;
  }

  /**
   * "Stop idle chats of <account>" on a refused start (BT-10, the user's click): the checked
   * chats of the refused start's account end, then that start runs once more, on the same
   * click. Nothing closes or retries otherwise (C4).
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
