// What a chat does on the user's click: Branch at
// once, Export with "Show in Explorer", Archive at once with Undo (only the user archives a
// chat), Unarchive, and Delete after its dialog. Archive asks first while work runs ("Stop and
// archive?") and lists it. Also the compact dialog (Context's), the goal's Clear and the queue's
// Edit, Remove and Send now. Every method runs on the user's click; the session commands go
// out as the user's visible message (hard constraint 4). Nothing here offers another account: a branch runs
// under the chat's own.

import { SvelteSet } from 'svelte/reactivity';
import type { DraftAttachment } from '$lib/chat/composer';
import { compactText, GOAL_CLEAR_TEXT } from '$lib/chat/lifecycle';
import { chatWork, refusedWork, type ChatWork } from '$lib/chat/menu';
import { editCaret, mergeDraft } from '$lib/chat/queue';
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
  /** A listed chat's name as the window shows it (a fork's "Fork of …"); '' for any other. */
  title(id: SessionId): string;
  patchChat(id: SessionId, patch: { archived: boolean }): void;
  removeChat(id: SessionId): void;
  live(id: SessionId): LiveSession | undefined;
  forgetLive(id: SessionId): void;
  /** Sends a session command as the user's visible message (`sessions.sendText`). */
  sendText(id: SessionId, text: string): Promise<boolean>;
  /** Take back (`session_cancel_queued`). */
  cancelQueued(id: SessionId, itemId: string): Promise<Result<null>>;
  openChatId(): string | null;
  /**
   * A chat leaves the window, its documents with it. In the place of the open one comes New chat,
   * in `projectId`.
   */
  leave(id: SessionId, projectId: string | null): void;
  /** Pushes a notice; its id dismisses it again. */
  notify(kind: NoticeKind, text: string, options?: NoticeOptions): number;
  dismissNotice(id: number): void;
  t(key: MessageKey, params?: Params): string;
  /** Branch: `sessions.branch`. */
  branch(request: BranchRequest): Promise<Result<SessionId> | null>;
  /** Opens a chat's view. */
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

/** "Stop and archive?": what would stop. */
export interface WorkPrompt {
  id: SessionId;
  work: readonly ChatWork[];
  busy: boolean;
  error: CommandError | null;
}

const working = (r: Result<unknown>): boolean => r.status === 'error' && r.error.code === 'chatWorking';

export class ChatActionsStore {
  deleting = $state.raw<DeletePrompt | null>(null);
  compacting = $state.raw<CompactPrompt | null>(null);
  /** "Stop and archive?" while it is asked. */
  asking = $state.raw<WorkPrompt | null>(null);
  /** Chats with an archive change or an export on its way (their items wait). */
  readonly busy = new SvelteSet<SessionId>();
  /** The chat a branch is made of now (its menu row shows the spinner). */
  branchingId = $state<SessionId | null>(null);

  readonly #d: ChatActionsDeps;
  /** The "Archived" notice of each chat, while its Undo may still bring the chat back. */
  // A plain map: nothing reads it reactively.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #archivedNotices = new Map<SessionId, number>();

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

  /** The chat as the dialogs and notices name it: as its row and its tab do. */
  #title(id: SessionId): string {
    return this.#d.title(id) || plainTitle(this.#d.live(id)?.title ?? '') || this.#d.t('shell.tab.new');
  }

  /** A refusal: in the open chat's dock, else a notice. */
  #failed(error: CommandError, id: SessionId): void {
    const live = this.#d.live(id);
    if (live && this.#d.openChatId() === id) {
      live.actionError = error;
      live.failedAction = null;
    } else this.#d.notify('error', this.#d.t('lifecycle.failed', { message: error.message }));
  }

  /** What archiving would stop in a chat (the dialog's list). */
  #work(id: SessionId): ChatWork[] {
    return chatWork(this.#d.live(id));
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

  // ---- Archive ----

  /**
   * Archive on the click: at once, with "Archived “title”" and Undo; the strip shows New chat of its
   * project. Work that would stop asks first.
   */
  async archive(id: SessionId): Promise<boolean> {
    if (this.busy.has(id)) return false;
    const work = this.#work(id);
    if (work.length > 0) {
      this.asking = { id, work, busy: false, error: null };
      return false;
    }
    return this.#archive(id, false);
  }

  async #archive(id: SessionId, stop: boolean): Promise<boolean> {
    this.#mark(id, true);
    try {
      const title = this.#title(id);
      const r = await call(() => this.#d.rt().sessions.archive(id, true, stop));
      if (!this.#answered(r, id)) return false;
      const projectId = this.#d.chat(id)?.session.projectId ?? null;
      this.#d.patchChat(id, { archived: true });
      this.#leave(id, projectId);
      this.#dropNotice(id);
      const notice = this.#d.notify('info', this.#d.t('lifecycle.archived', { title }), {
        action: {
          label: this.#d.t('ui.undo'),
          run: () => void this.unarchive(id, true),
        },
      });
      this.#archivedNotices.set(id, notice);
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
      this.#dropNotice(id);
      const projectId = this.#d.chat(id)?.session.projectId;
      if (open && projectId) this.#d.openChat(id, projectId);
      return true;
    } finally {
      this.#mark(id, false);
    }
  }

  /** An "Archived" notice whose Undo no longer has a chat to bring back goes. */
  #dropNotice(id: SessionId): void {
    const notice = this.#archivedNotices.get(id);
    if (notice === undefined) return;
    this.#archivedNotices.delete(id);
    this.#d.dismissNotice(notice);
  }

  /** Only where the chat was the open one New chat follows it into its project. */
  #leave(id: SessionId, projectId: string | null): void {
    this.#d.leave(id, this.#d.openChatId() === id ? projectId : null);
  }

  /**
   * The answer to an archive: done, or the question when the core found work the window did not
   * know of (it lists what the window knows now, never nothing), or the refusal.
   */
  #answered(r: Result<null>, id: SessionId): boolean {
    if (r.status === 'ok') return true;
    if (working(r) && this.asking?.id !== id) {
      this.asking = { id, work: refusedWork(this.#d.live(id)), busy: false, error: null };
      return false;
    }
    if (this.asking?.id === id) this.asking = { ...this.asking, busy: false, error: r.error };
    else this.#failed(r.error, id);
    return false;
  }

  cancelAsking(): void {
    if (!this.asking?.busy) this.asking = null;
  }

  /** "Stop and archive": the work stops, then the chat is archived. */
  async confirmAsking(): Promise<boolean> {
    const prompt = this.asking;
    if (!prompt || prompt.busy) return false;
    this.asking = { ...prompt, busy: true, error: null };
    const done = await this.#archive(prompt.id, true);
    if (done) this.asking = null;
    return done;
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
    this.#dropNotice(prompt.id);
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

  /** Context, Usage, "Compact now": opens the dialog; nothing is sent before its button. */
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
   * Takes a queued message back from the CLI; its row goes when the events say so.
   * Its files as they were sent, while this run has them.
   */
  async #takeBack(id: SessionId, item: UserItem): Promise<readonly DraftAttachment[] | null> {
    if (!item.itemId || item.withdrawing) return null;
    item.withdrawing = 'takeBack';
    try {
      const r = await call(() => this.#d.cancelQueued(id, item.itemId as string));
      if (r.status === 'error') {
        this.#failed(r.error, id);
        return null;
      }
      return this.#d.live(id)?.parts.view.files.get(item) ?? [];
    } finally {
      item.withdrawing = null;
    }
  }

  /** Puts a message that came back before what the composer holds, and the focus into the box. */
  #intoComposer(id: SessionId, message: { text: string; attachments: readonly DraftAttachment[] }): void {
    const live = this.#d.live(id);
    if (!live) return;
    const merged = mergeDraft({ text: live.draft, attachments: live.attachments }, message);
    live.draft = merged.text;
    live.attachments = merged.attachments;
    live.parts.view.focusBox(editCaret(message));
  }

  /**
   * Edit on a queued message (or Up in an empty box): taken back, its text and files before what
   * the composer holds, the focus in the box. Nothing typed is lost.
   */
  async editQueued(id: SessionId, item: UserItem): Promise<boolean> {
    const files = await this.#takeBack(id, item);
    if (files === null) return false;
    this.#intoComposer(id, { text: item.text, attachments: files });
    return true;
  }

  /** Remove on a queued message: taken back and dropped; the notice's Undo puts it into the composer. */
  async removeQueued(id: SessionId, item: UserItem): Promise<boolean> {
    const files = await this.#takeBack(id, item);
    if (files === null) return false;
    const message = { text: item.text, attachments: files };
    this.#d.notify('info', this.#d.t('queue.removed'), {
      action: { label: this.#d.t('queue.undo'), run: () => this.#intoComposer(id, message) },
    });
    return true;
  }

  /**
   * Send now on a queued message (one click): taken back, then the same message with
   * `priority: "now"`, which interrupts the turn; the events move it into the transcript.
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
