// The home composer's start, a sub-store of the session store (W2-00b): one click or Enter
// starts the chat and sends its first message (docs/design/chat-structured.md 5); a refused
// start keeps the text and says why. Nothing starts later on its own (C4).

import type { DraftAttachment } from '$lib/chat/composer';
import { call } from '$lib/runtime';
import type {
  ChatOptions,
  CommandError,
  ProfileId,
  ProjectId,
  SessionId,
  WorktreeId,
} from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import type { SessionsContext } from './sessionParts';

export interface StartRequest {
  projectId: ProjectId;
  profileId: ProfileId;
  options: ChatOptions;
  text: string;
  attachments: DraftAttachment[];
  /** Start in this Dardanus worktree (W2-11): its folder asks for its own trust. */
  worktreeId?: WorktreeId | null;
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

  readonly #ctx: SessionsContext;

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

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
      const onEvents = (batch: Parameters<SessionsContext['onEvents']>[0]) => this.#ctx.onEvents(batch);
      const sessions = this.#ctx.rt().sessions;
      const result = await call(() =>
        worktreeId
          ? sessions.start(request.projectId, request.profileId, request.options, onEvents, worktreeId)
          : sessions.start(request.projectId, request.profileId, request.options, onEvents),
      );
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
      const session = this.#ctx.ensure(result.data.sessionId);
      session.attached = true;
      session.running = true;
      session.options = request.options;
      if (!session.state || session.state === 'exited') this.#ctx.setState(session, 'starting', null);
      await this.#ctx.send(session, request.text, request.attachments);
      await this.#ctx.hooks.reloadSessions();
      request.onStarted?.(session.id);
      return session.id;
    } finally {
      this.starting = false;
    }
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
