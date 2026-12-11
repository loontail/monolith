// The settings as the window has them: read once and tolerantly, saved one by one, a change that could
// not be saved goes back and says why.

import { describe, expect, it, vi } from 'vitest';
import type { SettingKey, Value } from '$lib/ipc/client';
import { DEFAULT_THEME } from '@monolith/design-system/theme';
import { readSetting, settingDefault, SettingsStore, type SettingsApi } from './settings.svelte';

function core(stored: Partial<Record<SettingKey, Value>> = {}) {
  const values: Partial<Record<SettingKey, Value>> = { ...stored };
  const settingsGetAll = vi.fn<SettingsApi['settingsGetAll']>(async () => ({
    status: 'ok',
    data: { ...values },
  }));
  const settingsSet = vi.fn<SettingsApi['settingsSet']>(async (key, value) => {
    values[key] = value;
    return { status: 'ok', data: null };
  });
  return { api: { settingsGetAll, settingsSet }, values, settingsGetAll, settingsSet };
}
const refusal = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'storage' as const, message },
});

describe('SettingsStore', () => {
  it('starts on the defaults, as they are drawn', () => {
    const store = new SettingsStore(core().api);
    expect(store.theme).toBe('dark');
    expect(DEFAULT_THEME).toBe('dark');
    expect(store.textSize).toBe('normal');
    expect(store.codeFont).toBe('geistMono');
    const switches: [SettingKey, boolean][] = [
      ['notifications.needsYou', true],
      ['notifications.finished', false],
      ['notifications.limitResets', true],
      ['window.keepInTray', true],
      ['chat.thinkingSummaries', true],
      ['chat.checklist', true],
      ['git.backgroundFetch', false],
    ];
    for (const [key, on] of switches) expect(store.get(key), key).toBe(on);
    expect(store.get('chat.defaultPermission')).toBe('default');
    expect(store.get('git.pull')).toBe('rebase');
  });

  it('reads them once, in one call, and takes only values a setting has', async () => {
    const { api, settingsGetAll } = core({
      'ui.theme': 'light',
      'ui.textSize': 'Large',
      'ui.codeFont': 'consolas',
      'ui.keymap': ['Ctrl+KeyK'],
      'chat.defaultPermission': 'bypassPermissions',
      'git.pull': 'sideways',
      'notifications.needsYou': false,
      'notifications.finished': 'yes',
      'window.keepInTray': false,
    });
    const store = new SettingsStore(api);
    expect(store.loaded).toBe(false);
    await Promise.all([store.load(), store.load()]);
    await store.load();
    expect(settingsGetAll).toHaveBeenCalledTimes(1);
    expect(store.loaded).toBe(true);
    expect([store.theme, store.textSize, store.codeFont]).toEqual(['light', 'normal', 'consolas']);
    expect(store.get('ui.keymap')).toEqual({});
    expect(store.get('chat.defaultPermission')).toBe('default');
    expect(store.get('git.pull')).toBe('rebase');
    expect(store.get('notifications.needsYou')).toBe(false);
    expect(store.get('notifications.finished')).toBe(false);
    expect(store.get('window.keepInTray')).toBe(false);
  });

  it('reads them again after a read that failed', async () => {
    const { api, settingsGetAll } = core({ 'ui.theme': 'light' });
    settingsGetAll.mockRejectedValueOnce(new Error('no core'));
    settingsGetAll.mockResolvedValueOnce(refusal('closed'));
    const store = new SettingsStore(api);
    await store.load();
    expect([store.loaded, store.theme]).toEqual([true, 'dark']);
    await store.load();
    expect(store.theme).toBe('dark');
    await store.load();
    expect(store.theme).toBe('light');
    expect(settingsGetAll).toHaveBeenCalledTimes(3);
  });

  it('reads what it never read before it saves a change, so nothing is written over it', async () => {
    const { api, settingsGetAll, settingsSet, values } = core({ 'ui.keymap': { search: 'Ctrl+KeyJ' } });
    settingsGetAll.mockRejectedValueOnce(new Error('no core'));
    const store = new SettingsStore(api);
    await store.load();
    expect([store.loaded, store.known, store.get('ui.keymap')]).toEqual([true, false, {}]);
    // The core answers again.
    expect(await store.set('ui.textSize', 'large')).toBe(true);
    expect(store.known).toBe(true);
    expect(store.get('ui.keymap')).toEqual({ search: 'Ctrl+KeyJ' });
    expect(settingsSet).toHaveBeenCalledExactlyOnceWith('ui.textSize', 'large');
    expect(values['ui.keymap']).toEqual({ search: 'Ctrl+KeyJ' });
  });

  it('a change while the settings cannot be read is not saved, and says why', async () => {
    const { api, settingsGetAll, settingsSet, values } = core({ 'ui.keymap': { search: 'Ctrl+KeyJ' } });
    settingsGetAll.mockResolvedValue(refusal('database locked'));
    const store = new SettingsStore(api);
    await store.load();
    expect(await store.set('ui.keymap', { git: null })).toBe(false);
    expect(settingsSet).not.toHaveBeenCalled();
    expect(values['ui.keymap']).toEqual({ search: 'Ctrl+KeyJ' });
    expect(store.get('ui.keymap')).toEqual({});
    expect(store.failed.get('ui.keymap')).toBe('database locked');
    expect(store.known).toBe(false);
  });

  it('shows a change at once and saves it', async () => {
    const { api, values, settingsSet } = core();
    const store = new SettingsStore(api);
    const saving = store.set('ui.theme', 'system');
    expect(store.theme).toBe('system');
    expect(await saving).toBe(true);
    expect(settingsSet).toHaveBeenCalledWith('ui.theme', 'system');
    await store.set('git.pull', 'merge');
    expect(values).toEqual({ 'ui.theme': 'system', 'git.pull': 'merge' });
    expect(store.failed.size).toBe(0);
  });

  it('a change that cannot be saved goes back and says why, until the next one', async () => {
    const { api, settingsSet } = core({ 'ui.theme': 'light' });
    const store = new SettingsStore(api);
    await store.load();
    settingsSet.mockResolvedValueOnce(refusal('disk full'));
    expect(await store.set('ui.theme', 'system')).toBe(false);
    expect(store.theme).toBe('light');
    expect(store.failed.get('ui.theme')).toBe('disk full');
    // Another setting says nothing about it.
    await store.set('chat.checklist', false);
    expect(store.failed.get('ui.theme')).toBe('disk full');
    expect(store.failed.has('chat.checklist')).toBe(false);
    // The next change clears it; a core that does not answer is a reason too.
    settingsSet.mockRejectedValueOnce(new Error('no core'));
    const saving = store.set('ui.theme', 'dark');
    expect(store.failed.has('ui.theme')).toBe(false);
    expect(await saving).toBe(false);
    expect([store.theme, store.failed.get('ui.theme')]).toEqual(['light', 'no core']);
    expect(await store.set('ui.theme', 'dark')).toBe(true);
    expect([store.theme, store.failed.size]).toEqual(['dark', 0]);
  });

  it('saves again what was not saved', async () => {
    const { api, settingsSet, values } = core({ 'ui.theme': 'light' });
    const store = new SettingsStore(api);
    await store.load();
    settingsSet.mockResolvedValueOnce(refusal('locked')).mockResolvedValueOnce(refusal('locked'));
    await Promise.all([store.set('ui.theme', 'system'), store.set('chat.checklist', false)]);
    expect([store.failed.size, store.failures]).toEqual([2, 2]);
    settingsSet.mockResolvedValueOnce(refusal('locked'));
    expect(await store.retry()).toBe(false);
    expect([store.failed.size, store.failures]).toEqual([1, 3]);
    expect(await store.retry()).toBe(true);
    expect(values).toMatchObject({ 'ui.theme': 'system', 'chat.checklist': false });
    expect([store.theme, store.failed.size]).toEqual(['system', 0]);
    expect(await store.retry()).toBe(true);
  });

  it('a setting that was never stored goes back to its default', async () => {
    const { api, settingsSet } = core();
    const store = new SettingsStore(api);
    await store.load();
    settingsSet.mockResolvedValueOnce(refusal('disk full'));
    await store.set('notifications.finished', true);
    expect(store.get('notifications.finished')).toBe(false);
  });

  it('saves the changes of one setting one after the other; the last one is what is shown', async () => {
    const { api, values, settingsSet } = core();
    const store = new SettingsStore(api);
    const asked: Value[] = [];
    const waiting: (() => void)[] = [];
    settingsSet.mockImplementation(async (key, value) => {
      asked.push(value);
      await new Promise<void>((done) => waiting.push(done));
      if (value === 'small') return refusal('locked');
      values[key] = value;
      return { status: 'ok', data: null };
    });
    const step = async () => {
      waiting.shift()?.();
      await new Promise((done) => setTimeout(done, 0));
    };
    const all = [
      store.set('ui.textSize', 'large'),
      store.set('ui.textSize', 'small'),
      store.set('ui.textSize', 'normal'),
    ];
    await new Promise((done) => setTimeout(done, 0));
    expect(asked).toEqual(['large']);
    await step();
    expect(asked).toEqual(['large', 'small']);
    expect(store.textSize).toBe('normal');
    await step();
    // The one that failed was not the last: nothing goes back and nothing is said.
    expect([store.textSize, store.failed.size]).toEqual(['normal', 0]);
    await step();
    expect(await Promise.all(all)).toEqual([true, false, true]);
    expect(values['ui.textSize']).toBe('normal');
    // The last one fails: what was saved before it.
    const last = [store.set('ui.textSize', 'large'), store.set('ui.textSize', 'small')];
    await new Promise((done) => setTimeout(done, 0));
    await step();
    await step();
    expect(await Promise.all(last)).toEqual([true, false]);
    expect([store.textSize, store.failed.get('ui.textSize')]).toEqual(['large', 'locked']);
  });

  it('a change made while they are read stays', async () => {
    const { api, settingsSet } = core({ 'ui.theme': 'light', 'ui.textSize': 'large' });
    let save: () => void = () => undefined;
    settingsSet.mockImplementation(async () => {
      await new Promise<void>((done) => (save = done));
      return { status: 'ok', data: null };
    });
    const store = new SettingsStore(api);
    const saving = store.set('ui.theme', 'system');
    await store.load();
    expect([store.theme, store.textSize]).toEqual(['system', 'large']);
    // The change goes out once they were read.
    await vi.waitFor(() => expect(settingsSet).toHaveBeenCalledOnce());
    save();
    await saving;
    expect(store.theme).toBe('system');
  });

  it('says whether the settings outlive this run', () => {
    let kept = true;
    const store = new SettingsStore(core().api, () => kept);
    expect(store.persistent).toBe(true);
    kept = false;
    expect(store.persistent).toBe(false);
    expect(new SettingsStore(core().api).persistent).toBe(true);
  });

  it('reads only what a setting may be', () => {
    expect(readSetting('ui.theme', 'dark')).toBe('dark');
    for (const bad of ['neon', 1, null, {}] as Value[]) expect(readSetting('ui.theme', bad)).toBeNull();
    expect(readSetting('ui.codeFont', "x', serif")).toBeNull();
    expect(readSetting('terminal.defaultShell', 'gitBash')).toBe('gitBash');
    // A Mac's shells are kinds too, read on either system.
    for (const kind of ['zsh', 'bash', 'fish']) expect(readSetting('terminal.defaultShell', kind)).toBe(kind);
    expect(readSetting('terminal.defaultShell', 'sh')).toBeNull();
    expect(readSetting('terminal.defaultShell', '/bin/zsh')).toBeNull();
    expect(readSetting('ui.keymap', { search: 'Ctrl+KeyK' })).toEqual({ search: 'Ctrl+KeyK' });
    expect(readSetting('ui.keymap', [])).toBeNull();
    expect(settingDefault('terminal.defaultShell')).toBe('auto');
  });
});
