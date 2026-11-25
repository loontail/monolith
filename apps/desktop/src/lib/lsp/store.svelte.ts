// Settings › Editor and terminal and the first-open prompt (W4-12): what the manager reports,
// installs in flight with their progress, and the user's actions.
//
// C12: every action that reaches the network (Download, Reinstall, Install update, Check for
// updates) takes the click's event and refuses one the browser did not mark as the user's
// (`isTrusted`): a script cannot start a download by calling the store. `load()` and the
// prompt's `fileOpened()` are local reads.

import { SvelteSet } from 'svelte/reactivity';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError, Result } from '$lib/runtime/types';
import { languageName, sizeLabel } from './languages';
import type {
  Choice,
  Found,
  LspOverview,
  LspPort,
  LspProgress,
  LspPrompt,
  LspServer,
  PromptAnswer,
} from './port';

/** What a click hands the store (a DOM event; tests pass `{ isTrusted: true }`). */
export interface UserEvent {
  readonly isTrusted: boolean;
}

type Translate = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;
type Notify = (kind: 'info' | 'error', text: string) => void;

/** The user's click, or nothing. */
export function clicked(event: UserEvent | null | undefined): boolean {
  return event?.isTrusted === true;
}

/** A copy of `record` without `key`. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

export function errorText(error: CommandError): string {
  return error.message || error.code || error.kind;
}

export class LspStore {
  overview = $state.raw<LspOverview | null>(null);
  error = $state.raw<CommandError | null>(null);
  loading = $state(false);
  checking = $state(false);
  /** Installs in flight, by server id. */
  progress = $state.raw<Readonly<Record<string, LspProgress>>>({});
  /** The last failure per server (shown in its row until the next action). */
  failures = $state.raw<Readonly<Record<string, CommandError>>>({});

  readonly #port: () => LspPort;
  readonly #notify: Notify;
  readonly #t: Translate;
  /** Hear each fresh overview (W4-10: the editor looks again for a server after an install). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #listeners = new Set<() => void>();

  constructor(port: () => LspPort, notify: Notify, t: Translate) {
    this.#port = port;
    this.#notify = notify;
    this.#t = t;
  }

  get available(): boolean {
    return this.#port().available;
  }

  server(id: string): LspServer | null {
    return this.overview?.servers.find((s) => s.id === id) ?? null;
  }

  /** The servers (runtimes after them), in catalog order. */
  get servers(): LspServer[] {
    const all = this.overview?.servers ?? [];
    return [...all.filter((s) => s.kind === 'server'), ...all.filter((s) => s.kind !== 'server')];
  }

  /** Reads the overview. Local only: no request leaves Monolith. */
  async load(): Promise<void> {
    if (!this.available || this.loading) return;
    this.loading = true;
    try {
      const result = await this.#port().overview();
      if (result.status === 'ok') {
        this.overview = result.data;
        this.error = null;
      } else this.error = result.error;
    } finally {
      this.loading = false;
    }
    if (this.error === null) for (const l of this.#listeners) l();
  }

  /** Calls `listener` after every overview read (installs, removals and choices end in one). */
  listen(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #fail(id: string, error: CommandError): void {
    this.failures = { ...this.failures, [id]: error };
  }

  #clear(id: string): void {
    if (id in this.failures) this.failures = without(this.failures, id);
  }

  #setProgress(id: string, p: LspProgress | null): void {
    this.progress = p ? { ...this.progress, [id]: p } : without(this.progress, id);
  }

  async #install(id: string, update: boolean, event: UserEvent): Promise<boolean> {
    if (!clicked(event) || id in this.progress) return false;
    this.#clear(id);
    this.#setProgress(id, { phase: 'downloading', received: 0, total: this.server(id)?.downloadSize ?? 0 });
    const port = this.#port();
    const onProgress = (p: LspProgress) => this.#setProgress(id, p);
    let result: Result<unknown>;
    try {
      result = await (update ? port.installUpdate(id, onProgress) : port.install(id, onProgress));
    } finally {
      this.#setProgress(id, null);
    }
    const name = this.server(id)?.name ?? id;
    if (result.status === 'ok') this.#notify('info', this.#t('lsp.installed', { name }));
    else if (result.error.code !== 'cancelled') {
      this.#fail(id, result.error);
      this.#notify('error', this.#t('lsp.installFailed', { name, message: errorText(result.error) }));
    }
    await this.load();
    return result.status === 'ok';
  }

  /** "Download" / "Reinstall" (a click). */
  install(id: string, event: UserEvent): Promise<boolean> {
    return this.#install(id, false, event);
  }

  /** "Install <version>" after a check (a click). */
  installUpdate(id: string, event: UserEvent): Promise<boolean> {
    return this.#install(id, true, event);
  }

  async cancel(id: string, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    await this.#port().cancel(id);
  }

  async remove(id: string, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    this.#clear(id);
    const result = await this.#port().remove(id);
    const name = this.server(id)?.name ?? id;
    if (result.status === 'ok')
      this.#notify('info', this.#t('lsp.removed', { name, size: sizeLabel(result.data) }));
    else {
      this.#fail(id, result.error);
      this.#notify('error', errorText(result.error));
    }
    await this.load();
  }

  /** "Check for updates" (a click): every entry with an update source. */
  async checkUpdates(event: UserEvent): Promise<void> {
    if (!clicked(event) || this.checking) return;
    this.checking = true;
    try {
      const result = await this.#port().checkUpdates(null);
      if (result.status === 'error') this.#notify('error', errorText(result.error));
      else {
        const newer = result.data.filter((u) => u.status.kind === 'available').length;
        this.#notify('info', newer ? this.#t('lsp.updatesFound', { count: newer }) : this.#t('lsp.upToDate'));
      }
    } finally {
      this.checking = false;
    }
    await this.load();
  }

  async setCheckOnStart(enabled: boolean, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    const result = await this.#port().setCheckOnStart(enabled);
    if (result.status === 'error') this.#notify('error', errorText(result.error));
    await this.load();
  }

  /** "Use installed" for every language the server serves (a click). */
  async useInstalled(server: LspServer, found: Found, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    for (const language of server.languages) {
      const choice: Choice = { kind: 'installed', server: server.id, path: found.path };
      const result = await this.#port().setChoice(language, choice);
      if (result.status === 'error') {
        this.#notify('error', errorText(result.error));
        break;
      }
    }
    await this.load();
  }

  /** Whether `server`'s languages run the installed copy at `path`. */
  usesInstalled(server: LspServer, path: string): boolean {
    const langs = this.overview?.languages ?? [];
    return server.languages.some((l) => {
      const c = langs.find((x) => x.id === l)?.choice;
      return c?.kind === 'installed' && c.server === server.id && c.path === path;
    });
  }
}

/** The first-open prompt (W3-14 calls `fileOpened` when a file of a language opens). */
export class LspPromptStore {
  pending = $state.raw<LspPrompt | null>(null);
  busy = $state(false);
  /** Closed without an answer in this run (asked again after a restart). */
  readonly #dismissed = new SvelteSet<string>();

  readonly #port: () => LspPort;
  readonly #lsp: LspStore;

  constructor(port: () => LspPort, lsp: LspStore) {
    this.#port = port;
    this.#lsp = lsp;
  }

  /** A file of `language` opened: asks the manager whether to prompt. Local only. */
  async fileOpened(language: string): Promise<void> {
    if (!this.#port().available || this.pending || this.#dismissed.has(language)) return;
    const result = await this.#port().prompt(language);
    if (result.status === 'ok' && result.data.ask && result.data.server) this.pending = result.data;
  }

  /** One of the prompt's buttons (a click). "Download and use" also starts the download. */
  async answer(answer: PromptAnswer, event: UserEvent, installedPath: string | null = null): Promise<void> {
    const prompt = this.pending;
    if (!prompt || !clicked(event) || this.busy) return;
    this.busy = true;
    try {
      const result = await this.#port().answerPrompt(prompt.language, answer, installedPath);
      if (result.status === 'error') return;
      this.pending = null;
      if (answer === 'download' && prompt.server) await this.#lsp.install(prompt.server.id, event);
      else await this.#lsp.load();
    } finally {
      this.busy = false;
    }
  }

  /** The close button: no answer is recorded; it asks again after a restart. */
  dismiss(): void {
    if (this.pending) this.#dismissed.add(this.pending.language);
    this.pending = null;
  }
}

/** "Install the Rust language server (rust-analyzer, MIT OR Apache-2.0, 17 MB)?" */
export function promptTitle(t: Translate, prompt: LspPrompt): string {
  const s = prompt.server;
  if (!s) return '';
  return t('lsp.prompt.title', {
    language: languageName(prompt.language),
    name: s.name,
    licence: s.licence,
    size: sizeLabel(s.downloadSize),
  });
}
