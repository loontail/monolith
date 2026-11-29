// The window's registries: what tabs, panels,
// commands and dialogs there are, what they are called and what they do.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { BINDABLE_ACTIONS, FIXED_ACTIONS } from '$lib/keys/actions';
import { hasPanels, type TabKind, type TabRef } from '$lib/layout/strip';
import { MAX_TITLE } from '$lib/layout/title';
import { app, browser, layout, projects, ui } from '$lib/stores';
import { commandRows, wordsOf } from '$lib/search/all';
import { PANEL_IDS } from '$lib/stores/layout.svelte';
import { chat, project } from '$lib/testing';
import { findFile, openGit, runAction } from './actions';
import { COMMANDS, shownCommands } from './commands';
import { APP_DIALOGS } from './dialogs';
import { PANELS, TABS, tabLabel, tabTip, tabTitle } from './registry';

const tab = (kind: TabKind, extra: Partial<TabRef> = {}): TabRef => ({
  id: `${kind}:x`,
  kind,
  title: '',
  projectId: null,
  ...extra,
});
const ACTION_IDS = [...BINDABLE_ACTIONS, ...FIXED_ACTIONS].map((a) => a.id);
const closeAll = () => {
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  layout.closePanel();
};

beforeEach(() => {
  app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
  app.sessions = [chat('c1', 'p1', { title: 'Map the runtime' }), chat('c2', 'p2', { title: ' ' })];
});
afterEach(() => {
  closeAll();
  ui.closePlus();
  ui.closeSearch();
  ui.closeSettings();
  app.projects = [];
  app.sessions = [];
});

describe('tabs', () => {
  it('have a view and an icon each, and the panels the strip says', () => {
    for (const [kind, entry] of Object.entries(TABS)) {
      expect(entry.view, kind).toBeTypeOf('function');
      expect(entry.icon(tab(kind as TabKind)), kind).toBeTypeOf('function');
      expect(entry.panels, kind).toBe(hasPanels(kind as TabKind));
    }
    expect(Object.entries(TABS).filter(([, e]) => e.keep === 'always')).toHaveLength(1);
    expect(TABS.chat.keep).toBe('always');
    expect(TABS.git.keep).toBe('recent');
  });

  it('are named as the window shows them', () => {
    expect(tabTitle(tab('chat', { chatId: 'c1' }))).toBe('Map the runtime');
    // The head is only a mark: its tooltip is its name.
    expect(tabTip(tab('chat', { chatId: 'c1' }))).toBe('Map the runtime');
    // A chat without a title, and one that is gone.
    expect(tabTitle(tab('chat', { chatId: 'c2' }))).toBe('New chat');
    expect(tabTitle(tab('chat', { chatId: 'gone' }))).toBe('');
    expect(tabTitle(tab('new'))).toBe('New chat');
    expect(tabTip(tab('new'))).toBe('New chat');
    expect(tabTitle(tab('inbox'))).toBe('Inbox');
    expect(tabTip(tab('inbox'))).toBeNull();
    // Git's icon says what it is: its title is the project's, its name to the keys says Git.
    expect(tabTitle(tab('git', { projectId: 'p2' }))).toBe('billing');
    expect(tabLabel(tab('git', { projectId: 'p2' }))).toBe('Git: billing');
    expect(tabTitle(tab('git', { projectId: 'gone' }))).toBe('Git');
    expect(tabTip(tab('git', { projectId: 'p2' }))).toBe('C:\\src\\p2');
    expect(tabTitle(tab('browser'))).toBe('New tab');
    expect(tabTitle(tab('file', { untitled: 1 }))).toBe('Untitled');
    const target = { scope: { kind: 'project', id: 'p1' } as const, base: 'C:\\src\\p1', path: 'a/b.rs' };
    expect(tabTip(tab('file', { title: 'b.rs', target }))).toBe('C:\\src\\p1\\a\\b.rs');
    const unix = { scope: { kind: 'project', id: 'p1' } as const, base: '/home/u/p1', path: 'a/b.rs' };
    expect(tabTip(tab('file', { title: 'b.rs', target: unix }))).toBe('/home/u/p1/a/b.rs');
  });

  it('show names that files and pages gave themselves as plain text', () => {
    expect(tabTitle(tab('file', { title: `a${String.fromCodePoint(0x202e)}b\n` }))).toBe('a b');
    expect(tabTitle(tab('browser', { title: '<img src=x onerror=alert(1)>' }))).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('have tooltips as plain as their titles', () => {
    const hostile = `a${String.fromCodePoint(0x202e)}gnp.exe${String.fromCodePoint(7)}`;
    const long = 'x'.repeat(500);
    app.projects = [project('p1', hostile, { path: `C:\\${hostile}` }), project('p2', 'billing')];
    app.sessions = [chat('c1', 'p1', { title: hostile }), chat('c2', 'p2', { title: long })];
    const target = { scope: { kind: 'project', id: 'p1' } as const, base: 'C:\\src', path: hostile };
    const shown = [
      tab('chat', { chatId: 'c1' }),
      tab('doc', { chatId: 'c1', title: 'Plan' }),
      tab('file', { title: hostile, target }),
      tab('browser', { title: hostile, target }),
      tab('git', { projectId: 'p1' }),
    ].map((t) => `${tabTitle(t)} ${tabTip(t)}`);
    for (const text of shown) expect(text).not.toMatch(/[\p{Cc}\u202e]/u);
    expect(tabTip(tab('chat', { chatId: 'c1' }))).toBe('a gnp.exe');
    expect([...(tabTip(tab('chat', { chatId: 'c2' })) ?? '')]).toHaveLength(MAX_TITLE);
  });

  it('tell a page that keeps nothing and a local one from the others', () => {
    const target = { scope: { kind: 'project', id: 'p1' } as const, base: 'C:\\src\\p1', path: 'a.html' };
    const ids = [
      browser.newTab(null, { kind: 'private' }),
      browser.newTab(null, { kind: 'profile', id: 'work' }),
    ];
    const icons = ids.map((id) => TABS.browser.icon({ ...tab('browser'), id }));
    icons.push(TABS.browser.icon(tab('browser', { target })));
    expect(new Set(icons).size).toBe(3);
    expect(TABS.browser.icon(tab('browser'))).toBe(icons[1]);
    expect(TABS.file.icon(tab('file'))).toBe(icons[2]);
  });

  it('name the file whose type’s icon they draw: a file’s, and a local page’s, not a web page’s', () => {
    const target = {
      scope: { kind: 'project', id: 'p1' } as const,
      base: 'C:\\src\\p1',
      path: 'site/a.html',
    };
    const file = (t: TabRef) => TABS[t.kind].file?.(t) ?? null;
    expect(file(tab('file', { title: 'b.rs', target: { ...target, path: 'b.rs' } }))).toBe('b.rs');
    expect(file(tab('file', { untitled: 2 }))).toBe('Untitled 2');
    // The page's own title is not its file's name.
    expect(file(tab('browser', { title: 'Welcome', target }))).toBe('a.html');
    expect(file(tab('browser', { title: 'Welcome' }))).toBeNull();
    for (const kind of ['chat', 'new', 'inbox', 'doc', 'git'] as const)
      expect(file(tab(kind)), kind).toBeNull();
  });

  it('carry the mark of their chat', () => {
    app.sessions = [chat('c1', 'p1', {}, 0, { openInteractions: 1 }), chat('c2', 'p2')];
    expect(TABS.chat.mark?.(tab('chat', { chatId: 'c1' }))).toBe('needsYou');
    expect(TABS.chat.mark?.(tab('chat', { chatId: 'c2' }))).toBeNull();
    expect(TABS.chat.mark?.(tab('chat', { chatId: 'gone' }))).toBeNull();
    expect(TABS.browser.mark?.(tab('browser'))).toBeNull();
  });
});

describe('the right panel', () => {
  it('has the four views in the order of their buttons', () => {
    expect(PANELS.map((p) => p.id)).toEqual([...PANEL_IDS]);
    expect(PANELS.map((p) => en[p.label])).toEqual(['Agents', 'Changes', 'Files', 'Context']);
    for (const p of PANELS) {
      expect(p.icon, p.id).toBeTypeOf('function');
      expect(p.view, p.id).toBeTypeOf('function');
    }
  });
});

describe('the dialogs', () => {
  it('are mounted once each', () => {
    expect(new Set(APP_DIALOGS.map((d) => d.id)).size).toBe(APP_DIALOGS.length);
    expect(new Set(APP_DIALOGS.map((d) => d.component)).size).toBe(APP_DIALOGS.length);
  });
});

describe('the commands', () => {
  it('are named once each, show real actions, and none moves to another account', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length);
    const labels = COMMANDS.map((c) => en[c.label]);
    expect(new Set(labels).size).toBe(labels.length);
    for (const c of COMMANDS) if (c.action) expect(ACTION_IDS, c.id).toContain(c.action);
    expect(labels.filter((label) => /account/iu.test(label))).toEqual(['Link an AI account']);
    const words = COMMANDS.map((c) => `${en[c.label]} ${c.words ?? ''}`).join(' ');
    expect(words).not.toMatch(/switch|rotate|continue in|limit/iu);
  });

  it('are listed while they apply', () => {
    const ids = () => shownCommands().map((c) => c.id);
    layout.openGit('p1');
    expect(ids()).toEqual(expect.arrayContaining(['git', 'find-file', 'find-in-files', 'close-tab']));
    layout.close(layout.active.id);
    expect(ids()).not.toContain('close-tab');
    expect(ids()).toContain('reopen-tab');
    // Beside New chat, which has no chat yet, the project's panels only.
    const panels = () => ids().filter((id) => id.startsWith('panel-'));
    layout.showNew();
    expect(panels()).toEqual(['panel-changes', 'panel-files']);
    ui.openChat('c1', 'p1');
    expect(panels()).toEqual(['panel-agents', 'panel-changes', 'panel-files', 'panel-context']);
    app.projects = [];
    for (const id of ['git', 'find-file']) expect(ids(), id).not.toContain(id);
    expect(ids()).toContain('add-project');
    // Nor those without a project.
    layout.showNew();
    expect(panels()).toEqual([]);
  });

  it('switch the side bar, a panel and a tab', () => {
    const run = (id: string) => COMMANDS.find((c) => c.id === id)?.run();
    const shown = layout.sideBar;
    run('side-bar');
    expect(layout.sideBar).toBe(!shown);
    run('side-bar');
    ui.openChat('c1', 'p1');
    run('panel-context');
    expect(layout.panelShown).toBe('context');
    // The Files panel's row shows its keys, and does what they do.
    const files = COMMANDS.find((c) => c.id === 'panel-files');
    expect(files?.action).toBe('filesPanel');
    run('panel-files');
    expect([layout.panelShown, layout.panelFocus('files')]).toEqual(['files', { list: 'tree' }]);
    run('inbox');
    expect(layout.active.kind).toBe('inbox');
    run('new-chat');
    expect(layout.active.kind).toBe('new');
    run('settings');
    expect(ui.settings.open).toBe(true);
  });

  it('open Settings at Permissions, found by its name and by what it lists', () => {
    const command = COMMANDS.find((c) => c.id === 'settings-permissions');
    if (!command) throw new Error('no command');
    expect(en[command.label]).toBe('Settings: Permissions');
    // Search finds it by its name and by what it lists.
    const found = (text: string) => commandRows([command], wordsOf(text), (c) => en[c.label]).length > 0;
    expect([found('permis'), found('deny'), found('theme')]).toEqual([true, true, false]);
    ui.settings.open = false;
    ui.showSection('about');
    command.run();
    expect([ui.settings.open, ui.settings.section]).toEqual([true, 'permissions']);
  });
});

describe('what keys do', () => {
  it('open Git of the project in view, and go back from it', () => {
    ui.openChat('c1', 'p1');
    expect(runAction('git')).toBe(true);
    expect(layout.active.id).toBe('git:p1');
    runAction('git');
    expect(layout.active.kind).toBe('chat');
  });

  it('ask for the project when several could be meant; one alone needs no question', () => {
    // New chat shows without any project, as at the first start: the + menu says so.
    app.sessions = [];
    app.projects = [];
    openGit();
    expect(ui.plus).toMatchObject({ open: true, step: 'git' });
    ui.closePlus();
    layout.showInbox();
    app.projects = [project('p8'), project('p9')];
    const opened: string[] = [];
    openGit((id) => opened.push(id));
    expect(opened).toEqual([]);
    expect(ui.plus).toMatchObject({ open: true, step: 'git' });
    ui.closePlus();
    app.projects = [project('p9')];
    openGit((id) => opened.push(id));
    expect(opened).toEqual(['p9']);
  });

  it('find a file of the project in view in the + menu', () => {
    ui.openChat('c2', 'p2');
    findFile('main');
    expect(ui.plus).toEqual({ open: true, step: 'file', projectId: 'p2', query: 'main' });
    ui.closePlus();
    // Without a project the + menu asks for one, or says there is none yet.
    layout.forceClose(layout.tabs.map((t) => t.id));
    layout.dropChat('c2');
    app.projects = [];
    findFile();
    expect(ui.plus).toMatchObject({ open: true, step: 'file', query: '' });
  });

  it('move between the tabs', () => {
    ui.openChat('c1', 'p1');
    layout.openGit('p1');
    layout.openGit('p2');
    runAction('chatTab');
    expect(layout.active.kind).toBe('chat');
    runAction('tab3');
    expect(layout.active.id).toBe('git:p2');
    runAction('tab9');
    expect(layout.active.id).toBe('git:p2');
    runAction('nextTab');
    expect(layout.active.kind).toBe('chat');
    runAction('closeTab');
    expect(layout.tabs).toHaveLength(3);
    runAction('prevRecent');
    runAction('closeTab');
    expect(layout.tabs).toHaveLength(2);
    runAction('reopenTab');
    expect(layout.tabs).toHaveLength(3);
  });

  it('leave the chat’s own keys and the file tab’s to their areas', () => {
    const theirs = /^(?:chat\.|card\.|save|mode[A-Z]|jump)/u;
    for (const id of ACTION_IDS.filter((a) => theirs.test(a))) expect(runAction(id), id).toBe(false);
    for (const id of ACTION_IDS.filter((a) => !theirs.test(a))) {
      closeAll();
      expect(runAction(id), id).toBe(true);
    }
    expect(projects.busy).toBe(false);
  });
});
