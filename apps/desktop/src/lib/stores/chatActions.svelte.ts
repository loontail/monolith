// The chat menu and the sidebar row actions (W3-08; docs/design/chat-structured.md 15):
// Archive and Unarchive, Delete… (after the dialog), Export as Markdown, Copy session id,
// Open folder, Compact now (after its dialog) and Recap, the goal chip's Clear, and the
// queued bubble's Take back and Send now. Every method runs on the user's click; the
// session commands go out as the user's visible message (C4). Nothing here offers another
// account (C5).

import { SvelteSet } from 'svelte/reactivity';
import { cliSessionId, compactText, GOAL_CLEAR_TEXT, RECAP_TEXT } from '$lib/chat/lifecycle';
import type { LifecycleActionId } from '$lib/chat/lifecycleMenu';
import type { UserItem } from '$lib/chat/timeline.svelte';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { SessionListItem } from '$lib/ipc/client';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, Result, SessionId } from '$lib/runtime/types';
import type { NoticeKind } from './notices.svelte';
import type { LiveSession } from './sessions.svelte';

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
  goHome(projectId: string | null): void;
  openFolder(chat: SessionListItem): Promise<boolean>;
  copy(text: string): Promise<boolean>;
  notify(kind: NoticeKind, text: string): void;
  t(key: MessageKey, params?: Params): string;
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

export class ChatActionsStore {
  deleting = $state.raw<DeletePrompt | null>(null);
  compacting = $state.raw<CompactPrompt | null>(null);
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

  /** Archive (`true`) or Unarchive on the click: the sidebar row moves at once after it. */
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
      return true;
    } finally {
      this.#mark(id, false);
    }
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

  /** The dialog's Delete: the chat leaves Dardanus; an open view of it goes home. */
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
    if (this.#d.openChatId() === prompt.id) this.#d.goHome(projectId);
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
