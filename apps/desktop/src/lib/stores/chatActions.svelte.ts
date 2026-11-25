// What a chat does on the user's click (docs/design/redesign/chat.md 2.3, 2.14, 2.15): Branch at
// once (W3-12), Open in terminal (the chat's CLI on its conversation in a tab of the terminal
// panel), Export with "Show in Explorer", Archive at once with Undo, Unarchive, and Delete after its
// dialog. An action that would stop work asks first ("Stop and archive?", "Stop and open in the
// terminal?") and lists it. Also the archive passes' notice, the compact dialog (Context's), the
// goal's Clear and the queue's Take back and Send now. Every method runs on the user's click; the
// session commands go out as the user's visible message (C4). Nothing here offers another account
// (C5): a branch runs under the chat's own.

import { SvelteSet } from 'svelte/reactivity';
import { compactText, GOAL_CLEAR_TEXT } from '$lib/chat/lifecycle';
import { chatWork, type ChatWork } from '$lib/chat/menu';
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
  /** The chat list again (chats a pass archived). */
  reloadChats(): Promise<void>;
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
  notify(kind: NoticeKind, text: string, options?: NoticeOptions): void;
  t(key: MessageKey, params?: Params): string;
  /** Branch chat (W3-12): `sessions.branch`. */
  branch(request: BranchRequest): Promise<Result<SessionId> | null>;
  /** Opens a chat's view. */
  openChat(id: SessionId, projectId: string): void;
  /** The chat's CLI in a new tab of the terminal panel, named `label` ($lib/chatTerminal). */
  openTerminal(id: SessionId, stopFirst: boolean, label: string): Promise<Result<null>>;
  /** Shows the tab of the chat's CLI; false when none runs in this window. */
  showTerminal(id: SessionId): Promise<boolean>;
  /** "Archive after", in days (the archive pass's notice says it). */
  archiveAfterDays(): number;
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

/** "Stop and archive?" or "Stop and open in the terminal?": what would stop. */
export interface WorkPrompt {
  action: 'archive' | 'terminal';
  id: SessionId;
  work: readonly ChatWork[];
  busy: boolean;
  error: CommandError | null;
}

const working = (r: Result<unknown>): boolean => r.status === 'error' && r.error.code === 'chatWorking';

export class ChatActionsStore {
  deleting = $state.raw<DeletePrompt | null>(null);
  compacting = $state.raw<CompactPrompt | null>(null);
  /** The question before an action that stops work. */
  asking = $state.raw<WorkPrompt | null>(null);
  /** Chats with an archive change, an export, a branch or a terminal on its way (their items wait). */
  readonly busy = new SvelteSet<SessionId>();
  /** The chat a branch is made of now (its menu row shows the spinner). */
  branchingId = $state<SessionId | null>(null);

  readonly #d: ChatActionsDeps;
  #unlisten: (() => void) | null = null;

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

  #title(id: SessionId): string {
    return (
      plainTitle(this.#d.live(id)?.title ?? this.#d.chat(id)?.session.title ?? '') ||
      this.#d.t('shell.tab.new')
    );
  }

  /** A refusal: in the open chat's dock, else a notice. */
  #failed(error: CommandError, id: SessionId): void {
    const live = this.#d.live(id);
    if (live && this.#d.openChatId() === id) live.actionError = error;
    else this.#d.notify('error', this.#d.t('lifecycle.failed', { message: error.message }));
  }

  /** What an action would stop in a chat (the dialog's list). */
  #work(id: SessionId, terminal: boolean): ChatWork[] {
    return chatWork(this.#d.live(id), terminal);
  }

  // ---- Branch ----

  /**
   * Branch, or Branch from here (`fromItem`, the latest message's item id), on the click: a new chat
   * of the same account that continues this one opens at once. A refusal says so; one that needs the
   * folder's trust hands over to the trust gate, which continues it.
   */
  async branch(id: SessionId, fromItem: string | null = null): Promise<boolean> {
    const chat = this.#d.chat(id);
    if (!chat || this.branchingId !== null) return false;
    const projectId = chat.session.projectId;
    this.branchingId = id;
    try {
      const r = await this.#d.branch({
        sourceId: id,
        projectId,
        worktreeId: chat.session.worktreeId ?? null,
        fromItem,
        text: '',
        onBranched: (branch) => this.#d.openChat(branch, projectId),
      });
      if (r === null) return false;
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return false;
      }
      return true;
    } finally {
      this.branchingId = null;
    }
  }

  // ---- Open in terminal ----

  /** Open in terminal: at once, or after "Stop and open in the terminal?" when work runs. */
  async openTerminal(id: SessionId): Promise<boolean> {
    if (this.busy.has(id)) return false;
    if (await this.#d.showTerminal(id)) return true;
    const work = this.#work(id, false);
    if (work.length > 0) {
      this.asking = { action: 'terminal', id, work, busy: false, error: null };
      return false;
    }
    return this.#openTerminal(id, false);
  }

  /** Show terminal, on the bar of a chat whose CLI runs there. */
  showTerminal(id: SessionId): Promise<boolean> {
    return this.#d.showTerminal(id);
  }

  async #openTerminal(id: SessionId, stop: boolean): Promise<boolean> {
    this.#mark(id, true);
    try {
      const label = this.#d.t('lifecycle.terminal.tab', {
        agent: this.#d.t('line.agent'),
        title: this.#title(id),
      });
      const r = await this.#d.openTerminal(id, stop, label);
      return this.#answered(r, id, 'terminal');
    } finally {
      this.#mark(id, false);
    }
  }

  // ---- Archive ----

  /**
   * Archive on the click: at once, with "Archived “title”" and Undo; the strip shows New chat of its
   * project. Work that would stop asks first.
   */
  async archive(id: SessionId): Promise<boolean> {
    if (this.busy.has(id)) return false;
    const work = this.#work(id, true);
    if (work.length > 0) {
      this.asking = { action: 'archive', id, work, busy: false, error: null };
      return false;
    }
    return this.#archive(id, false);
  }

  async #archive(id: SessionId, stop: boolean): Promise<boolean> {
    this.#mark(id, true);
    try {
      const title = this.#title(id);
      const r = await call(() => this.#d.rt().sessions.archive(id, true, stop));
      if (!this.#answered(r, id, 'archive')) return false;
      const projectId = this.#d.chat(id)?.session.projectId ?? null;
      this.#d.patchChat(id, { archived: true });
      this.#leave(id, projectId);
      this.#d.notify('info', this.#d.t('lifecycle.archived', { title }), {
        action: {
          label: this.#d.t('lifecycle.undo'),
          run: () => void this.unarchive(id, true),
        },
      });
      return true;
    } finally {
      this.#mark(id, false);
    }
  }

  /** Unarchive (the bar, the menu, Undo): the chat comes back; with `open`, it is shown again. */
  async unarchive(id: SessionId, open = false): Promise<boolean> {
    if (this.busy.has(id)) return false;
    this.#mark(id, true);
    try {
      const r = await call(() => this.#d.rt().sessions.archive(id, false, false));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return false;
      }
      this.#d.patchChat(id, { archived: false });
      const projectId = this.#d.chat(id)?.session.projectId;
      if (open && projectId) this.#d.openChat(id, projectId);
      return true;
    } finally {
      this.#mark(id, false);
    }
  }

  /** Only where the chat was the open one New chat follows it into its project. */
  #leave(id: SessionId, projectId: string | null): void {
    this.#d.leave(id, this.#d.openChatId() === id ? projectId : null);
  }

  /**
   * The answer to an action that may stop work: done, or the question when the core found work
   * the window did not know of, or the refusal.
   */
  #answered(r: Result<null>, id: SessionId, action: WorkPrompt['action']): boolean {
    if (r.status === 'ok') return true;
    if (working(r) && this.asking?.id !== id) {
      const work = this.#work(id, action === 'archive');
      this.asking = { action, id, work, busy: false, error: null };
      return false;
    }
    if (this.asking?.id === id) this.asking = { ...this.asking, busy: false, error: r.error };
    else this.#failed(r.error, id);
    return false;
  }

  cancelAsking(): void {
    if (!this.asking?.busy) this.asking = null;
  }

  /** "Stop and archive" or "Stop and open": the work stops, then the action runs. */
  async confirmAsking(): Promise<boolean> {
    const prompt = this.asking;
    if (!prompt || prompt.busy) return false;
    this.asking = { ...prompt, busy: true, error: null };
    const done =
      prompt.action === 'archive'
        ? await this.#archive(prompt.id, true)
        : await this.#openTerminal(prompt.id, true);
    if (done) this.asking = null;
    return done;
  }

  // ---- The archive passes ----

  /**
   * Hears the archive passes (once the runtime is the one the window uses): the list follows, and
   * the first pass that archived chats not used for "Archive after" says so, with Undo.
   */
  listen(): void {
    this.#unlisten ??= this.#d.rt().sessions.onArchived(({ ids, first }) => {
      void this.#d.reloadChats();
      if (!first || ids.length === 0) return;
      const days = this.#d.archiveAfterDays();
      const text =
        ids.length === 1
          ? this.#d.t('lifecycle.autoArchived.one', { days })
          : this.#d.t('lifecycle.autoArchived', { count: ids.length, days });
      this.#d.notify('info', text, {
        action: { label: this.#d.t('lifecycle.undo'), run: () => void this.#unarchiveAll(ids) },
        sticky: true,
      });
    });
  }

  stop(): void {
    this.#unlisten?.();
    this.#unlisten = null;
  }

  async #unarchiveAll(ids: readonly SessionId[]): Promise<void> {
    const r = await call(() => this.#d.rt().sessions.unarchive([...ids]));
    if (r.status === 'error')
      this.#d.notify('error', this.#d.t('lifecycle.failed', { message: r.error.message }));
    await this.#d.reloadChats();
  }

  /** The chats in the strip, whenever it changes: no pass archives them. */
  keep(ids: readonly SessionId[]): void {
    void call(() => this.#d.rt().sessions.keep([...ids]));
  }

  // ---- Delete ----

  /** Delete…: opens the dialog; nothing is deleted before its button. */
  askDelete(id: SessionId): void {
    if (!this.#d.chat(id)) return;
    const running = this.#d.live(id)?.running === true;
    this.deleting = { id, title: this.#title(id), running, busy: false, error: null };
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

  // ---- Export ----

  /** Export: the system save dialog picks the file; "Exported" offers Show in Explorer. */
  async exportMarkdown(id: SessionId): Promise<string | null> {
    if (this.busy.has(id)) return null;
    this.#mark(id, true);
    try {
      const r = await call(() => this.#d.rt().sessions.exportMarkdown(id));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return null;
      }
      const path = r.data;
      if (path)
        this.#d.notify('info', this.#d.t('lifecycle.exported'), {
          action: { label: this.#d.t('lifecycle.showInExplorer'), run: () => void this.#show(path) },
        });
      return path;
    } finally {
      this.#mark(id, false);
    }
  }

  async #show(path: string): Promise<void> {
    const r = await call(() => this.#d.rt().sessions.exportShow(path));
    if (r.status === 'error')
      this.#d.notify('error', this.#d.t('lifecycle.failed', { message: r.error.message }));
  }

  // ---- Context, goal, queue ----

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
