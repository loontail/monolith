// Quitting (ADR 0027, docs/design/session-runtime.md "Exit"). The core sends every quit here with
// the chats that would lose work. What saves itself is saved first; with nothing left to ask, the
// answer goes back at once and the app ends. Otherwise the dialog asks: nothing is stopped, written
// or lost without the user's click in it.

import { call } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { BusySession } from '$lib/runtime/types';
import type { FileDoc, FilesStore } from '$lib/workspace/store.svelte';

export interface QuitDeps {
  readonly rt: () => Runtime;
  readonly files: Pick<FilesStore, 'flushForQuit' | 'saveForQuit'>;
  /** A quit that asked nothing did not work. */
  failed(reason: string): void;
}

/** The open question: the chats that would lose work, and the files with edits. */
export interface QuitPrompt {
  readonly sessions: readonly BusySession[];
  readonly docs: readonly FileDoc[];
}

export class QuitStore {
  prompt = $state.raw<QuitPrompt | null>(null);
  /** What the dialog does: it asks, saves the files, or the app is ending. */
  phase = $state<'asking' | 'saving' | 'stopping'>('asking');
  /** "Save" was clicked and some files still hold their edits. */
  notSaved = $state(false);
  /** Why the app did not end. */
  error = $state<string | null>(null);
  /** The latest request. */
  #request = 0;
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
    this.#stop ??= this.#deps.rt().lifetime.onQuitRequested((sessions) => void this.requested(sessions));
  }

  stop(): void {
    this.#stop?.();
    this.#stop = null;
  }

  /** The user wants to quit; `sessions` would lose work. */
  async requested(sessions: readonly BusySession[]): Promise<void> {
    // The app is ending, or the files are being saved on the user's click.
    if (this.phase !== 'asking') return;
    const request = ++this.#request;
    const docs = await this.#deps.files.flushForQuit();
    // A later quit, or an answer, came meanwhile.
    if (request !== this.#request || this.phase !== 'asking') return;
    if (sessions.length === 0 && docs.length === 0) {
      await this.#quit();
      return;
    }
    this.notSaved = false;
    this.error = null;
    this.prompt = { sessions, docs };
  }

  /** "Stop and quit", "Save and quit": saves the files first; one that cannot be saved stays. */
  async confirm(): Promise<void> {
    if (!this.prompt || this.phase !== 'asking') return;
    if (this.unsaved.length > 0) {
      this.phase = 'saving';
      const left = await this.#deps.files.saveForQuit(this.unsaved);
      this.phase = 'asking';
      this.notSaved = left.length > 0;
      if (this.notSaved) return;
    }
    await this.#quit();
  }

  /** "Don't save": quits; the edits of the listed files are lost. */
  async discard(): Promise<void> {
    if (this.prompt && this.phase === 'asking') await this.#quit();
  }

  /** Cancel (also closing the dialog): everything goes on. */
  async cancel(): Promise<void> {
    if (!this.prompt || this.phase !== 'asking') return;
    this.#request++;
    this.prompt = null;
    await call(() => this.#deps.rt().lifetime.answerQuit(false));
  }

  async #quit(): Promise<void> {
    this.phase = 'stopping';
    this.error = null;
    const result = await call(() => this.#deps.rt().lifetime.answerQuit(true));
    // The app is gone by now, unless the core refused.
    if (result.status === 'ok') return;
    this.phase = 'asking';
    this.error = result.error.message;
    if (!this.prompt) this.#deps.failed(result.error.message);
  }
}
