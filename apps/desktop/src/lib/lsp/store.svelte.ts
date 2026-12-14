// The languages of Settings, Editor and terminal: what the manager reports, what is being installed
// and how far it is, and the user's actions. The editor follows it too: a language that was switched
// or whose server changed has its files looked at again (`listen`).
//
// What puts a server on this computer or lets a program run takes the click's event and refuses one
// the browser did not mark as the user's (`isTrusted`): a script cannot install a server by calling
// the store. `load()` is a local read; an update the core runs by itself is followed by reading
// again while it lasts.

import type { UserEvent } from '@monolith/design-system/gate';
import { clicked } from '@monolith/design-system/gate';
import type { CommandError } from '$lib/runtime/types';
import type { LspLanguage, LspOverview, LspPort, LspProgress } from './port';

/** An install nobody here follows (the page was loaded anew) is looked at this often, ms. */
const FOLLOW_MS = 1000;

/** A copy of `record` without `key`. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}

export function errorText(error: CommandError): string {
  return error.message || error.code || error.kind;
}

/** Hears what the languages were before and are now. */
export type LspListener = (before: LspOverview | null, now: LspOverview) => void;

export class LspStore {
  overview = $state.raw<LspOverview | null>(null);
  error = $state.raw<CommandError | null>(null);
  loading = $state(false);
  /** Installs in flight, by server: languages share one. */
  progress = $state.raw<Readonly<Record<string, LspProgress>>>({});
  /** Why the last action on a language failed, until the next one. */
  failures = $state.raw<Readonly<Record<string, { what: 'install' | 'switch' | 'remove'; reason: string }>>>(
    {},
  );
  /** Switches on their way. */
  switching = $state.raw<Readonly<Record<string, boolean>>>({});

  readonly #port: () => LspPort;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #listeners = new Set<LspListener>();
  #reading: Promise<void> | null = null;
  #follow: ReturnType<typeof setTimeout> | null = null;

  constructor(port: () => LspPort) {
    this.#port = port;
  }

  language(id: string): LspLanguage | null {
    return this.overview?.languages.find((l) => l.id === id) ?? null;
  }

  /** Reads the languages. Local only: no request leaves Monolith. */
  load(): Promise<void> {
    this.#reading ??= this.#read().finally(() => (this.#reading = null));
    return this.#reading;
  }

  /** The languages are known: read once. */
  async ensure(): Promise<void> {
    if (!this.overview) await this.load();
  }

  async #read(): Promise<void> {
    this.loading = true;
    const result = await this.#port().overview();
    this.loading = false;
    if (result.status === 'ok') this.#take(result.data);
    else this.error = result.error;
  }

  #take(now: LspOverview): void {
    const before = this.overview;
    this.overview = now;
    this.error = null;
    for (const l of this.#listeners) l(before, now);
    // One that runs without its progress here ends unseen.
    const unseen = now.languages.some((l) => l.installing && !(l.server in this.progress));
    if (unseen && this.#follow === null)
      this.#follow = setTimeout(() => {
        this.#follow = null;
        void this.load();
      }, FOLLOW_MS);
  }

  /** Calls `listener` with every state of the languages that was read. */
  listen(listener: LspListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #fail(language: string, what: 'install' | 'switch' | 'remove', error: CommandError): void {
    this.failures = { ...this.failures, [language]: { what, reason: errorText(error) } };
  }

  #clear(language: string): void {
    if (language in this.failures) this.failures = without(this.failures, language);
  }

  /** Install, Update and "Try again" (a click). */
  async install(language: string, event: UserEvent): Promise<boolean> {
    const view = this.language(language);
    if (!clicked(event) || !view || view.server in this.progress) return false;
    const server = view.server;
    const show = (p: LspProgress) => (this.progress = { ...this.progress, [server]: p });
    this.#clear(language);
    show({ phase: 'downloading', received: 0, total: view.offer.size });
    const result = await this.#port().install(language, show);
    this.progress = without(this.progress, server);
    if (result.status === 'ok') this.#take(result.data);
    else {
      if (result.error.code !== 'cancelled') this.#fail(language, 'install', result.error);
      await this.load();
    }
    return result.status === 'ok';
  }

  /** "Cancel" while it installs (a click). */
  async cancel(language: string, event: UserEvent): Promise<void> {
    if (clicked(event)) await this.#port().cancel(language);
  }

  /** "Remove" (a click). */
  async remove(language: string, event: UserEvent): Promise<void> {
    if (!clicked(event)) return;
    this.#clear(language);
    const result = await this.#port().remove(language);
    if (result.status === 'ok') this.#take(result.data);
    else this.#fail(language, 'remove', result.error);
  }

  /** A language's switch (a click): shown at once, back when it could not be. */
  async set(language: string, on: boolean, event: UserEvent): Promise<boolean> {
    if (!clicked(event)) return false;
    this.#clear(language);
    this.switching = { ...this.switching, [language]: on };
    const result = await this.#port().set(language, on);
    this.switching = without(this.switching, language);
    if (result.status === 'ok') this.#take(result.data);
    else this.#fail(language, 'switch', result.error);
    return result.status === 'ok';
  }
}
