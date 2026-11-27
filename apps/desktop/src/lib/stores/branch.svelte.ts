// Branch chat (W3-12; docs/design/chat-structured.md 20), a sub-store of the session store:
// the branch itself, on the user's click in its dialog. The runtime creates a new chat of the
// same account that continues the source's conversation and launches it on the same click
// (only the launch's handshake reaches the CLI); the first message goes out on that click too,
// and only when the user typed one (C4). No account is chosen or offered (C5). A refusal that
// needs the folder's trust opens the gate, which continues exactly this branch.

import { call } from '$lib/runtime';
import type { ChatOptions, ProjectId, Result, SessionId, WorktreeId } from '$lib/runtime/types';
import { needsTrust } from '$lib/sessions/state';
import type { SessionsContext } from './sessionParts';

export interface BranchRequest {
  /** The chat to branch. */
  sourceId: SessionId;
  projectId: ProjectId;
  worktreeId: WorktreeId | null;
  /** Branch from here: the item id of the source's latest user message. */
  fromItem: string | null;
  /** The first message, sent on the same click when it is not empty. */
  text: string;
  /** The new chat exists (and its first message went out, if any): the view opens it. */
  onBranched?: (id: SessionId) => void;
}

/** What a branch starts with: the source's options, never Bypass (D2, as the runtime does). */
export function branchOptions(source: ChatOptions): ChatOptions {
  return {
    ...source,
    permissionMode: source.permissionMode === 'bypassPermissions' ? 'default' : source.permissionMode,
  };
}

export class BranchStore {
  /** A branch on its way (its button waits). */
  branching = $state(false);

  readonly #ctx: SessionsContext;
  /**
   * Every branch's events, for the life of its channel. Made once: a closure made in `branch` would
   * share that call's scope and keep its request for as long as the channel lives.
   */
  readonly #onEvents = (batch: Parameters<SessionsContext['onEvents']>[0]) => this.#ctx.onEvents(batch);

  constructor(ctx: SessionsContext) {
    this.#ctx = ctx;
  }

  /**
   * The dialog's Branch: the new chat's id, the runtime's refusal, or null (another branch
   * is on its way, or the trust gate opened and continues it on "Trust").
   */
  async branch(request: BranchRequest): Promise<Result<SessionId> | null> {
    if (this.branching) return null;
    this.branching = true;
    try {
      const onEvents = this.#onEvents;
      const result = await call(() =>
        this.#ctx.rt().sessions.branch(request.sourceId, request.fromItem, onEvents),
      );
      if (result.status === 'error') {
        if (needsTrust(result.error)) {
          // The gate lists the source's session mods too: the fork loads them (SDK-30).
          this.#ctx.askTrust(
            request.projectId,
            'branch',
            () => this.branch(request),
            request.sourceId,
            request.worktreeId,
          );
          return null;
        }
        return result;
      }
      const id = result.data.sessionId;
      const session = this.#ctx.ensure(id);
      // Its events come on the channel of this call (as for a start): attached and running. It has
      // nothing stored to read (its parents' history comes from the lineage), so the view does not wait.
      session.attached = true;
      session.running = true;
      session.loaded = true;
      const source = this.#ctx.live.get(request.sourceId);
      if (source) session.options = branchOptions(source.options);
      // The runtime gives the branch its source's title; the first message does not rename it.
      const title = this.#ctx.hooks.titleOf?.(request.sourceId) ?? '';
      if (title) session.title = title;
      if (!session.state || session.state === 'exited') this.#ctx.setState(session, 'starting', null);
      if (request.text.trim() !== '') await this.#ctx.send(session, request.text, []);
      await this.#ctx.hooks.reloadSessions();
      request.onBranched?.(id);
      return { status: 'ok', data: id };
    } finally {
      this.branching = false;
    }
  }
}
