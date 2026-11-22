import { describe, expect, it, vi } from 'vitest';
import type { SessionListItem, SettingKey, Value } from '$lib/ipc/client';
import { groupSessions, safeColor } from '$lib/sessions';
import { AppStore, type AppApi } from './app.svelte';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_THEME,
  effectiveTheme,
  parseLanguage,
  parseTheme,
  SettingsStore,
  type SettingsApi,
} from './settings.svelte';
import { UiStore } from './ui.svelte';

function settingsApi(stored: Partial<Record<SettingKey, Value>> = {}) {
  const values = new Map<SettingKey, Value>(Object.entries(stored) as [SettingKey, Value][]);
  const settingsGet = vi.fn<SettingsApi['settingsGet']>(async (key) => ({
    status: 'ok',
    data: values.get(key) ?? null,
  }));
  const settingsSet = vi.fn<SettingsApi['settingsSet']>(async (key, value) => {
    values.set(key, value);
    return { status: 'ok', data: null };
  });
  return { api: { settingsGet, settingsSet }, values, settingsSet };
}

describe('SettingsStore', () => {
  it('starts on the defaults: dark theme, system language', () => {
    const store = new SettingsStore(settingsApi().api);
    expect(store.theme).toBe('dark');
    expect(store.language).toBe('system');
    expect(DEFAULT_THEME).toBe('dark');
    expect(DEFAULT_LANGUAGE).toBe('system');
  });

  it('loads stored values and ignores invalid ones', async () => {
    const store = new SettingsStore(settingsApi({ 'ui.theme': 'light', 'ui.language': 'klingon' }).api);
    await store.load();
    expect(store.theme).toBe('light');
    expect(store.language).toBe('system');
    expect(store.loaded).toBe(true);
  });

  it('persists changes through settings_set', async () => {
    const { api, values, settingsSet } = settingsApi();
    const store = new SettingsStore(api);
    expect(await store.setLanguage('ru')).toBe(true);
    expect(await store.setTheme('system')).toBe(true);
    expect(settingsSet).toHaveBeenCalledWith('ui.language', 'ru');
    expect(values.get('ui.theme')).toBe('system');
    expect(store.saveError).toBeNull();
  });

  it('keeps the new value for this run when saving fails', async () => {
    const { api } = settingsApi();
    api.settingsSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', message: 'disk full' },
    });
    const store = new SettingsStore(api);
    expect(await store.setTheme('light')).toBe(false);
    expect(store.theme).toBe('light');
    expect(store.saveError).toEqual({ kind: 'storage', message: 'disk full' });
  });

  it('parses only whitelisted values', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('neon')).toBeNull();
    expect(parseTheme(1)).toBeNull();
    expect(parseLanguage('ru')).toBe('ru');
    expect(parseLanguage(null)).toBeNull();
  });

  it('resolves the effective theme', () => {
    expect(effectiveTheme('dark', false)).toBe('dark');
    expect(effectiveTheme('light', true)).toBe('light');
    expect(effectiveTheme('system', true)).toBe('dark');
    expect(effectiveTheme('system', false)).toBe('light');
  });
});

function session(
  id: string,
  project: string,
  extra: Partial<SessionListItem['session']> = {},
  lastEventAt = 0,
): SessionListItem {
  return {
    session: {
      id,
      providerId: 'p',
      profileId: 'prof',
      projectId: project,
      worktreeId: null,
      transport: 'pty',
      vendorSessions: [],
      title: `Session ${id}`,
      status: { state: 'idle' },
      parentSessionId: null,
      createdAt: 0,
      archived: false,
      ...extra,
    },
    projectPath: project,
    profileLabel: 'Work',
    profileColor: '#4f9fd5',
    lastEventAt,
    openInteractions: 0,
    runningSubagents: 0,
  };
}

describe('AppStore', () => {
  it('loads info and the (empty) lists', async () => {
    const api: AppApi = {
      appInfo: async () => ({
        status: 'ok',
        data: {
          name: 'Dardanus',
          version: '0.1.0',
          debug: true,
          dataRoot: 'D:\\dh',
          osLocale: 'ru-RU',
          storage: 'memory',
          warnings: [{ code: 'settingsNotSaved', detail: null }],
          build: { target: 't', profile: 'debug', tauriVersion: '2', webviewVersion: null },
        },
      }),
      listProfiles: async () => ({ status: 'ok', data: [] }),
      listSessions: async () => ({ status: 'ok', data: [] }),
    };
    const store = new AppStore(api);
    await store.load();
    expect(store.info?.osLocale).toBe('ru-RU');
    expect(store.warnings).toHaveLength(1);
    expect(store.sessions).toEqual([]);
    expect(store.unreachable).toBe(false);
  });

  it('marks the core unreachable when invoke throws', async () => {
    const fail = async () => {
      throw new TypeError('no IPC');
    };
    const store = new AppStore({ appInfo: fail, listProfiles: fail, listSessions: fail });
    await store.load();
    expect(store.unreachable).toBe(true);
    expect(store.loaded).toBe(true);
  });
});

describe('groupSessions', () => {
  it('groups by project, skips archived, sorts by recent activity, filters by query', () => {
    const items = [
      session('a', 'C:\\src\\zeta', {}, 10),
      session('b', 'C:\\src\\alpha', {}, 5),
      session('c', 'C:\\src\\zeta', {}, 20),
      session('d', 'C:\\src\\alpha', { archived: true }, 30),
    ];
    const groups = groupSessions(items);
    expect(groups.map((g) => g.name)).toEqual(['alpha', 'zeta']);
    expect(groups[1]?.items.map((i) => i.session.id)).toEqual(['c', 'a']);
    expect(groups[0]?.items.map((i) => i.session.id)).toEqual(['b']);
    expect(groupSessions(items, 'session c').map((g) => g.name)).toEqual(['zeta']);
    expect(groupSessions([])).toEqual([]);
  });

  it('only lets #rrggbb colours through', () => {
    expect(safeColor('#4F9FD5')).toBe('#4F9FD5');
    expect(safeColor('red; background: url(https://x)')).toBe('var(--text-faint)');
    expect(safeColor('url(x)', '#000000')).toBe('#000000');
  });
});

describe('UiStore', () => {
  it('toggles panes in open order', () => {
    const ui = new UiStore();
    ui.togglePane('tasks');
    ui.togglePane('changes');
    expect(ui.panes).toEqual(['tasks', 'changes']);
    ui.togglePane('tasks');
    expect(ui.panes).toEqual(['changes']);
    expect(ui.isPaneOpen('changes')).toBe(true);
  });

  it('opens settings on a section and closes the palette', () => {
    const ui = new UiStore();
    ui.paletteOpen = true;
    ui.openSettings('about');
    expect(ui.view).toBe('settings');
    expect(ui.section).toBe('about');
    expect(ui.paletteOpen).toBe(false);
    ui.closeSettings();
    expect(ui.view).toBe('sessions');
  });
});
