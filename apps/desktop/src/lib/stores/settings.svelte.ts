// UI settings (theme, language) persisted through settings_get / settings_set. The core
// whitelists keys and values; this store parses tolerantly and falls back to defaults.

import type { LanguageSetting } from '$lib/i18n/index.svelte';
import type { Api, IpcError, SettingKey, Value } from '$lib/ipc/client';

export type ThemeSetting = 'dark' | 'light' | 'system';
export type Theme = 'dark' | 'light';

export const THEMES: readonly ThemeSetting[] = ['dark', 'light', 'system'];
export const LANGUAGE_SETTINGS: readonly LanguageSetting[] = ['system', 'en', 'ru'];
export const DEFAULT_THEME: ThemeSetting = 'dark';
export const DEFAULT_LANGUAGE: LanguageSetting = 'system';

function oneOf<T extends string>(allowed: readonly T[], value: Value | null): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export const parseTheme = (value: Value | null): ThemeSetting | null => oneOf(THEMES, value);
export const parseLanguage = (value: Value | null): LanguageSetting | null => oneOf(LANGUAGE_SETTINGS, value);

export function effectiveTheme(setting: ThemeSetting, prefersDark: boolean): Theme {
  if (setting === 'system') return prefersDark ? 'dark' : 'light';
  return setting;
}

export type SettingsApi = Pick<Api, 'settingsGet' | 'settingsSet'>;

export class SettingsStore {
  theme = $state<ThemeSetting>(DEFAULT_THEME);
  language = $state<LanguageSetting>(DEFAULT_LANGUAGE);
  /** The last failed save, shown in the status bar until dismissed. */
  saveError = $state<IpcError | null>(null);
  loaded = $state(false);

  readonly #api: SettingsApi;

  constructor(api: SettingsApi) {
    this.#api = api;
  }

  /** Reads the stored values; anything missing, invalid or unreachable keeps the default. */
  async load(): Promise<void> {
    try {
      const [theme, language] = await Promise.all([
        this.#api.settingsGet('ui.theme'),
        this.#api.settingsGet('ui.language'),
      ]);
      if (theme.status === 'ok') this.theme = parseTheme(theme.data) ?? DEFAULT_THEME;
      if (language.status === 'ok') this.language = parseLanguage(language.data) ?? DEFAULT_LANGUAGE;
    } finally {
      this.loaded = true;
    }
  }

  setTheme(value: ThemeSetting): Promise<boolean> {
    this.theme = value;
    return this.#save('ui.theme', value);
  }

  setLanguage(value: LanguageSetting): Promise<boolean> {
    this.language = value;
    return this.#save('ui.language', value);
  }

  /** The new value stays applied for this run even when saving fails. */
  async #save(key: SettingKey, value: string): Promise<boolean> {
    try {
      const result = await this.#api.settingsSet(key, value);
      if (result.status === 'error') {
        this.saveError = result.error;
        return false;
      }
      this.saveError = null;
      return true;
    } catch (e) {
      this.saveError = { kind: 'platform', message: e instanceof Error ? e.message : String(e) };
      return false;
    }
  }
}
