import { describe, expect, it, vi } from 'vitest';
import type { IpcError, ProjectItem, SettingKey, Value } from '$lib/ipc/client';
import { project } from '$lib/testing';
import { AppStore, sortProjects, type AppApi } from './app.svelte';
import { LayoutStore } from './layout.svelte';
import { MAX_NOTICES, NoticeStore } from './notices.svelte';
import { ProjectActions, type ProjectApi } from './projects.svelte';
import { parseCodeFont, parseTextSize, parseTheme, SettingsStore, type SettingsApi } from './settings.svelte';
import { DEFAULT_THEME } from '$lib/theme.svelte';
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
  it('starts on the default: the dark (black) theme', () => {
    const store = new SettingsStore(settingsApi().api);
    expect(store.theme).toBe('dark');
    expect(store.textSize).toBe('normal');
    expect(store.codeFont).toBe('geistMono');
    expect(store.defaultProfile).toBeNull();
    expect(DEFAULT_THEME).toBe('dark');
  });

  it('loads stored values and ignores invalid ones', async () => {
    const light = new SettingsStore(
      settingsApi({
        'ui.theme': 'light',
        'ui.textSize': 'large',
        'ui.codeFont': 'consolas',
        'ui.defaultProfile': 'home1234',
      }).api,
    );
    await light.load();
    expect(light.theme).toBe('light');
    expect(light.textSize).toBe('large');
    expect(light.codeFont).toBe('consolas');
    expect(light.defaultProfile).toBe('home1234');
    expect(light.loaded).toBe(true);
    const neon = new SettingsStore(
      settingsApi({
        'ui.theme': 'neon',
        'ui.textSize': 'Large',
        'ui.codeFont': 'Comic Sans',
        'ui.defaultProfile': 3,
      }).api,
    );
    await neon.load();
    expect(neon.theme).toBe('dark');
    expect(neon.textSize).toBe('normal');
    expect(neon.codeFont).toBe('geistMono');
    expect(neon.defaultProfile).toBeNull();
  });

  it('persists changes through settings_set', async () => {
    const { api, values, settingsSet } = settingsApi();
    const store = new SettingsStore(api);
    expect(await store.setTheme('system')).toBe(true);
    expect(await store.setTextSize('small')).toBe(true);
    expect(await store.setCodeFont('firaCode')).toBe(true);
    expect(await store.setDefaultProfile('work1234')).toBe(true);
    expect(settingsSet).toHaveBeenCalledWith('ui.theme', 'system');
    expect(settingsSet).toHaveBeenCalledWith('ui.textSize', 'small');
    expect(settingsSet).toHaveBeenCalledWith('ui.codeFont', 'firaCode');
    expect([store.textSize, store.codeFont]).toEqual(['small', 'firaCode']);
    expect(values.get('ui.defaultProfile')).toBe('work1234');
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

  it('reads and keeps the switches of "Window" and "Notify when" (AI-4)', async () => {
    const fresh = new SettingsStore(settingsApi().api);
    await fresh.load();
    expect([fresh.notifyNeedsYou, fresh.notifyFinished, fresh.notifyLimitResets, fresh.keepInTray]).toEqual([
      true,
      false,
      true,
      true,
    ]);
    const { api, values } = settingsApi({
      'notifications.needsYou': false,
      'notifications.finished': true,
      'notifications.limitResets': 'no',
      'window.keepInTray': false,
    });
    const store = new SettingsStore(api);
    await store.load();
    expect([store.notifyNeedsYou, store.notifyFinished, store.notifyLimitResets, store.keepInTray]).toEqual([
      false,
      true,
      true,
      false,
    ]);
    await store.setNotifyLimitResets(false);
    await store.setKeepInTray(true);
    expect(values.get('notifications.limitResets')).toBe(false);
    expect(values.get('window.keepInTray')).toBe(true);
  });

  it('parses only whitelisted values', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('neon')).toBeNull();
    expect(parseTheme(1)).toBeNull();
    expect(parseTheme(null)).toBeNull();
    expect(parseTextSize('large')).toBe('large');
    expect(parseTextSize('11px')).toBeNull();
    expect(parseCodeFont('jetBrainsMono')).toBe('jetBrainsMono');
    expect(parseCodeFont("x', serif")).toBeNull();
  });
});

function appApi(projects: ProjectItem[] = []): AppApi {
  return {
    appInfo: async () => ({
      status: 'ok',
      data: {
        name: 'Monolith',
        version: '0.1.0',
        debug: true,
        dataRoot: 'D:\\dh',
        storage: 'memory',
        warnings: [{ code: 'settingsNotSaved', detail: null }],
        build: { target: 't', profile: 'debug', tauriVersion: '2', webviewVersion: null },
      },
    }),
    listProfiles: async () => ({ status: 'ok', data: [] }),
    listSessions: async () => ({ status: 'ok', data: [] }),
    projectsList: async () => ({ status: 'ok', data: projects }),
  };
}

describe('AppStore', () => {
  it('loads info, lists and projects sorted by name', async () => {
    const store = new AppStore(appApi([project('b', 'zeta'), project('a', 'Alpha'), project('c', 'beta')]));
    await store.load();
    expect(store.info?.version).toBe('0.1.0');
    expect(store.warnings).toHaveLength(1);
    expect(store.sessions).toEqual([]);
    expect(store.projects.map((p) => p.name)).toEqual(['Alpha', 'beta', 'zeta']);
    expect(store.project('c')?.name).toBe('beta');
    expect(store.unreachable).toBe(false);
  });

  it('marks the core unreachable when invoke throws', async () => {
    const fail = async () => {
      throw new TypeError('no IPC');
    };
    const store = new AppStore({ appInfo: fail, listProfiles: fail, listSessions: fail, projectsList: fail });
    await store.load();
    expect(store.unreachable).toBe(true);
    expect(store.loaded).toBe(true);
    expect(store.lists).toBeNull();
  });

  it('knows its lists once both were read, and is reachable again with the next answer', async () => {
    const error = { kind: 'storage', message: 'The database is locked' } as const;
    const api = appApi([project('a')]);
    const good = { ...api };
    const known = vi.fn();
    api.projectsList = async () => ({ status: 'error', error });
    api.appInfo = async () => {
      throw new TypeError('no IPC');
    };
    const store = new AppStore(api);
    void store.known.then(known);
    const first = store.load();
    expect(store.loading).toBe(true);
    await first;
    expect([store.loaded, store.loading, store.unreachable]).toEqual([true, false, true]);
    // An error is an answer, and no list.
    expect([store.chatsRead, store.projectsRead, store.lists]).toEqual([true, false, null]);
    await store.reloadProjects();
    expect(store.unreachable).toBe(false);
    expect(store.lists).toBeNull();
    expect(known).not.toHaveBeenCalled();

    Object.assign(api, good);
    await store.load();
    expect(store.unreachable).toBe(false);
    expect(store.lists?.projects.map((p) => p.id)).toEqual(['a']);
    expect(store.lists?.sessions).toEqual([]);
    expect(known).toHaveBeenCalledTimes(1);
  });

  it('keeps what it has when a reload fails', async () => {
    const api = appApi([project('a')]);
    const store = new AppStore(api);
    await store.load();
    const fail = async () => {
      throw new TypeError('no IPC');
    };
    Object.assign(api, { projectsList: fail, listSessions: fail, listProfiles: fail });
    for (const reload of ['reloadProjects', 'reloadSessions', 'reloadProfiles'] as const) {
      await store[reload]();
      expect(store.unreachable, reload).toBe(true);
    }
    expect(store.lists?.projects).toHaveLength(1);
    expect([store.chatsRead, store.projectsRead]).toEqual([true, true]);
    Object.assign(api, appApi([project('a'), project('b')]));
    await store.reloadProjects();
    expect(store.unreachable).toBe(false);
    expect(store.lists?.projects).toHaveLength(2);
  });

  it('sorts projects naturally and keeps folders apart', () => {
    const sorted = sortProjects([
      project('x', 'app 10'),
      project('y', 'app 9'),
      project('z', 'App 9', { path: 'D:\\a' }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(['y', 'z', 'x']);
  });
});

function projectFixture(initial: ProjectItem[] = []) {
  const list = {
    projects: initial,
    reloadProjects: vi.fn(async () => {}),
  };
  const notices = new NoticeStore();
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const err = (error: IpcError) => ({ status: 'error' as const, error });
  const api = {
    pickFolder: vi.fn<ProjectApi['pickFolder']>(async () => ok('C:\\src\\app')),
    projectAdd: vi.fn<ProjectApi['projectAdd']>(async () => ok(project('new', 'app'))),
    projectRename: vi.fn<ProjectApi['projectRename']>(async (id, name) => ok(project(id, name))),
    projectRemove: vi.fn<ProjectApi['projectRemove']>(async () => ok(null)),
    projectReveal: vi.fn<ProjectApi['projectReveal']>(async () => ok(null)),
  };
  const t = (key: string, params?: Record<string, string | number>) =>
    `${key} ${JSON.stringify(params ?? {})}`;
  const actions = new ProjectActions(api, list, notices, t);
  return { actions, api, list, notices, err };
}

describe('ProjectActions', () => {
  it('adds the picked folder and reloads the list', async () => {
    const { actions, api, list, notices } = projectFixture();
    const added = await actions.addFromPicker();
    expect(added?.id).toBe('new');
    expect(api.projectAdd).toHaveBeenCalledWith('C:\\src\\app');
    expect(list.reloadProjects).toHaveBeenCalledOnce();
    expect(notices.items).toEqual([]);
    expect(actions.busy).toBe(false);
  });

  it('does nothing when the picker is cancelled', async () => {
    const { actions, api } = projectFixture();
    api.pickFolder.mockResolvedValueOnce({ status: 'ok', data: null });
    expect(await actions.addFromPicker()).toBeNull();
    expect(api.projectAdd).not.toHaveBeenCalled();
  });

  it('says so when the folder is already a project', async () => {
    const { actions, notices } = projectFixture([project('new', 'app')]);
    await actions.addFromPicker();
    expect(notices.items).toHaveLength(1);
    expect(notices.items[0]?.kind).toBe('info');
    expect(notices.items[0]?.text).toContain('project.alreadyAdded');
  });

  it('reports failures as notices', async () => {
    const { actions, api, notices, err } = projectFixture();
    api.projectAdd.mockResolvedValueOnce(err({ kind: 'invalidValue', message: 'the path is not a folder' }));
    expect(await actions.addFromPicker()).toBeNull();
    expect(notices.items[0]?.text).toContain('project.error.add');
    expect(notices.items[0]?.text).toContain('the path is not a folder');

    api.pickFolder.mockRejectedValueOnce(new Error('no IPC'));
    expect(await actions.addFromPicker()).toBeNull();
    expect(notices.items.at(-1)?.text).toContain('project.error.picker');
  });

  it('words a refused remove as "still has chats"', async () => {
    const { actions, api, list, notices, err } = projectFixture([project('p', 'web')]);
    api.projectRemove.mockResolvedValueOnce(
      err({ kind: 'inUse', message: 'project p still has 2 sessions' }),
    );
    expect(await actions.remove('p')).toBe(false);
    expect(notices.items[0]?.text).toContain('project.error.inUse');
    expect(notices.items[0]?.text).toContain('web');
    expect(list.reloadProjects).not.toHaveBeenCalled();
    expect(await actions.remove('p')).toBe(true);
    expect(list.reloadProjects).toHaveBeenCalledOnce();
  });

  it('renames and reveals', async () => {
    const { actions, api, notices, err } = projectFixture([project('p', 'web')]);
    expect(await actions.rename('p', 'Web')).toBe(true);
    expect(api.projectRename).toHaveBeenCalledWith('p', 'Web');
    expect(await actions.reveal('p')).toBe(true);
    api.projectReveal.mockResolvedValueOnce(err({ kind: 'platform', message: 'gone' }));
    expect(await actions.reveal('p')).toBe(false);
    expect(notices.items[0]?.text).toContain('project.error.reveal');
  });

  it('runs one picker at a time', async () => {
    const { actions, api } = projectFixture();
    let release: (value: { status: 'ok'; data: string | null }) => void = () => {};
    api.pickFolder.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const first = actions.addFromPicker();
    expect(actions.busy).toBe(true);
    expect(await actions.addFromPicker()).toBeNull();
    release({ status: 'ok', data: null });
    expect(await first).toBeNull();
    expect(api.pickFolder).toHaveBeenCalledOnce();
  });
});

describe('NoticeStore', () => {
  it('folds repeats and keeps at most four, the oldest info leaving first, an error never', () => {
    const notices = new NoticeStore();
    notices.push('info', 'a');
    notices.push('info', 'b');
    notices.push('error', 'a');
    expect(notices.items.map((n) => n.text)).toEqual(['b', 'a']);
    notices.push('info', 'c');
    notices.push('info', 'd');
    notices.push('info', 'e');
    expect(notices.items.map((n) => n.text)).toEqual(['a', 'c', 'd', 'e']);
    for (const text of ['f', 'g', 'h', 'i']) notices.push('error', text);
    expect(notices.items.map((n) => n.text)).toEqual(['a', 'f', 'g', 'h', 'i']);
    expect(MAX_NOTICES).toBe(4);
    notices.dismiss(notices.items[0]?.id ?? 0);
    expect(notices.items.map((n) => n.text)).toEqual(['f', 'g', 'h', 'i']);
  });

  it('errors stay until they are closed, an info only when it is asked to', () => {
    const notices = new NoticeStore();
    notices.push('info', 'goes');
    notices.push('error', 'stays');
    notices.push('info', 'stays too', { sticky: true });
    expect(notices.items.map((n) => n.sticky)).toEqual([false, true, true]);
  });

  it('runs a notice’s action once, and the notice goes', () => {
    const notices = new NoticeStore();
    const run = vi.fn();
    const id = notices.push('info', 'Archived "Fix the build"', { action: { label: 'Undo', run } });
    notices.act(id);
    notices.act(id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notices.items).toEqual([]);
  });
});

describe('UiStore', () => {
  it('shows one of Settings, Search and the + menu at a time', () => {
    const ui = new UiStore();
    ui.openSearch();
    ui.openSettings('about');
    expect(ui.settings).toEqual({ open: true, section: 'about', focus: null });
    expect(ui.search.open).toBe(false);
    ui.closeSettings();
    expect(ui.settings.open).toBe(false);
    // The section stays for the next time.
    ui.openSettings();
    expect(ui.settings.section).toBe('about');
    ui.openSettings('accounts', { account: 'work1234' });
    expect(ui.settings.focus).toEqual({ account: 'work1234' });
    ui.closeSettings();

    ui.openSearch('is:archived ', 'chats');
    expect(ui.search).toEqual({ open: true, query: 'is:archived ', scope: 'chats' });
    ui.openPlus('file', 'p1', 'main');
    expect(ui.search.open).toBe(false);
    expect(ui.plus).toEqual({ open: true, step: 'file', projectId: 'p1', query: 'main' });
    ui.toggleSearch();
    expect(ui.plus.open).toBe(false);
    expect(ui.search).toEqual({ open: true, query: '', scope: 'all' });
    ui.toggleSearch();
    expect(ui.search.open).toBe(false);
  });

  it('opens a chat in its expanded project, and New chat in the project asked for', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout);
    ui.openChat('s1', 'p1');
    layout.openPanel('files');
    expect(ui.chatId).toBe('s1');
    expect(layout.active.kind).toBe('chat');
    expect(ui.expanded.has('p1')).toBe(true);
    ui.newChat('p2');
    // New chat stands beside the chat; the panel waits for it.
    expect(layout.active.kind).toBe('new');
    expect(ui.chatId).toBe('s1');
    expect(layout.panel).toBe('files');
    expect(ui.composerProjectId).toBe('p2');
    ui.newChat();
    expect(ui.composerProjectId).toBe('p2');
    ui.toggleExpanded('p1');
    expect(ui.expanded.has('p1')).toBe(false);
    ui.toggleAllShown('p1');
    expect(ui.allShown.has('p1')).toBe(true);
    ui.toggleAllShown('p1');
    expect(ui.allShown.has('p1')).toBe(false);
  });

  it('opens the Inbox over whatever is on screen', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout);
    ui.openChat('s1', 'p1');
    ui.openSettings();
    ui.openInbox();
    expect(ui.settings.open).toBe(false);
    expect(layout.active.kind).toBe('inbox');
    expect(ui.chatId).toBe('s1');
  });

  it('shows the agents of a chat: the chat opens first, one agent opens its own view', () => {
    const layout = new LayoutStore({
      storage: null,
      chatProject: (id) => (id === 'gone' ? null : `project of ${id}`),
    });
    const ui = new UiStore(layout);
    ui.openAgents('s1');
    expect(layout.chatOnScreen).toBe('s1');
    expect(layout.panelShown).toBe('agents');
    expect(ui.agentKey).toBeNull();
    ui.openAgents('s1', ['toolu_1']);
    expect(ui.agentKey).toEqual({ chatId: 's1', key: 'toolu_1' });
    ui.openAgents('s2', ['toolu_2', 'toolu_3']);
    expect(layout.chatOnScreen).toBe('s2');
    expect(ui.agentKey).toBeNull();
    expect(ui.agentsAsked).toEqual({ chatId: 's2', keys: ['toolu_2', 'toolu_3'] });
    // A chat that is gone opens nothing.
    layout.closePanel();
    ui.openAgents('gone');
    expect(layout.chatId).toBe('s2');
    expect(layout.panel).toBeNull();
  });

  it('opens the Context panel at a tab and a thing in it', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout);
    ui.openChat('s1', 'p1');
    ui.openContext('usage', 'server:tracker');
    expect(layout.panelShown).toBe('context');
    expect(layout.context.tab).toBe('usage');
    expect(layout.takePanelFocus('context')).toEqual({ tab: 'usage', item: 'server:tracker' });
    expect(layout.takePanelFocus('context')).toBeNull();
    ui.openContext();
    expect(layout.context.tab).toBe('usage');
  });

  it('marks a finished answer unless the user looks at the chat', () => {
    const layout = new LayoutStore({ storage: null });
    let focused = true;
    const ui = new UiStore(layout, () => focused);
    ui.openChat('u1', 'p1');
    ui.resultArrived('u1');
    expect(ui.unseen.has('u1')).toBe(false);
    // On screen, but the window is not looked at.
    focused = false;
    ui.resultArrived('u1');
    expect(ui.unseen.has('u1')).toBe(true);
    focused = true;
    ui.seen('u1');
    expect(ui.unseen.has('u1')).toBe(false);
    // Behind another tab.
    layout.showInbox();
    ui.resultArrived('u1');
    expect(ui.unseen.has('u1')).toBe(true);
    ui.openChat('u1', 'p1');
    expect(ui.unseen.has('u1')).toBe(false);
  });
});
