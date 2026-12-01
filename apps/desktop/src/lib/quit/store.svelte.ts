// Quitting. The core sends every quit here with
// the chats that would lose work. What saves itself is saved first; with nothing left to ask, the
// answer goes back at once and the app ends. Otherwise the dialog asks, and from then on nothing is
// stopped, written or lost without the user's click in it: no file saves itself while it is open.
// The core ends only the chats that were listed; when another one works by then, it answers with
// the next question instead. "Restart to update" asks the same question, worded for the restart.

import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { BusySession, QuitAnswer, QuitOutcome, QuitRequested, Result } from '$lib/runtime/types';
import type { FileDoc, FilesStore } from '$lib/workspace/store.svelte';

export interface QuitDeps {
  readonly rt: () => Runtime;
  readonly files: Pick<FilesStore, 'unsafeDocs' | 'flushForQuit' | 'holdAutosave' | 'saved' | 'saveForQuit'>;
  /** A quit that asked nothing did not work; `update`: it was the restart into an update. */
  failed(reason: string, update: boolean): void;
}

/** The open question: the chats that would lose work, and the files with edits. */
export interface QuitPrompt {
  readonly sessions: readonly BusySession[];
  readonly docs: readonly FileDoc[];
  /** The quit restarts into this version of the app's update. */
  readonly update: string | null;
}

export class QuitStore {
  prompt = $state.raw<QuitPrompt | null>(null);
  /** What the dialog does: it asks, saves the files (it can still be cancelled), or the app ends. */
  phase = $state<'asking' | 'saving' | 'stopping'>('asking');
  /** "Save" was clicked and some files still hold their edits. */
  notSaved = $state(false);
  /** Why the app did not end. */
  error = $state<string | null>(null);
  /** The core's number of the quit that is under way. */
  #request = 0;
  /** The version the quit under way restarts into. */
  #update: string | null = null;
  /** Counts what starts and ends a question: whatever waited for the one before is void. */
  #turn = 0;
  /** Lets files save themselves again. */
  #release: (() => void) | null = null;
  #stop: (() => void) | null = null;
  readonly #deps: QuitDeps;

  constructor(deps: QuitDeps) {
    this.#deps = deps;
  }

  /** The files of the question that still hold edits. */
  get unsaved(): FileDoc[] {
    return this.prompt?.docs.filter((doc) => doc.isDirty) ?? [];
  }

  /** Follows the core's quits (once; after the runtime is chosen). */
  listen(): void {
    this.#stop ??= this.#deps.rt().lifetime.onQuitRequested((quit) => void this.requested(quit));
  }

  stop(): void {
    this.#stop?.();
    this.#stop = null;
  }

  /** The user wants to quit; `sessions` would lose work. */
  async requested(quit: QuitRequested): Promise<void> {
    const { request, sessions } = quit;
    if (this.phase === 'stopping') return;
    this.#request = request;
    this.#update = quit.update ?? null;
    // The question is on screen and its files are being saved on the user's click.
    if (this.phase === 'saving') {
      await this.#say({ kind: 'asking' });
      return;
    }
    const turn = ++this.#turn;
    // The files of an open question wait for its answer.
    const docs = this.prompt ? this.#deps.files.unsafeDocs() : await this.#flush();
    // A later quit, or an answer, came meanwhile.
    if (turn !== this.#turn) return;
    if (sessions.length === 0 && docs.length === 0) {
      this.#close();
      await this.#quit([]);
      return;
    }
    this.notSaved = false;
    this.error = null;
    this.prompt = { sessions, docs, update: this.#update };
    this.#release ??= this.#deps.files.holdAutosave();
    void this.#settled(turn);
    await this.#say({ kind: 'asking' });
  }

  /** "Stop and quit", "Save and quit": saves the files first; one that cannot be saved stays. */
  async confirm(): Promise<void> {
    if (!this.prompt || this.phase !== 'asking') return;
    const turn = ++this.#turn;
    if (this.unsaved.length > 0) {
      this.phase = 'saving';
      let left: readonly FileDoc[];
      try {
        left = await this.#deps.files.saveForQuit(this.unsaved);
      } catch {
        left = this.unsaved;
      }
      // Cancelled meanwhile.
      if (turn !== this.#turn) return;
      this.phase = 'asking';
      this.notSaved = left.length > 0;
      if (this.notSaved) {
        void this.#settled(turn);
        return;
      }
    }
    await this.#quit(this.prompt.sessions);
  }

  /** "Don't save": quits; the edits of the listed files are lost. */
  async discard(): Promise<void> {
    if (this.prompt && this.phase === 'asking') await this.#quit(this.prompt.sessions);
  }

  /** Cancel (also closing the dialog): everything goes on. */
  async cancel(): Promise<void> {
    if (!this.prompt || this.phase === 'stopping') return;
    this.#turn++;
    this.phase = 'asking';
    this.#close();
    await this.#say({ kind: 'cancel' });
  }

  /** The files that save themselves, saved; what is left. Whatever goes wrong, the user is asked. */
  async #flush(): Promise<readonly FileDoc[]> {
    try {
      return await this.#deps.files.flushForQuit();
    } catch {
      return this.#deps.files.unsafeDocs();
    }
  }

  /**
   * A save that was running when the question opened (or that took too long for "Save and quit")
   * may end by itself. With nothing left to ask, the quit the user wanted goes on.
   */
  async #settled(turn: number): Promise<void> {
    const prompt = this.prompt;
    if (!prompt?.docs.some((doc) => doc.saving)) return;
    const open = () => turn === this.#turn && this.phase === 'asking';
    await this.#deps.files.saved(prompt.docs, open);
    if (open() && prompt.sessions.length === 0 && this.unsaved.length === 0) await this.#quit([]);
  }

  #close(): void {
    this.prompt = null;
    this.#release?.();
    this.#release = null;
  }

  #say(answer: QuitAnswer): Promise<Result<QuitOutcome>> {
    return call(() => this.#deps.rt().lifetime.answerQuit(this.#request, answer));
  }

  /** Ends the app and `sessions` (the chats the user was asked about). */
  async #quit(sessions: readonly BusySession[]): Promise<void> {
    this.#turn++;
    this.phase = 'stopping';
    this.error = null;
    const result = await this.#say({ kind: 'quit', stop: sessions.map((s) => s.sessionId) });
    if (result.status === 'ok' && result.data.kind !== 'ask') {
      // The app is gone by now.
      return;
    }
    this.phase = 'asking';
    if (result.status === 'ok') {
      // Another chat works by now, and nothing was ended: the next question.
      if (result.data.kind === 'ask') await this.requested(result.data);
      return;
    }
    this.error = result.error.message;
    if (!this.prompt) this.#deps.failed(result.error.message, this.#update !== null);
  }
}
