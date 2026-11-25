// The chat menu and the sidebar row actions (W3-08; docs/design/chat-structured.md 15):
// Archive and Unarchive, Delete… (after the dialog), Export as Markdown, Copy session id,
// Open folder, Compact now (after its dialog) and Recap, the goal chip's Clear, the queued
// bubble's Take back and Send now, and Branch chat (W3-12, after its dialog). Every method
// runs on the user's click; the session commands go out as the user's visible message (C4).
// Nothing here offers another account (C5): a branch runs under the chat's own.

import { SvelteSet } from 'svelte/reactivity';
import { cliSessionId, compactText, GOAL_CLEAR_TEXT, RECAP_TEXT } from '$lib/chat/lifecycle';
import type { LifecycleActionId } from '$lib/chat/lifecycleMenu';
import type { UserItem } from '$lib/chat/timeline.svelte';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { SessionListItem } from '$lib/ipc/client';
import { plainTitle } from '$lib/layout/title';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, Result, SessionId } from '$lib/runtime/types';
import type { NoticeKind, NoticeOptions } from './notices.svelte';
import type { BranchRequest, LiveSession } from './sessions.svelte';

/** What the actions use of the other stores (the app wires the real ones). */
export interface ChatActionsDeps {
  rt: () => Runtime;
  chat(id: SessionId): SessionListItem | undefined;
  patchChat(id: SessionId, patch: { archived: boolean }): void;
  removeChat(id: SessionId): void;
  live(id: SessionId): LiveSession | undefined;
  forgetLive(id: SessionId): void;
  /** Sends a session command as the user's visible message (`sessions.sendText`). */
  sendText(id: SessionId, text: string): Promise<boolean>;
  /** Take back: W2-10's cancel (`session_cancel_queued`). */
  cancelQueued(id: SessionId, itemId: string): Promise<Result<null>>;
  openChatId(): string | null;
  /**
   * A chat leaves the window, its documents with it. In the place of the open one comes New chat,
   * in `projectId`.
   */
  leave(id: SessionId, projectId: string | null): void;
  openFolder(chat: SessionListItem): Promise<boolean>;
  copy(text: string): Promise<boolean>;
  notify(kind: NoticeKind, text: string, options?: NoticeOptions): void;
  t(key: MessageKey, params?: Params): string;
  /** Branch chat (W3-12): `sessions.branch`. */
  branch(request: BranchRequest): Promise<Result<SessionId> | null>;
  /** Opens a chat's view (the new branch). */
  openChat(id: SessionId, projectId: string): void;
}

/** The Delete… dialog: the chat it asks about. */
export interface DeletePrompt {
  id: SessionId;
  title: string;
  running: boolean;
  busy: boolean;
  error: CommandError | null;
}

/** The Compact now dialog. */
export interface CompactPrompt {
  id: SessionId;
  focus: string;
}

/** The Branch chat dialog (W3-12): the chat it branches, under that chat's own account. */
export interface BranchPrompt {
  id: SessionId;
  title: string;
  /** The chat's own account, as text (nothing to pick, C5). */
  account: string;
  /** Branch from here: the latest user message's item id. */
  fromItem: string | null;
  /** The optional first message. */
  text: string;
  busy: boolean;
  error: CommandError | null;
}

export class ChatActionsStore {
  deleting = $state.raw<DeletePrompt | null>(null);
  compacting = $state.raw<CompactPrompt | null>(null);
  branching = $state.raw<BranchPrompt | null>(null);
  /** Chats with an archive change or an export on its way (their items wait). */
  readonly busy = new SvelteSet<SessionId>();

  readonly #d: ChatActionsDeps;

  constructor(deps: ChatActionsDeps) {
    this.#d = deps;
  }

  get available(): boolean {
    return this.#d.rt().available;
  }

  #mark(id: SessionId, on: boolean): void {
    if (on) this.busy.add(id);
    else this.busy.delete(id);
  }

  #failed(error: CommandError, id: SessionId): void {
    const live = this.#d.live(id);
    if (live && this.#d.openChatId() === id) live.actionError = error;
    else this.#d.notify('error', this.#d.t('lifecycle.failed', { message: error.message }));
  }

  /** One action of the chat menu or the row's ⋯ menu, on the user's pick. */
  run(action: LifecycleActionId, id: SessionId): void {
    switch (action) {
      case 'compact':
        this.askCompact(id);
        break;
      case 'recap':
        void this.recap(id);
        break;
      case 'copyId':
        void this.copySessionId(id);
        break;
      case 'openFolder':
        void this.openFolder(id);
        break;
      case 'export':
        void this.exportMarkdown(id);
        break;
      case 'archive':
      case 'unarchive':
        void this.archive(id, action === 'archive');
        break;
      case 'delete':
        this.askDelete(id);
        break;
    }
  }

  /**
   * Archive (`true`) or Unarchive on the click: the sidebar row moves at once after it, and an
   * archived chat leaves the window, with its documents; a notice says so and takes it back.
   */
  async archive(id: SessionId, archived: boolean): Promise<boolean> {
    if (this.busy.has(id)) return false;
    this.#mark(id, true);
    try {
      const r = await call(() => this.#d.rt().sessions.archive(id, archived));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return false;
      }
      this.#d.patchChat(id, { archived });
      if (archived) this.#archived(id);
      return true;
    } finally {
      this.#mark(id, false);
    }
  }

  /** The chat leaves; Undo brings it back, on screen where it was the open one. */
  #archived(id: SessionId): void {
    const { session } = this.#d.chat(id) ?? {};
    const projectId = session?.projectId ?? null;
    const open = this.#d.openChatId() === id;
    this.#leave(id, projectId);
    const title = plainTitle(this.#d.live(id)?.title ?? session?.title ?? '');
    const undo = async () => {
      if ((await this.archive(id, false)) && open && projectId) this.#d.openChat(id, projectId);
    };
    this.#d.notify(
      'info',
      this.#d.t('lifecycle.archivedNotice', { title: title === '' ? this.#d.t('shell.tab.new') : title }),
      { action: { label: this.#d.t('ui.undo'), run: () => void undo() } },
    );
  }

  /** Only where the chat was the open one New chat follows it into its project. */
  #leave(id: SessionId, projectId: string | null): void {
    this.#d.leave(id, this.#d.openChatId() === id ? projectId : null);
  }

  /** Delete…: opens the dialog; nothing is deleted before its button. */
  askDelete(id: SessionId): void {
    const chat = this.#d.chat(id);
    if (!chat) return;
    const running = this.#d.live(id)?.running === true;
    this.deleting = { id, title: chat.session.title, running, busy: false, error: null };
  }

  cancelDelete(): void {
    if (!this.deleting?.busy) this.deleting = null;
  }

  /** The dialog's Delete: the chat leaves Monolith and the window. */
  async confirmDelete(): Promise<boolean> {
    const prompt = this.deleting;
    if (!prompt || prompt.busy) return false;
    const projectId = this.#d.chat(prompt.id)?.session.projectId ?? null;
    this.deleting = { ...prompt, busy: true, error: null };
    const r = await call(() => this.#d.rt().sessions.remove(prompt.id));
    if (r.status === 'error') {
      this.deleting = { ...prompt, busy: false, error: r.error };
      return false;
    }
    this.deleting = null;
    this.#leave(prompt.id, projectId);
    this.#d.removeChat(prompt.id);
    this.#d.forgetLive(prompt.id);
    this.#d.notify('info', this.#d.t('lifecycle.deleted', { title: prompt.title }));
    return true;
  }

  /** Export as Markdown: the system save dialog picks the file. */
  async exportMarkdown(id: SessionId): Promise<string | null> {
    if (this.busy.has(id)) return null;
    this.#mark(id, true);
    try {
      const r = await call(() => this.#d.rt().sessions.exportMarkdown(id));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return null;
      }
      if (r.data) this.#d.notify('info', this.#d.t('lifecycle.exported', { path: r.data }));
      return r.data;
    } finally {
      this.#mark(id, false);
    }
  }

  /** Copy session id: the Claude Code session id (`claude --resume <id>`). */
  async copySessionId(id: SessionId): Promise<boolean> {
    const chat = this.#d.chat(id);
    const sid = chat ? cliSessionId(chat) : null;
    if (!sid) return false;
    const ok = await this.#d.copy(sid);
    this.#d.notify(ok ? 'info' : 'error', this.#d.t(ok ? 'lifecycle.copied' : 'lifecycle.copyFailed'));
    return ok;
  }

  /** Open folder: Explorer on the chat's folder (its worktree's, for a worktree chat). */
  async openFolder(id: SessionId): Promise<boolean> {
    const chat = this.#d.chat(id);
    return chat ? this.#d.openFolder(chat) : false;
  }

  /** Compact now…: opens the dialog; nothing is sent before its button. */
  askCompact(id: SessionId): void {
    this.compacting = { id, focus: '' };
  }

  editCompact(focus: string): void {
    if (this.compacting) this.compacting = { ...this.compacting, focus };
  }

  cancelCompact(): void {
    this.compacting = null;
  }

  /** The dialog's Compact: exactly `/compact [focus]`, as the user's visible message. */
  async confirmCompact(): Promise<boolean> {
    const prompt = this.compacting;
    if (!prompt) return false;
    this.compacting = null;
    return this.#d.sendText(prompt.id, compactText(prompt.focus));
  }

  /**
   * Branch chat… or Branch from here (`fromItem`): opens the dialog; nothing runs before its
   * button. The dialog names the chat's own account; it offers none to pick (C5).
   */
  askBranch(id: SessionId, fromItem: string | null = null): void {
    const chat = this.#d.chat(id);
    if (!chat) return;
    this.branching = {
      id,
      title: chat.session.title,
      account: chat.profileLabel,
      fromItem,
      text: '',
      busy: false,
      error: null,
    };
  }

  editBranch(text: string): void {
    if (this.branching && !this.branching.busy) this.branching = { ...this.branching, text, error: null };
  }

  cancelBranch(): void {
    if (!this.branching?.busy) this.branching = null;
  }

  /**
   * The dialog's Branch: the new chat starts on this click, its first message goes on the
   * same click only when one was typed, and its view opens. A refusal stays in the dialog;
   * one that needs the folder's trust hands over to the trust gate, which continues it.
   */
  async confirmBranch(): Promise<boolean> {
    const prompt = this.branching;
    if (!prompt || prompt.busy) return false;
    const chat = this.#d.chat(prompt.id);
    if (!chat) return false;
    const projectId = chat.session.projectId;
    this.branching = { ...prompt, busy: true, error: null };
    const r = await this.#d.branch({
      sourceId: prompt.id,
      projectId,
      worktreeId: chat.session.worktreeId ?? null,
      fromItem: prompt.fromItem,
      text: prompt.text,
      onBranched: (id) => this.#d.openChat(id, projectId),
    });
    if (r === null) {
      // The trust gate took it over (or a branch was already on its way).
      this.branching = null;
      return false;
    }
    if (r.status === 'error') {
      this.branching = { ...prompt, busy: false, error: r.error };
      return false;
    }
    this.branching = null;
    return true;
  }

  /** Recap: `/recap` as the user's visible message. */
  recap(id: SessionId): Promise<boolean> {
    return this.#d.sendText(id, RECAP_TEXT);
  }

  /** The goal chip's Clear: `/goal clear` as the user's visible message. */
  clearGoal(id: SessionId): Promise<boolean> {
    return this.#d.sendText(id, GOAL_CLEAR_TEXT);
  }

  /**
   * Take back on a queued bubble: W2-10's cancel. The bubble goes when the CLI's receipt
   * comes (`messagesCancelled`, `takenBack`); its text returns to an empty composer.
   */
  async takeBack(id: SessionId, item: UserItem): Promise<boolean> {
    if (!item.itemId || item.withdrawing) return false;
    item.withdrawing = 'takeBack';
    try {
      const r = await call(() => this.#d.cancelQueued(id, item.itemId as string));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return false;
      }
      const live = this.#d.live(id);
      if (live && live.draft.trim() === '' && live.attachments.length === 0) live.draft = item.text;
      return true;
    } finally {
      item.withdrawing = null;
    }
  }

  /**
   * Send now on a queued bubble (one click): taken back, then the same message with
   * `priority: "now"`; the events move the bubble.
   */
  async sendNow(id: SessionId, item: UserItem): Promise<boolean> {
    if (!item.itemId || item.withdrawing) return false;
    item.withdrawing = 'sendNow';
    try {
      const r = await call(() => this.#d.rt().sessions.sendNow(id, item.itemId as string));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return false;
      }
      return true;
    } finally {
      item.withdrawing = null;
    }
  }
}
