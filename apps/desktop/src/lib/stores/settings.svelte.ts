// UI settings persisted through settings_get / settings_set. The core whitelists keys and
// values; this store parses tolerantly and falls back to defaults.

import type { Api, IpcError, SettingKey, Value } from '$lib/ipc/client';
import type { ShellKind } from '$lib/ipc/bindings';

export type ThemeSetting = 'dark' | 'light' | 'system';
export type Theme = 'dark' | 'light';

export const THEMES: readonly ThemeSetting[] = ['dark', 'light', 'system'];
export const DEFAULT_THEME: ThemeSetting = 'dark';

function oneOf<T extends string>(allowed: readonly T[], value: Value | null): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export const parseTheme = (value: Value | null): ThemeSetting | null => oneOf(THEMES, value);

/** The shell a new terminal starts (W3-15): 'auto' or a shell kind. */
export type ShellSetting = 'auto' | ShellKind;
export const SHELL_SETTINGS: readonly ShellSetting[] = [
  'auto',
  'pwsh',
  'windowsPowerShell',
  'cmd',
  'gitBash',
  'wsl',
];
export const parseShell = (value: Value | null): ShellSetting | null => oneOf(SHELL_SETTINGS, value);

export function effectiveTheme(setting: ThemeSetting, prefersDark: boolean): Theme {
  if (setting === 'system') return prefersDark ? 'dark' : 'light';
  return setting;
}

export type SettingsApi = Pick<Api, 'settingsGet' | 'settingsSet'>;

export class SettingsStore {
  theme = $state<ThemeSetting>(DEFAULT_THEME);
  /** The profile new chats start with (an identity choice; brief 3.5). */
  defaultProfile = $state<string | null>(null);
  /** "Show thinking summaries" (E1; default on): chats ask for them from their next start. */
  thinkingSummaries = $state(true);
  /** "Show cost estimates" (W3-05, ux-audit P2-3; default off): the turn footer's estimate. */
  showCostEstimate = $state(false);
  /** The shell new terminals start (W3-15; 'auto': PowerShell 7, Windows PowerShell, cmd). */
  defaultShell = $state<ShellSetting>('auto');
  /** The last failed save, shown among the title bar warnings until a save succeeds. */
  saveError = $state<IpcError | null>(null);
  loaded = $state(false);

  readonly #api: SettingsApi;

  constructor(api: SettingsApi) {
    this.#api = api;
  }

  /** Reads the stored values; anything missing, invalid or unreachable keeps the default. */
  async load(): Promise<void> {
    try {
      const [theme, profile, thinking, cost, shell] = await Promise.all([
        this.#api.settingsGet('ui.theme'),
        this.#api.settingsGet('ui.defaultProfile'),
        this.#api.settingsGet('chat.thinkingSummaries'),
        this.#api.settingsGet('chat.showCostEstimate'),
        this.#api.settingsGet('terminal.defaultShell'),
      ]);
      if (theme.status === 'ok') this.theme = parseTheme(theme.data) ?? DEFAULT_THEME;
      if (profile.status === 'ok' && typeof profile.data === 'string') this.defaultProfile = profile.data;
      if (thinking.status === 'ok' && typeof thinking.data === 'boolean')
        this.thinkingSummaries = thinking.data;
      if (cost.status === 'ok' && typeof cost.data === 'boolean') this.showCostEstimate = cost.data;
      if (shell.status === 'ok') this.defaultShell = parseShell(shell.data) ?? 'auto';
    } finally {
      this.loaded = true;
    }
  }

  setTheme(value: ThemeSetting): Promise<boolean> {
    this.theme = value;
    return this.#save('ui.theme', value);
  }

  setDefaultProfile(id: string): Promise<boolean> {
    this.defaultProfile = id;
    return this.#save('ui.defaultProfile', id);
  }

  setThinkingSummaries(on: boolean): Promise<boolean> {
    this.thinkingSummaries = on;
    return this.#save('chat.thinkingSummaries', on);
  }

  setShowCostEstimate(on: boolean): Promise<boolean> {
    this.showCostEstimate = on;
    return this.#save('chat.showCostEstimate', on);
  }

  setDefaultShell(value: ShellSetting): Promise<boolean> {
    this.defaultShell = value;
    return this.#save('terminal.defaultShell', value);
  }

  /** The new value stays applied for this run even when saving fails. */
  async #save(key: SettingKey, value: Value): Promise<boolean> {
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
