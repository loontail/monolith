// UI settings persisted through settings_get / settings_set. The core whitelists keys and
// values; this store parses tolerantly and falls back to defaults.

import type { Api, IpcError, SettingKey, Value } from '$lib/ipc/client';
import type { ShellKind } from '$lib/ipc/bindings';
import {
  CODE_FONTS,
  DEFAULT_CODE_FONT,
  DEFAULT_TEXT_SIZE,
  DEFAULT_THEME,
  TEXT_SIZES,
  THEMES,
  type CodeFont,
  type TextSize,
  type ThemeSetting,
} from '$lib/theme.svelte';

function oneOf<T extends string>(allowed: readonly T[], value: Value | null): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export const parseTheme = (value: Value | null): ThemeSetting | null => oneOf(THEMES, value);
export const parseTextSize = (value: Value | null): TextSize | null => oneOf(TEXT_SIZES, value);
export const parseCodeFont = (value: Value | null): CodeFont | null => oneOf(CODE_FONTS, value);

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

export type SettingsApi = Pick<Api, 'settingsGet' | 'settingsSet'>;

export class SettingsStore {
  theme = $state<ThemeSetting>(DEFAULT_THEME);
  /** Settings, Appearance: the text size and the code font (design-system.md 2.5). */
  textSize = $state<TextSize>(DEFAULT_TEXT_SIZE);
  codeFont = $state<CodeFont>(DEFAULT_CODE_FONT);
  /** The profile new chats start with (an identity choice; brief 3.5). */
  defaultProfile = $state<string | null>(null);
  /** "Show thinking summaries" (E1; default on): chats ask for them from their next start. */
  thinkingSummaries = $state(true);
  /** "Show cost estimates" (W3-05, ux-audit P2-3; default off): the turn footer's estimate. */
  showCostEstimate = $state(false);
  /** The shell new terminals start (W3-15; 'auto': PowerShell 7, Windows PowerShell, cmd). */
  defaultShell = $state<ShellSetting>('auto');
  /** Settings › Notifications (W3-11; each on by default): when a chat needs you. */
  notifyNeedsYou = $state(true);
  /** When a chat finishes (no background task left). */
  notifyFinished = $state(true);
  /** The waiting cards' count on the taskbar button. */
  notifyBadge = $state(true);
  /** The Claude Code version whose "updated: re-verify" note was dismissed (W3-11). */
  cliVersionSeen = $state<string | null>(null);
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
      const [theme, size, font, profile, thinking, cost, shell, needsYou, finished, badge, seen] =
        await Promise.all([
          this.#api.settingsGet('ui.theme'),
          this.#api.settingsGet('ui.textSize'),
          this.#api.settingsGet('ui.codeFont'),
          this.#api.settingsGet('ui.defaultProfile'),
          this.#api.settingsGet('chat.thinkingSummaries'),
          this.#api.settingsGet('chat.showCostEstimate'),
          this.#api.settingsGet('terminal.defaultShell'),
          this.#api.settingsGet('notifications.needsYou'),
          this.#api.settingsGet('notifications.finished'),
          this.#api.settingsGet('notifications.badge'),
          this.#api.settingsGet('attention.cliVersionSeen'),
        ]);
      if (theme.status === 'ok') this.theme = parseTheme(theme.data) ?? DEFAULT_THEME;
      if (size.status === 'ok') this.textSize = parseTextSize(size.data) ?? DEFAULT_TEXT_SIZE;
      if (font.status === 'ok') this.codeFont = parseCodeFont(font.data) ?? DEFAULT_CODE_FONT;
      if (profile.status === 'ok' && typeof profile.data === 'string') this.defaultProfile = profile.data;
      if (thinking.status === 'ok' && typeof thinking.data === 'boolean')
        this.thinkingSummaries = thinking.data;
      if (cost.status === 'ok' && typeof cost.data === 'boolean') this.showCostEstimate = cost.data;
      if (shell.status === 'ok') this.defaultShell = parseShell(shell.data) ?? 'auto';
      if (needsYou.status === 'ok' && typeof needsYou.data === 'boolean') this.notifyNeedsYou = needsYou.data;
      if (finished.status === 'ok' && typeof finished.data === 'boolean') this.notifyFinished = finished.data;
      if (badge.status === 'ok' && typeof badge.data === 'boolean') this.notifyBadge = badge.data;
      if (seen.status === 'ok' && typeof seen.data === 'string') this.cliVersionSeen = seen.data;
    } finally {
      this.loaded = true;
    }
  }

  setTheme(value: ThemeSetting): Promise<boolean> {
    this.theme = value;
    return this.#save('ui.theme', value);
  }

  setTextSize(value: TextSize): Promise<boolean> {
    this.textSize = value;
    return this.#save('ui.textSize', value);
  }

  setCodeFont(value: CodeFont): Promise<boolean> {
    this.codeFont = value;
    return this.#save('ui.codeFont', value);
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

  setNotifyNeedsYou(on: boolean): Promise<boolean> {
    this.notifyNeedsYou = on;
    return this.#save('notifications.needsYou', on);
  }

  setNotifyFinished(on: boolean): Promise<boolean> {
    this.notifyFinished = on;
    return this.#save('notifications.finished', on);
  }

  setNotifyBadge(on: boolean): Promise<boolean> {
    this.notifyBadge = on;
    return this.#save('notifications.badge', on);
  }

  /** The chords the user chose (stores/keymap.svelte.ts reads and applies them). */
  setKeymap(value: Record<string, string | null>): Promise<boolean> {
    return this.#save('ui.keymap', value);
  }

  /** "Got it" on the status bar's "Claude Code updated" note: it does not show again for it. */
  setCliVersionSeen(version: string): Promise<boolean> {
    this.cliVersionSeen = version;
    return this.#save('attention.cliVersionSeen', version);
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
