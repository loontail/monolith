// The settings: read once at the app's start (again
// once the core answers, where that read failed), saved one by one as the user changes them, and never
// before they were read. The core checks keys and values; this store reads tolerantly,
// so a value that is missing or unreadable is the default. A change shows at once and goes back when
// it could not be saved, and `failed` says why until the next one.

import { SvelteMap } from 'svelte/reactivity';
import type { Api, SettingKey, Value } from '$lib/ipc/client';
import type { ShellKind } from '$lib/ipc/bindings';
import { EFFORTS, type Effort, type PermissionMode } from '$lib/runtime/types';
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
} from '@monolith/design-system/theme';

/**
 * The shell a new terminal starts: 'auto' or a shell kind, Windows' or macOS's (one of the other
 * system stays a valid value; that shell is just not found).
 */
export type ShellSetting = 'auto' | ShellKind;
export const SHELL_SETTINGS: readonly ShellSetting[] = [
  'auto',
  'pwsh',
  'windowsPowerShell',
  'cmd',
  'gitBash',
  'wsl',
  'zsh',
  'bash',
  'fish',
];
/** The modes a new chat may start in; bypass is asked per chat. */
export const START_MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const satisfies PermissionMode[];
export type StartMode = (typeof START_MODES)[number];
export const PULLS = ['merge', 'rebase'] as const;
export type Pull = (typeof PULLS)[number];
/** The model and effort a new chat starts with: what the last one picked. */
export interface ChatDefaults {
  model: string | null;
  effort: Effort | null;
  ultracode: boolean;
}
/** The chords the user changed: action to chord, null for none (stores/keymap.svelte.ts reads it). */
export type KeymapSetting = Record<string, string | null>;

/** What each setting is. */
export interface SettingValues {
  'ui.theme': ThemeSetting;
  'ui.textSize': TextSize;
  'ui.codeFont': CodeFont;
  'ui.keymap': KeymapSetting;
  'chat.defaultPermission': StartMode;
  'chat.thinkingSummaries': boolean;
  'chat.checklist': boolean;
  'chat.defaults.claude': ChatDefaults;
  'git.pull': Pull;
  'git.backgroundFetch': boolean;
  'terminal.defaultShell': ShellSetting;
  'editor.autosave': boolean;
  'editor.formatOnSave': boolean;
  'lsp.autoUpdate': boolean;
  'editor.wrapLines': boolean;
  'editor.showSpaces': boolean;
  'notifications.needsYou': boolean;
  'notifications.finished': boolean;
  'notifications.limitResets': boolean;
  'window.keepInTray': boolean;
  'updates.automatic': boolean;
}
export type SettingValue<K extends SettingKey> = SettingValues[K];
/** The settings whose value is a `V`. */
export type SettingsOf<V> = { [K in SettingKey]: SettingValues[K] extends V ? K : never }[SettingKey];

function oneOf<T>(allowed: readonly T[]): (value: Value) => T | null {
  return (value) => ((allowed as readonly unknown[]).includes(value) ? (value as T) : null);
}
const flag = (value: Value): boolean | null => (typeof value === 'boolean' ? value : null);
function record<T>(value: Value): T | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as T) : null;
}
/** A stored pick of model and effort; what is not one of them is left at its default. */
function chatDefaults(value: Value): ChatDefaults | null {
  const v = record<Record<string, Value>>(value);
  if (!v) return null;
  return {
    model: typeof v.model === 'string' && v.model !== '' ? v.model : null,
    effort: (EFFORTS as readonly Value[]).includes(v.effort ?? null) ? (v.effort as Effort) : null,
    ultracode: v.ultracode === true,
  };
}

/** The default of every setting, and how a stored value is read; null: it is none. */
const SETTINGS: {
  readonly [K in SettingKey]: {
    readonly unset: SettingValues[K];
    readonly read: (value: Value) => SettingValues[K] | null;
  };
} = {
  'ui.theme': { unset: DEFAULT_THEME, read: oneOf(THEMES) },
  'ui.textSize': { unset: DEFAULT_TEXT_SIZE, read: oneOf(TEXT_SIZES) },
  'ui.codeFont': { unset: DEFAULT_CODE_FONT, read: oneOf(CODE_FONTS) },
  'ui.keymap': { unset: {}, read: (value) => record<KeymapSetting>(value) },
  'chat.defaultPermission': { unset: 'default', read: oneOf(START_MODES) },
  'chat.thinkingSummaries': { unset: true, read: flag },
  'chat.checklist': { unset: true, read: flag },
  'chat.defaults.claude': { unset: { model: null, effort: null, ultracode: false }, read: chatDefaults },
  'git.pull': { unset: 'rebase', read: oneOf(PULLS) },
  'git.backgroundFetch': { unset: false, read: flag },
  'terminal.defaultShell': { unset: 'auto', read: oneOf(SHELL_SETTINGS) },
  'editor.autosave': { unset: true, read: flag },
  'editor.formatOnSave': { unset: false, read: flag },
  'lsp.autoUpdate': { unset: true, read: flag },
  'editor.wrapLines': { unset: false, read: flag },
  'editor.showSpaces': { unset: false, read: flag },
  'notifications.needsYou': { unset: true, read: flag },
  'notifications.finished': { unset: false, read: flag },
  'notifications.limitResets': { unset: true, read: flag },
  // The core sends the default of this build.
  'window.keepInTray': { unset: true, read: flag },
  'updates.automatic': { unset: true, read: flag },
};
const KEYS = Object.keys(SETTINGS) as SettingKey[];

/** What a setting is when nothing is stored. */
export function settingDefault<K extends SettingKey>(key: K): SettingValue<K> {
  return SETTINGS[key].unset;
}

/** A value from outside (the core, a dev mock's flag) as one of the setting's; null: it is none. */
export function readSetting<K extends SettingKey>(key: K, value: Value | null): SettingValue<K> | null {
  return value === null ? null : SETTINGS[key].read(value);
}

export type SettingsApi = Pick<Api, 'settingsGetAll' | 'settingsSet'>;

type Saved = { ok: true } | { ok: false; reason: string };

export class SettingsStore {
  /** The settings were read, or could not be. */
  loaded = $state(false);
  /** What the core keeps is known: the settings were read once. Until then nothing is written over it. */
  known = $state(false);
  /** Why the last change of a setting was not saved, until the next one. */
  readonly failed = new SvelteMap<SettingKey, string>();
  /** How many changes were not saved so far. */
  failures = $state(0);
  /** The changes in `failed`. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #tried = new Map<SettingKey, SettingValues[SettingKey]>();

  #values = $state.raw<Partial<SettingValues>>({});
  /** What the core has: where a change goes back to that was not saved. */
  #kept: Partial<SettingValues> = {};
  /** The last change of each setting that is on its way. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  readonly #saving = new Map<SettingKey, Promise<Saved>>();
  #loading: Promise<void> | null = null;
  /** Why the last read failed. */
  #unread = '';
  readonly #api: SettingsApi;
  readonly #persistent: () => boolean;

  /** `persistent`: the core keeps settings beyond this run. */
  constructor(api: SettingsApi, persistent: () => boolean = () => true) {
    this.#api = api;
    this.#persistent = persistent;
  }

  /** The settings outlive this run. */
  get persistent(): boolean {
    return this.#persistent();
  }

  /**
   * Reads the settings, once; a read that failed is made again by the next call (when the core is
   * reachable again, and before a change is saved).
   */
  load(): Promise<void> {
    this.#loading ??= this.#fetch().then((read) => {
      if (!read) this.#loading = null;
    });
    return this.#loading;
  }

  async #fetch(): Promise<boolean> {
    try {
      const result = await this.#api.settingsGetAll();
      if (result.status === 'error') {
        this.#unread = result.error.message;
        return false;
      }
      const read = Object.fromEntries(
        KEYS.map((key) => [key, readSetting(key, result.data[key] ?? null)]).filter(([, v]) => v !== null),
      ) as Partial<SettingValues>;
      this.#kept = { ...this.#kept, ...read };
      // A change made meanwhile is newer.
      const own = Object.fromEntries([...this.#saving.keys()].map((key) => [key, this.#values[key]]));
      this.#values = { ...this.#values, ...read, ...own };
      this.known = true;
      return true;
    } catch (e) {
      this.#unread = e instanceof Error ? e.message : String(e);
      return false;
    } finally {
      this.loaded = true;
    }
  }

  get<K extends SettingKey>(key: K): SettingValue<K> {
    return this.#values[key] ?? settingDefault(key);
  }

  /** The user's change: shown at once, saved after the ones before it; false when it was not. */
  async set<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<boolean> {
    this.failed.delete(key);
    this.#values = { ...this.#values, [key]: value };
    const saving = (this.#saving.get(key) ?? Promise.resolve()).then(() => this.#save(key, value));
    this.#saving.set(key, saving);
    const saved = await saving;
    // A later change decides what is shown.
    if (this.#saving.get(key) === saving) {
      this.#saving.delete(key);
      if (!saved.ok) {
        this.#values = { ...this.#values, [key]: this.#kept[key] };
        this.failed.set(key, saved.reason);
        this.failures += 1;
        this.#tried.set(key, value);
      }
    }
    return saved.ok;
  }

  /** The user's "Try again": saves the changes that were not saved; false when one was not again. */
  async retry(): Promise<boolean> {
    const again = [...this.failed.keys()].map((key) => this.set(key, this.#tried.get(key) as never));
    return (await Promise.all(again)).every((saved) => saved);
  }

  async #save<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<Saved> {
    // Nothing is written over what could not be read: a whole map (the keys) would lose what it holds.
    if (!this.known) await this.load();
    if (!this.known) return { ok: false, reason: this.#unread };
    try {
      const result = await this.#api.settingsSet(key, value as Value);
      if (result.status === 'error') return { ok: false, reason: result.error.message };
      this.#kept = { ...this.#kept, [key]: value };
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }

  // ---- What others follow ----

  get theme(): ThemeSetting {
    return this.get('ui.theme');
  }
  get textSize(): TextSize {
    return this.get('ui.textSize');
  }
  get codeFont(): CodeFont {
    return this.get('ui.codeFont');
  }
  get defaultShell(): ShellSetting {
    return this.get('terminal.defaultShell');
  }
}
