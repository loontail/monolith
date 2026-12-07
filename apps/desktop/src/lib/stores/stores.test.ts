import { describe, expect, it, vi } from 'vitest';
import type { ProjectPlace, IpcError, ProjectItem, SessionListItem } from '$lib/ipc/client';
import { chat, project } from '$lib/testing';
import { AppStore, type AppApi } from './app.svelte';
import { LayoutStore } from './layout.svelte';
import { MAX_NOTICES, NoticeStore } from './notices.svelte';
import { ProjectActions, type ProjectApi } from './projects.svelte';
import { UiStore } from './ui.svelte';

function appApi(projects: ProjectItem[] = []): AppApi {
  return {
    appInfo: async () => ({
      status: 'ok',
      data: {
        name: 'Monolith',
        version: '0.1.0',
        debug: true,
        dataRoot: 'D:\\dh',
        home: null,
        storage: 'memory',
        warnings: [{ code: 'settingsNotSaved', detail: null }],
        build: { target: 't', profile: 'debug', tauriVersion: '2', webviewVersion: null },
        updateFeed: false,
        licenses: false,
      },
    }),
    listSessions: async () => ({ status: 'ok', data: [] }),
    projectsList: async () => ({ status: 'ok', data: projects }),
  };
}

describe('AppStore', () => {
  it('loads info, lists and projects in the core’s order (by folder)', async () => {
    const store = new AppStore(appApi([project('b', 'zeta'), project('a', 'Alpha'), project('c', 'beta')]));
    await store.load();
    expect(store.info?.version).toBe('0.1.0');
    expect(store.warnings).toHaveLength(1);
    expect(store.sessions).toEqual([]);
    expect(store.projects.map((p) => p.name)).toEqual(['zeta', 'Alpha', 'beta']);
    expect(store.project('c')?.name).toBe('beta');
    expect(store.unreachable).toBe(false);
  });

  it('marks the core unreachable when invoke throws', async () => {
    const fail = async () => {
      throw new TypeError('no IPC');
    };
    const store = new AppStore({ appInfo: fail, listSessions: fail, projectsList: fail });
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
    // An error is an answer, and no list; it says why.
    expect([store.chatsRead, store.projectsRead, store.lists]).toEqual([true, false, null]);
    expect(store.projectsFailed).toBe('The database is locked');
    await store.reloadProjects();
    expect(store.unreachable).toBe(false);
    expect(store.lists).toBeNull();
    expect(known).not.toHaveBeenCalled();

    Object.assign(api, good);
    await store.load();
    expect(store.unreachable).toBe(false);
    expect(store.projectsFailed).toBeNull();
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
    Object.assign(api, { projectsList: fail, listSessions: fail });
    for (const reload of ['reloadProjects', 'reloadSessions'] as const) {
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

  it('leaves the list as it is for facts its row has already', () => {
    const store = new AppStore(appApi());
    store.sessions = [chat('c1', 'p1', { status: { state: 'blocked', kind: 'permission' } }, 50)];
    const list = store.sessions;
    store.patchSession('c1', {
      status: { state: 'blocked', kind: 'permission' },
      openInteractions: 0,
      ts: 40,
      title: '',
      archived: false,
      limitStop: null,
    });
    expect(store.sessions).toBe(list);
    store.patchSession('c1', { openInteractions: 1 });
    expect([store.sessions === list, store.chat('c1')?.openInteractions]).toEqual([false, 1]);
    store.patchSession('c1', { status: { state: 'blocked', kind: 'question' } });
    expect(store.chat('c1')?.session.status).toEqual({ state: 'blocked', kind: 'question' });
  });

  it('lists a chat that just started until a read asked after it answers', async () => {
    const api = appApi([project('p1')]);
    const answers: ((list: SessionListItem[]) => void)[] = [];
    api.listSessions = () =>
      new Promise((done) => answers.push((data) => done({ status: 'ok', data: data as never })));
    const store = new AppStore(api);
    store.sessions = [chat('old', 'p1')];
    const ids = () => store.sessions.map((s) => s.session.id);
    // A read asked before the chat started, and the chat's row.
    const before = store.reloadSessions();
    store.provisional(chat('new', 'p1'));
    store.provisional(chat('new', 'p1', { title: 'twice' }));
    expect(ids()).toEqual(['new', 'old']);
    expect(store.chat('new')?.session.title).toBe('Chat new');
    // That read's answer does not have it: its row stays.
    answers.shift()?.([chat('old', 'p1')]);
    await before;
    expect(ids()).toEqual(['new', 'old']);
    // A read asked after it has it, its own row; an older read's answer after that changes nothing.
    const older = store.reloadSessions();
    const newer = store.reloadSessions();
    answers.pop()?.([chat('new', 'p1', { title: 'fix the build' }), chat('old', 'p1')]);
    await newer;
    answers.pop()?.([chat('old', 'p1')]);
    await older;
    expect([ids(), store.chat('new')?.session.title]).toEqual([['new', 'old'], 'fix the build']);
    // From then on the core's list says: a chat gone from it is gone.
    const gone = store.reloadSessions();
    answers.pop()?.([chat('old', 'p1')]);
    await gone;
    expect(ids()).toEqual(['old']);
  });
});

function projectFixture(initial: ProjectItem[] = []) {
  const list = {
    projects: initial,
    reloadProjects: vi.fn(async () => {}),
    reloadSessions: vi.fn(async () => {}),
  };
  const notices = new NoticeStore();
  const ok = <T>(data: T) => ({ status: 'ok' as const, data });
  const err = (error: IpcError) => ({ status: 'error' as const, error });
  const api = {
    pickFolder: vi.fn<ProjectApi['pickFolder']>(async () => ok('C:\\src\\app')),
    projectAdd: vi.fn<ProjectApi['projectAdd']>(async () => ok(project('new', 'app'))),
    projectCreate: vi.fn<ProjectApi['projectCreate']>(async (_parent, name) => ok(project('made', name))),
    projectPlace: vi.fn<ProjectApi['projectPlace']>(async () => ok<ProjectPlace>({ kind: 'free' })),
    projectRename: vi.fn<ProjectApi['projectRename']>(async (id, name) => ok(project(id, name))),
    projectRemove: vi.fn<ProjectApi['projectRemove']>(async () => ok(null)),
    projectDiscard: vi.fn<ProjectApi['projectDiscard']>(async () => ok(null)),
    projectRunning: vi.fn<ProjectApi['projectRunning']>(async () => ok(0)),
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

  it('shows one that is there without a word where it is asked to', async () => {
    const { actions, notices } = projectFixture([project('new', 'app')]);
    expect((await actions.addFromPicker(true))?.id).toBe('new');
    expect(notices.items).toEqual([]);
  });

  it('opens the card of a new project where it is asked to, never of one that is there', async () => {
    const fresh = projectFixture();
    await fresh.actions.addFromPicker();
    expect(fresh.actions.added).toBeNull();
    await fresh.actions.addFromPicker(false, true);
    expect(fresh.actions.added).toBe('new');
    const there = projectFixture([project('new', 'app')]);
    await there.actions.addFromPicker(false, true);
    expect(there.actions.added).toBeNull();
  });

  it('makes a new folder a project, and says why not in the dialog only', async () => {
    const { actions, api, list, notices, err } = projectFixture();
    expect(await actions.create('C:\\src', 'atlas')).toEqual({
      project: project('made', 'atlas'),
      known: false,
    });
    expect(api.projectCreate).toHaveBeenCalledWith('C:\\src', 'atlas', false);
    expect(list.reloadProjects).toHaveBeenCalledOnce();
    api.projectCreate.mockResolvedValueOnce(err({ kind: 'invalidValue', message: 'taken' }));
    expect(await actions.create('C:\\src', 'atlas')).toEqual({ error: 'taken' });
    expect(notices.items).toEqual([]);
    // Where it goes is picked in the system's folder picker.
    expect(await actions.pickPlace()).toBe('C:\\src\\app');
  });

  it('takes an empty folder for a clone, and knows one that was a project already', async () => {
    const { actions, api } = projectFixture([project('made', 'launcher')]);
    expect(await actions.create('C:\\src', 'launcher', true)).toEqual({
      project: project('made', 'launcher'),
      known: true,
    });
    expect(api.projectCreate).toHaveBeenLastCalledWith('C:\\src', 'launcher', true);
  });

  it('asks what stands where a folder would go, and says why that is not known', async () => {
    const { actions, api, err, notices } = projectFixture();
    expect(await actions.place('C:\\src', 'atlas')).toEqual({ kind: 'free' });
    expect(api.projectPlace).toHaveBeenLastCalledWith('C:\\src', 'atlas');
    api.projectPlace.mockResolvedValueOnce({
      status: 'ok',
      data: { kind: 'taken', file: false, free: 'atlas-2' },
    });
    expect(await actions.place('C:\\src', 'atlas')).toEqual({ kind: 'taken', file: false, free: 'atlas-2' });
    api.projectPlace.mockResolvedValueOnce(
      err({ kind: 'invalidValue', message: 'the folder does not exist' }),
    );
    expect(await actions.place('C:\\gone', 'atlas')).toEqual({ error: 'the folder does not exist' });
    expect(notices.items).toEqual([]);
  });

  it('discards a project made for a clone, and says why not', async () => {
    const { actions, api, list } = projectFixture([project('made', 'harbor')]);
    expect(await actions.discard('made')).toBeNull();
    expect(api.projectDiscard).toHaveBeenLastCalledWith('made');
    expect(list.reloadProjects).toHaveBeenCalledOnce();
    const refused = { kind: 'refused' as const, code: 'hasChats', message: 'this project has chats' };
    api.projectDiscard.mockResolvedValueOnce({ status: 'error', error: refused });
    expect(await actions.discard('made')).toBe('this project has chats');
  });

  it('removes a project, with its chats when that was said, and says why not', async () => {
    const { actions, api, list, notices } = projectFixture([project('p', 'web')]);
    const refused = { kind: 'refused' as const, code: 'chatsRunning', message: '2 chats are running' };
    api.projectRemove.mockResolvedValueOnce({ status: 'error', error: refused });
    expect(await actions.remove('p', true)).toEqual({ running: true });
    expect(list.reloadProjects).not.toHaveBeenCalled();
    const locked = { kind: 'storage' as const, code: null, message: 'disk full' };
    api.projectRemove.mockResolvedValueOnce({ status: 'error', error: locked });
    expect(await actions.remove('p', true)).toEqual({ running: false, reason: 'disk full' });
    expect(list.reloadProjects).not.toHaveBeenCalled();
    expect(await actions.remove('p', true)).toBeNull();
    expect(api.projectRemove).toHaveBeenLastCalledWith('p', true);
    expect([list.reloadProjects.mock.calls.length, list.reloadSessions.mock.calls.length]).toEqual([1, 1]);
    expect(await actions.remove('p', false)).toBeNull();
    expect(list.reloadSessions).toHaveBeenCalledOnce();
    api.projectRemove.mockRejectedValueOnce(new Error('no IPC'));
    expect(await actions.remove('p', false)).toEqual({ running: false, reason: 'no IPC' });
    // Its dialog says it.
    expect(notices.items).toEqual([]);
  });

  it('says how many chats of a project run, as its removal has it', async () => {
    const { actions, api } = projectFixture([project('p', 'web')]);
    api.projectRunning.mockResolvedValueOnce({ status: 'ok', data: 2 });
    expect(await actions.running('p')).toBe(2);
    expect(api.projectRunning).toHaveBeenLastCalledWith('p');
    api.projectRunning.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'notFound', code: null, message: 'no project p' },
    });
    expect(await actions.running('p')).toBeNull();
  });

  it('renames and reveals', async () => {
    const { actions, api, notices, err } = projectFixture([project('p', 'web')]);
    expect(await actions.rename('p', 'Web')).toBeNull();
    expect(api.projectRename).toHaveBeenCalledWith('p', 'Web');
    api.projectRename.mockResolvedValue(err({ kind: 'storage', message: 'disk full' }));
    expect(await actions.rename('p', 'Web', true)).toBe('disk full');
    expect(notices.items).toEqual([]);
    expect(await actions.rename('p', 'Web')).toBe('disk full');
    expect(notices.items[0]?.text).toContain('project.error.rename');
    expect(await actions.reveal('p')).toBe(true);
    api.projectReveal.mockResolvedValueOnce(err({ kind: 'platform', message: 'gone' }));
    expect(await actions.reveal('p')).toBe(false);
    expect(notices.items[1]?.text).toContain('project.error.reveal');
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
    ui.openSettings('aiAccounts', { account: 'work1234' });
    expect(ui.settings.focus).toEqual({ account: 'work1234' });
    // Another section, or closing it, asks for nothing any more.
    ui.showSection('general');
    expect(ui.settings).toEqual({ open: true, section: 'general', focus: null });
    ui.openSettings('general', { row: 'checklist' });
    ui.focusTaken();
    expect(ui.settings.focus).toBeNull();
    ui.openSettings('general', { row: 'checklist' });
    ui.closeSettings();
    expect(ui.settings.focus).toBeNull();

    ui.openSearch('resize', 'chats');
    expect(ui.search).toEqual({ open: true, query: 'resize', scope: 'chats' });
    ui.openPlus('file', 'p1', 'main');
    expect(ui.search.open).toBe(false);
    expect(ui.plus).toEqual({ open: true, step: 'file', projectId: 'p1', query: 'main' });
    ui.toggleSearch();
    expect(ui.plus.open).toBe(false);
    expect(ui.search).toEqual({ open: true, query: '', scope: 'all' });
    ui.toggleSearch();
    expect(ui.search.open).toBe(false);
  });

  it('looks in the commands while a > stands in front', () => {
    const ui = new UiStore();
    ui.openSearch('>');
    expect(ui.searchScope).toBe('commands');
    ui.search.query = 'git';
    expect(ui.searchScope).toBe('all');
    ui.openSearch('', 'files');
    expect(ui.searchScope).toBe('files');
    ui.search.query = '> git';
    expect(ui.searchScope).toBe('commands');
    // Another scope is picked: the > goes, what is typed stays.
    ui.setSearchScope('settings');
    expect([ui.searchScope, ui.search.query]).toEqual(['settings', 'git']);
  });

  it('remembers the section of Settings for the next start', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    try {
      const ui = new UiStore();
      expect(ui.settings.section).toBe('general');
      ui.openSettings('keyboard');
      expect(new UiStore().settings.section).toBe('keyboard');
      ui.showSection('about');
      expect(new UiStore().settings).toEqual({ open: false, section: 'about', focus: null });
      // A section there is none of is the first.
      kept.set('monolith.settings.section', 'commandLine');
      expect(new UiStore().settings.section).toBe('general');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens a chat, and New chat in the project asked for', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout);
    ui.openChat('s1', 'p1');
    layout.openPanel('files');
    expect(ui.chatId).toBe('s1');
    expect(layout.active.kind).toBe('chat');
    ui.newChat('p2');
    // New chat of another project heads that project's tabs, the column as it was beside the chat.
    expect(layout.active.kind).toBe('new');
    expect(layout.tabs.map((t) => t.kind)).toEqual(['new']);
    expect(ui.chatId).toBeNull();
    expect(layout.column).toEqual({ id: 'files', open: true });
    expect(ui.composerProjectId).toBe('p2');
    ui.newChat();
    expect(ui.composerProjectId).toBe('p2');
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
    expect(layout.panelShown).toBeNull();
  });

  it('opens the Context panel at a page and a thing in it; an open of the panel shows its home', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout);
    ui.openChat('s1', 'p1');
    ui.openContext('loaded', 'skill:release-notes');
    expect(layout.panelShown).toBe('context');
    expect(layout.context.page).toBe('loaded');
    expect(layout.takePanelFocus('context')).toEqual({ page: 'loaded', item: 'skill:release-notes' });
    expect(layout.takePanelFocus('context')).toBeNull();
    // Open already: it stays where it is.
    ui.openContext();
    expect(layout.context.page).toBe('loaded');
    // Closed and opened again, by its button or the keys: its home.
    layout.togglePanel('context');
    layout.togglePanel('context');
    expect([layout.panelShown, layout.context.page]).toEqual(['context', 'home']);
    layout.setContext({ page: 'log' });
    layout.toggleLastPanel();
    layout.toggleLastPanel();
    expect(layout.context.page).toBe('home');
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
  });

  it('keeps a new result marked while its chat is open, until the user leaves it', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout, () => true);
    ui.resultArrived('u1');
    ui.resultArrived('u2');
    ui.openChat('u1', 'p1');
    ui.look(layout.chatOnScreen, true);
    expect(ui.unseen.has('u1')).toBe(true);
    // The window goes to the back and comes again: the chat is still the one looked at.
    ui.look(layout.chatOnScreen, false);
    ui.look(layout.chatOnScreen, true);
    expect(ui.unseen.has('u1')).toBe(true);
    // Another chat: the first one was seen, the second keeps its dot while it is open.
    ui.openChat('u2', 'p1');
    ui.look(layout.chatOnScreen, true);
    expect([ui.unseen.has('u1'), ui.unseen.has('u2')]).toEqual([false, true]);
    // Another tab.
    layout.showInbox();
    ui.look(layout.chatOnScreen, true);
    expect(ui.unseen.has('u2')).toBe(false);
  });

  it('keeps the result of a chat that was on screen but never looked at', () => {
    const layout = new LayoutStore({ storage: null });
    const ui = new UiStore(layout, () => false);
    ui.openChat('u1', 'p1');
    ui.look(layout.chatOnScreen, false);
    ui.resultArrived('u1');
    layout.showInbox();
    ui.look(layout.chatOnScreen, false);
    expect(ui.unseen.has('u1')).toBe(true);
  });
});
