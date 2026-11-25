// The editor's per-language switches (W4-10; Settings › Editor and terminal, the per-language
// panel): code intelligence on or off, and format on save (off by default). Stored as the
// setting `editor.languages`; a language missing from it is on, without format on save.
// Which server runs for a language is W4-12's choice (`lsp_set_choice`), shown in the same
// panel.

import type { SettingKey, Value } from '$lib/ipc/bindings';
import { api } from '$lib/ipc/client';

type Reply<T> = { status: 'ok'; data: T } | { status: 'error'; error: unknown };

export interface LanguagePrefs {
  enabled?: boolean;
  formatOnSave?: boolean;
}

export interface SettingsPort {
  settingsGet(key: SettingKey): Promise<Reply<Value | null>>;
  settingsSet(key: SettingKey, value: Value): Promise<Reply<null>>;
}

const KEY: SettingKey = 'editor.languages';

function parse(value: unknown): Record<string, LanguagePrefs> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, LanguagePrefs> = {};
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const prefs: LanguagePrefs = {};
    if (typeof r.enabled === 'boolean') prefs.enabled = r.enabled;
    if (typeof r.formatOnSave === 'boolean') prefs.formatOnSave = r.formatOnSave;
    out[id] = prefs;
  }
  return out;
}

export class LanguageSettings {
  prefs = $state.raw<Readonly<Record<string, LanguagePrefs>>>({});
  loaded = $state(false);
  readonly #port: () => SettingsPort | null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #listeners = new Set<(language: string) => void>();
  #loading: Promise<void> | null = null;

  constructor(port: () => SettingsPort | null) {
    this.#port = port;
  }

  load(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    this.#loading ??= (async () => {
      const port = this.#port();
      if (!port) return;
      try {
        const r = await port.settingsGet(KEY);
        if (r.status === 'ok') this.prefs = parse(r.data);
      } catch {
        // Defaults for this run.
      } finally {
        this.loaded = true;
        this.#loading = null;
      }
    })();
    return this.#loading;
  }

  enabled(language: string): boolean {
    return this.prefs[language]?.enabled !== false;
  }

  formatOnSave(language: string): boolean {
    return this.prefs[language]?.formatOnSave === true;
  }

  /** A switch in Settings (a click). */
  async set(language: string, patch: LanguagePrefs, event: { isTrusted: boolean }): Promise<boolean> {
    if (!event.isTrusted) return false;
    const next = { ...this.prefs, [language]: { ...this.prefs[language], ...patch } };
    this.prefs = next;
    for (const l of this.#listeners) l(language);
    const port = this.#port();
    if (!port) return false;
    try {
      const r = await port.settingsSet(KEY, next as unknown as Value);
      return r.status === 'ok';
    } catch {
      return false;
    }
  }

  /** Hears every change (the editor turns a language's servers on or off). */
  listen(listener: (language: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

export const languageSettings = new LanguageSettings(() => api);
