// Continue in another account and the hand-off (docs/design/redesign/accounts-settings.md 2.10-2.12,
// 6.6, 6.7): the dialog of a move with what the core's preview says, the move itself on the dialog's
// Continue, its Undo, and the hand-off's summary that the user edits and sends to a new chat.
//
// Only the user's click in the account menu asks for a move (`ask`); only the dialogs' own buttons
// make one (`confirm`, `startHandOff`). Nothing here picks, orders or offers an account by a limit,
// an error or a free slot (hard constraint 5): the user names the target.

import { SvelteSet } from 'svelte/reactivity';
import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  CommandError,
  ContinueBlock,
  ContinuePreview,
  ContinueResult,
  ProfileId,
  SessionId,
  WorktreeId,
} from '$lib/runtime/types';
import {
  DEFAULT_OPTIONS,
  type ChatOptions,
  type PermissionMode,
  type ProjectId,
  type Result,
} from '$lib/runtime/types';

/** A chat and the account it is to go on in. */
export interface ContinueAsk {
  chat: SessionId;
  target: ProfileId;
}

/** Where the Continue dialog stands. */
export type ContinueStep = 'loading' | 'ready' | 'working';

/** What a hand-off's new chat starts as. */
export interface HandOffStart {
  projectId: ProjectId;
  profileId: ProfileId;
  options: ChatOptions;
  worktreeId: WorktreeId | null;
  handoffFrom: SessionId;
  text: string;
}

export interface ContinueDeps {
  rt(): Runtime;
  /** The chat's project and worktree. */
  chat(id: SessionId): { projectId: ProjectId; worktreeId: WorktreeId | null } | null;
  /**
   * The account a continue of the chat starts from: its pending move's source, which the continue
   * takes back first, else its own ($lib/accounts/moves).
   */
  source(id: SessionId): ProfileId | null;
  /**
   * Whether the move is known to copy nothing before the core says so: back where the chat's
   * pending move came from, or a chat whose conversation, all read, has no message.
   */
  quietly(id: SessionId, target: ProfileId): boolean;
  /** What a new chat starts with (General › Permissions, A21). */
  newOptions(): ChatOptions;
  /** Starts the hand-off's chat and sends its summary on the same click. */
  launch(start: HandOffStart): Promise<Result<SessionId>>;
  /** The chat goes on in another account, or back: the chat list and its caches follow. */
  moved(chat: SessionId): Promise<void>;
  /** Opens a chat in the window. */
  open(chat: SessionId, projectId: ProjectId): void;
  /** Says what did not work (an Undo that was refused). */
  notice(message: string): void;
  /** "The move could not be taken back: …" */
  undoFailed(reason: string): string;
}

/** Refusals of a hand-off that leave nothing to edit: their reason and action take the text's place. */
const HAND_OFF_BLOCKS: ReadonlySet<string> = new Set([
  'continueNotAllowed',
  'notSignedIn',
  'identityChanged',
  'signInRunning',
  'programMissing',
  'trustRequired',
  'profileRemoved',
]);

const blockOf = (e: CommandError): ContinueBlock => ({ code: e.code ?? 'refused', message: e.message });

export class ContinueStore {
  /** The Continue dialog's chat and account; null while it is closed. */
  asked = $state.raw<ContinueAsk | null>(null);
  step = $state<ContinueStep>('loading');
  preview = $state.raw<ContinuePreview | null>(null);
  /** Why it does not happen (the preview's block, or the click's refusal). */
  refused = $state.raw<ContinueBlock | null>(null);
  /**
   * The chat has said nothing (or goes back where its pending move came from): the account changes
   * at once and no dialog shows, unless the change is refused.
   */
  quiet = $state(false);
  /** The chats whose Undo runs now (a second click waits for the first). */
  readonly undoing = new SvelteSet<SessionId>();

  /** The hand-off dialog's chat and account; null while it is closed. */
  handOff = $state.raw<ContinueAsk | null>(null);
  /** The summary: the core's draft, then what the user made of it. */
  draft = $state('');
  draftStep = $state<ContinueStep>('loading');
  /** The chat still works: the summary covers what is done so far. */
  draftWorking = $state(false);
  /** Why the summary could not be built (the text starts empty then). */
  draftError = $state<string | null>(null);
  /** Why there is no hand-off now (the gate, a sign-in, the program, the folder's trust). */
  handOffBlock = $state.raw<ContinueBlock | null>(null);
  /** Why the new chat did not start (the dialog and its text stay). */
  startError = $state.raw<CommandError | null>(null);

  readonly #deps: ContinueDeps;

  constructor(deps: ContinueDeps) {
    this.#deps = deps;
  }

  // ---- Continue ----

  /**
   * The account menu's row of another account: what the move would do. A chat that has said nothing
   * changes its account at once, without a dialog.
   */
  async ask(chat: SessionId, target: ProfileId): Promise<void> {
    this.asked = { chat, target };
    this.step = 'loading';
    this.preview = null;
    this.refused = null;
    this.quiet = this.#deps.quietly(chat, target);
    await this.#read(chat, target, true);
    if (this.quiet && this.#is(chat, target)) await this.confirm();
  }

  /** The account a continue of the chat starts from (before the preview names it). */
  sourceOf(chat: SessionId): ProfileId | null {
    return this.#deps.source(chat);
  }

  /**
   * The preview of the move, kept for the dialog; null when it could not be read. With `auto`, a
   * move that copies nothing (`fresh`) is quiet before the preview is shown: it is made at once.
   */
  async #read(chat: SessionId, target: ProfileId, auto: boolean): Promise<ContinuePreview | null> {
    const result = await call(() => this.#deps.rt().sessions.continuePreview(chat, target));
    if (!this.#is(chat, target)) return null;
    if (result.status === 'error') {
      this.preview = null;
      this.refused = blockOf(result.error);
      this.quiet = false;
    } else {
      this.preview = result.data;
      this.refused = result.data.allowed ? null : result.data.block;
      this.quiet = auto && result.data.allowed && result.data.kind === 'fresh';
    }
    this.step = 'ready';
    return this.preview;
  }

  #is(chat: SessionId, target: ProfileId): boolean {
    return this.asked?.chat === chat && this.asked.target === target;
  }

  /**
   * The dialog's Continue (a click), or the menu row's click for a quiet move. A stale token reads
   * the preview again and keeps the dialog; a quiet move that is still quiet is made once more. A
   * refusal shows the dialog with it.
   */
  async confirm(again = true): Promise<ContinueResult | null> {
    const asked = this.asked;
    const preview = this.preview;
    if (!asked || !preview?.allowed || this.step === 'working') return null;
    this.step = 'working';
    this.refused = null;
    const result = await call(() =>
      this.#deps.rt().sessions.continueIn(asked.chat, asked.target, preview.token),
    );
    if (!this.#is(asked.chat, asked.target)) return null;
    if (result.status === 'error') {
      if (result.error.code === 'continueStale') {
        this.step = 'loading';
        await this.#read(asked.chat, asked.target, this.quiet && again);
        return this.quiet && this.#is(asked.chat, asked.target) ? this.confirm(false) : null;
      }
      this.refused = blockOf(result.error);
      this.quiet = false;
      this.step = 'ready';
      return null;
    }
    this.asked = null;
    this.quiet = false;
    this.step = 'loading';
    await this.#deps.moved(asked.chat);
    return result.data;
  }

  /** Cancel, Esc or a click outside; not while the move runs. */
  dismiss(): void {
    if (this.step === 'working') return;
    this.asked = null;
    this.preview = null;
    this.refused = null;
    this.quiet = false;
  }

  /** Undo on the divider of a move no message followed (a click); one at a time per chat. */
  async undo(chat: SessionId): Promise<boolean> {
    if (this.undoing.has(chat)) return false;
    this.undoing.add(chat);
    try {
      const result = await call(() => this.#deps.rt().sessions.continueUndo(chat));
      if (result.status === 'error') {
        this.#deps.notice(this.#deps.undoFailed(result.error.message));
        return false;
      }
      await this.#deps.moved(chat);
      return true;
    } finally {
      this.undoing.delete(chat);
    }
  }

  // ---- The hand-off ----

  /**
   * "New chat with a summary": from the Continue dialog's refusal (the CLI no longer has the
   * conversation), from the account menu of a removed account's chat, from the line of a move the
   * CLI refused, or from the line of a conversation the CLI no longer has (then in the chat's own
   * account). The core builds the summary.
   */
  async openHandOff(chat: SessionId, target: ProfileId): Promise<void> {
    this.asked = null;
    this.handOff = { chat, target };
    this.draft = '';
    this.draftStep = 'loading';
    this.draftWorking = false;
    this.draftError = null;
    this.handOffBlock = null;
    this.startError = null;
    const result = await call(() => this.#deps.rt().sessions.handOffDraft(chat, target));
    if (this.handOff?.chat !== chat || this.handOff.target !== target) return;
    if (result.status === 'error') {
      if (HAND_OFF_BLOCKS.has(result.error.code ?? '')) this.handOffBlock = blockOf(result.error);
      else this.draftError = result.error.message;
    } else {
      this.draft = result.data.text;
      this.draftWorking = result.data.working;
    }
    this.draftStep = 'ready';
  }

  editDraft(text: string): void {
    this.draft = text;
  }

  /**
   * The dialog's "Start in …" (a click): a new chat in the same project and worktree, under the
   * account, whose first message is the text as the user left it. A failed start keeps the dialog
   * and the text.
   */
  async startHandOff(): Promise<SessionId | null> {
    const asked = this.handOff;
    const text = this.draft.trim();
    if (!asked || text === '' || this.draftStep !== 'ready' || this.handOffBlock) return null;
    const chat = this.#deps.chat(asked.chat);
    if (!chat) return null;
    this.draftStep = 'working';
    this.startError = null;
    const result = await this.#deps.launch({
      projectId: chat.projectId,
      profileId: asked.target,
      options: this.#deps.newOptions(),
      worktreeId: chat.worktreeId,
      handoffFrom: asked.chat,
      text,
    });
    if (this.handOff !== asked) return null;
    if (result.status === 'error') {
      this.startError = result.error;
      this.draftStep = 'ready';
      return null;
    }
    this.handOff = null;
    this.draftStep = 'loading';
    this.#deps.open(result.data, chat.projectId);
    return result.data;
  }

  /** Cancel, Esc or a click outside; not while the new chat starts. */
  closeHandOff(): void {
    if (this.draftStep === 'working') return;
    this.handOff = null;
    this.draft = '';
    this.handOffBlock = null;
    this.startError = null;
  }
}

/** What a hand-off's new chat starts with when nothing says otherwise. */
export const handOffOptions = (mode: PermissionMode): ChatOptions => ({
  ...DEFAULT_OPTIONS,
  permissionMode: mode,
});
