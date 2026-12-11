// The right panel's frame and its buttons: where the
// buttons stand, what they and the keys do, and where the focus goes.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import { NEW_TAB, type TabRef } from '$lib/layout/strip';
import { app, layout, sessions, ui } from '$lib/stores';
import { DEFAULT_COLUMN } from '$lib/stores/layout.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import Frame from './fixtures/Frame.svelte';
import { panelContext, panelOff } from './panel';
import { PANELS } from './registry';
import SideBar from './SideBar.svelte';
import TitleBar from './TitleBar.svelte';

// Where it stands and what it does, not how it moves: what moves ends at once (lib/motion).
vi.mock('svelte/motion', async (original) => ({
  ...(await original<typeof import('svelte/motion')>()),
  prefersReducedMotion: { current: true },
}));

/** It takes no props and uses no runes: its type is a legacy component's. */
const Bar = TitleBar as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;

const inFrame = () => all('#frame [data-panel-button]').map((el) => el.dataset.panelButton);
const elsewhere = () => all('#tab [data-panel-button], [data-panel] [data-panel-button]');
const button = (id: string) => $(`[data-panel-button="${id}"]`);
const pressed = () => all('[data-panel-button][aria-pressed="true"]').map((el) => el.dataset.panelButton);
const panel = () => document.querySelector<HTMLElement>('[data-panel]')?.dataset.panel ?? null;
const ALL = ['agents', 'changes', 'files', 'context'];

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat('c1', 'p1')];
  ui.openChat('c1', 'p1');
});
afterEach(async () => {
  layout.closePanel();
  await cleanup();
  layout.panelOff = panelOff;
  layout.column = DEFAULT_COLUMN;
  layout.setPanelWidth(null);
  layout.forceClose(layout.tabs.map((t: TabRef) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  layout.setSplit(false);
  layout.contentWidth = 0;
  layout.floating = false;
  app.projects = [];
  app.sessions = [];
});

describe('the buttons', () => {
  it('stand in the frame row, in the one place whether a panel is open or not', async () => {
    show(Frame, {});
    expect([inFrame(), panel()]).toEqual([ALL, null]);
    expect(button('files').getAttribute('aria-label')).toBe('Files');
    const at = button('files');
    await click(button('files'));
    expect([inFrame(), panel(), pressed()]).toEqual([ALL, 'files', ['files']]);
    // The same button, not one drawn again elsewhere: the focus stays on it.
    expect([button('files'), document.activeElement]).toEqual([at, at]);
    await click(button('changes'));
    expect([panel(), pressed()]).toEqual(['changes', ['changes']]);
    await click(button('changes'));
    expect([inFrame(), panel()]).toEqual([ALL, null]);
    expect(document.activeElement).toBe(button('changes'));
    // Neither the tab's head nor the panel's has them.
    await click(button('agents'));
    expect(elsewhere()).toEqual([]);
  });

  it('are not there beside the Inbox, nor beside a page', async () => {
    layout.showInbox();
    show(Frame, {});
    await settle();
    expect([layout.active.kind, inFrame(), all('#frame [role="group"]')]).toEqual(['inbox', [], []]);
    await cleanup();
    layout.contentWidth = 1200;
    layout.setSplit(true);
    layout.open({ id: 'browser:x', kind: 'browser', title: '', projectId: null });
    show(Frame, {});
    expect([layout.beside, inFrame()]).toEqual([true, []]);
  });

  it('leave the panel’s head its name, its page and its own action, at its end', async () => {
    layout.openPanel('agents');
    show(Frame, {});
    await settle();
    const head = $('[data-panel] [data-pane-head]');
    expect(head.dataset.measure).toBe('panel-header');
    expect(head.querySelector('[data-panel-title]')?.textContent?.trim()).toBe('Agents');
    expect(head.querySelector('[data-panel-actions]')?.classList).toContain('ml-auto');
    // The panel is a pane, the row's last island: a sheet of its own, after the frame's gap between it
    // and the view's islands. What scrolls in it closes under its head.
    expect($('[data-panel]').hasAttribute('data-pane')).toBe(true);
    expect($('[data-panel]').hasAttribute('data-island')).toBe(true);
    expect($('[data-panel]').classList).toContain('surface-sheet');
    expect($('[data-panel]').previousElementSibling?.hasAttribute('data-island-gap')).toBe(true);
  });

  it('leave the panel’s name whole: what follows it, and what stands at its end, give way', async () => {
    layout.openPanel('changes');
    show(Frame, {});
    await settle();
    const head = $('[data-panel] [data-pane-head]');
    // The head is the container its narrow look asks.
    expect(head.className).toContain('@container/head');
    expect(head.querySelector('[data-panel-title]')?.textContent?.trim()).toBe('Changes');
    expect(head.querySelector('[data-panel-title]')?.classList).toContain('shrink-0');
    // Its page grows to its end part, which stands before its actions.
    expect(head.querySelector('[data-crumbs]')?.classList).toContain('grow');
    expect(PANELS.find((p) => p.id === 'changes')?.end).toBeDefined();
  });

  it('carry the marks of their panels, in their names too', async () => {
    const session = new LiveSession('c1');
    session.parts.activity.liveTasks = [
      { taskId: 'a', runId: null, kind: 'agent', description: '', subagentType: null, parentTaskId: null },
    ];
    const context = { projectId: 'p1', chat: app.sessions[0] ?? null, session };
    const mark = (id: string, c = context) => PANELS.find((p) => p.id === id)?.mark?.(c) ?? null;
    expect(mark('agents')).toBe('working');
    expect(mark('context')).toBeNull();
    session.init = { mcpServers: [{ name: 'db', status: 'failed', source: null }] } as never;
    expect(mark('context')).toBe('failed');
    session.init = {
      mcpServers: [
        { name: 'db', status: 'failed', source: null },
        { name: 'tracker', status: 'needs-auth', source: null },
      ],
    } as never;
    expect(mark('context')).toBe('needsYou');
    // A watcher or a schedule alone is nothing that works; without a chat nothing is.
    session.parts.activity.liveTasks = [
      { taskId: 'w', runId: null, kind: 'monitor', description: '', subagentType: null, parentTaskId: null },
    ];
    expect(mark('agents')).toBeNull();
    expect(mark('agents', { projectId: 'p1', chat: null, session: null } as never)).toBeNull();
    for (const id of ['changes', 'files']) expect(mark(id), id).toBeNull();
  });

  it('are about the chat New chat would start, in the worktree its draft picked', () => {
    expect(panelContext().checkout).toBe(app.sessions[0]);
    layout.dropChat('c1');
    expect(panelContext().checkout?.session).toEqual({ id: NEW_TAB, projectId: 'p1', worktreeId: null });
    sessions.home.pickWorktree('p1', 'w1');
    expect(panelContext().checkout?.session.worktreeId).toBe('w1');
    sessions.home.pickWorktree('p1', null);
  });
});

describe('the panel', () => {
  it('draws Files as an island as every panel, beside a chat and beside a file, floating too', async () => {
    const isIsland = () => {
      const el = $('[data-panel="files"]');
      return [
        el.hasAttribute('data-island'),
        el.classList.contains('surface-sheet'),
        el.hasAttribute('data-on-frame'),
      ];
    };
    layout.openPanel('files');
    show(Frame, {});
    await settle();
    expect(isIsland()).toEqual([true, true, false]);
    await cleanup();
    layout.open({
      id: 'file:x',
      kind: 'file',
      title: 'x',
      target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\src\\p1', path: 'x' },
    });
    show(Frame, {});
    await settle();
    expect(isIsland()).toEqual([true, true, false]);
    await cleanup();
    show(Frame, { floating: true });
    await settle();
    expect($('[data-panel="files"]').hasAttribute('data-island')).toBe(true);
    expect($('[data-panel="files"]').hasAttribute('data-panel-floating')).toBe(true);
  });

  it("has the project's panels only while New chat is the head, beside its file tabs too", async () => {
    layout.dropChat('c1');
    app.sessions = [];
    layout.open({
      id: 'file:x',
      kind: 'file',
      title: 'x',
      target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\src\\p1', path: 'x' },
    });
    layout.openPanel('files');
    show(Frame, {});
    await settle();
    expect([panel(), inFrame()]).toEqual(['files', ['changes', 'files']]);
    // A chat's panel waits for a chat: what shows stays.
    layout.openPanel('agents');
    await settle();
    expect(panel()).toBe('files');
    await click(button('changes'));
    expect(panel()).toBe('changes');
    // Ctrl+Alt+B from inside it: the focus goes to the button of what showed, never to Agents'.
    button('changes').focus();
    runAction('rightSide');
    await settle();
    expect([panel(), inFrame(), document.activeElement]).toEqual([
      null,
      ['changes', 'files'],
      button('changes'),
    ]);
    runAction('rightSide');
    await settle();
    expect([panel(), document.activeElement]).toEqual(['changes', button('changes')]);
    // Esc in it goes back to its button.
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    await press('Escape');
    expect(document.activeElement).toBe(button('changes'));
  });

  it('keeps Esc to itself: the focus goes back to its button', async () => {
    layout.openPanel('agents');
    show(Frame, {});
    await settle();
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    const event = await press('Escape');
    expect([event.defaultPrevented, panel()]).toEqual([true, 'agents']);
    expect(document.activeElement).toBe(button('agents'));
  });

  it('that floats closes with Esc, a click outside, and its button', async () => {
    layout.floating = true;
    layout.openPanel('agents');
    show(Frame, { floating: true });
    await settle();
    expect($('[data-panel]').dataset.panelFloating).toBe('true');
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    await press('Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(button('agents'));
    // Esc on its button in the frame row, too.
    await click(button('agents'));
    expect(panel()).toBe('agents');
    button('agents').focus();
    expect([(await press('Escape')).defaultPrevented, panel()]).toEqual([true, null]);
    await click(button('agents'));
    expect(panel()).toBe('agents');
    await click('#outside');
    expect(panel()).toBeNull();
    await click(button('agents'));
    await click(button('agents'));
    expect(panel()).toBeNull();
  });

  it('that floats stays while its own menus and dialogs are used', async () => {
    layout.openPanel('agents');
    show(Frame, { floating: true });
    await settle();
    for (const attributes of [{ 'data-overlay': 'menu' }, { role: 'dialog' }, { 'data-notices': '' }]) {
      const over = document.createElement('div');
      for (const [name, value] of Object.entries(attributes)) over.setAttribute(name, value);
      document.body.append(over);
      over.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await settle();
      expect(panel(), JSON.stringify(attributes)).toBe('agents');
    }
  });

  it('that floats goes along with a tab the pointer switches to, as with Ctrl+Tab', async () => {
    const other = {
      id: 'file:x',
      kind: 'file',
      title: 'x',
      target: { scope: { kind: 'project', id: 'p1' }, base: 'C:\\src\\p1', path: 'x' },
    } as const;
    layout.open(other);
    layout.activate('chat');
    layout.floating = true;
    layout.openPanel('files');
    show(Frame, { floating: true });
    await settle();
    const strip = document.createElement('div');
    strip.setAttribute('data-tab-strip', '');
    const tab = document.createElement('div');
    tab.setAttribute('role', 'tab');
    strip.append(tab);
    document.body.append(strip);
    tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    layout.activate(other.id);
    await settle();
    expect([layout.active.id, panel(), layout.column.open]).toEqual([other.id, 'files', true]);
    strip.remove();
  });

  it('is never wider than leaves the centre its least width', async () => {
    const width = () => $('[data-panel]').style.width;
    layout.setPanelWidth(640);
    layout.contentWidth = 1168;
    layout.openPanel('files');
    show(Frame, {});
    await settle();
    expect(width()).toBe('640px');
    // The centre's 360 and the frame's 8 between the islands.
    layout.contentWidth = 828;
    await settle();
    expect(width()).toBe('460px');
    layout.contentWidth = 600;
    await settle();
    expect(width()).toBe('340px');
  });

  it('is sized by its edge, with the keyboard too', async () => {
    layout.openPanel('files');
    show(Frame, {});
    await settle();
    // Across the frame between the islands.
    const edge = $('[data-island-gap] [role="separator"]');
    expect(edge.getAttribute('aria-label')).toBe('Width of the panel');
    edge.focus();
    await press('ArrowLeft');
    expect(layout.panelWidth).toBe(408);
    // A double click gives it the content's width again: wider with a wider window.
    edge.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect([layout.panelWidth, $('[data-panel]').style.width]).toEqual([null, '392px']);
    layout.contentWidth = 2224;
    await settle();
    expect($('[data-panel]').style.width).toBe('445px');
    // Let go where the content would put it, it follows the window again.
    await press('ArrowRight');
    expect(layout.panelWidth).toBe(429);
    await press('ArrowLeft');
    expect(layout.panelWidth).toBeNull();
  });
});

describe('beside Git', () => {
  const groups = () => all('#frame [role="group"]');
  const inGroup = (el: HTMLElement | undefined) =>
    [...(el?.querySelectorAll<HTMLElement>('[data-panel-button]') ?? [])].map((b) => b.dataset.panelButton);

  beforeEach(() => {
    // A repository with commits: nothing is off.
    layout.panelOff = () => false;
    layout.openGit('p1');
  });

  it('has only the standard buttons, as beside the chat: Commit details opens from the tab', async () => {
    show(Frame, {});
    await settle();
    const [standard] = groups();
    expect(groups().map((g) => inGroup(g))).toEqual([ALL]);
    expect(document.querySelector('[data-panel-button="commit"]')).toBeNull();
    // The standard group is the last: it ends where it ends beside the chat.
    expect(standard?.nextElementSibling).toBeNull();
    expect(standard?.getAttribute('aria-label')).toBe('Panels');
    layout.activate('chat');
    await settle();
    expect(groups().map((g) => inGroup(g))).toEqual([ALL]);
  });

  it('lights the pane that shows; a press shows another, the lit one closes the column', async () => {
    layout.openPanel('changes');
    show(Frame, {});
    await settle();
    expect([pressed(), panel()]).toEqual([['changes'], 'changes']);
    expect($('[data-panel]').dataset.panelPlace).toBe('git');
    // The tab's own pane, laid over the column by the graph: no button lit.
    layout.showColumn('commit');
    await settle();
    expect([pressed(), panel()]).toEqual([[], 'commit']);
    await click(button('files'));
    expect([pressed(), panel()]).toEqual([['files'], 'files']);
    await click(button('files'));
    // Closed: nothing is lit, and no button moves.
    expect([pressed(), panel(), groups().map((g) => inGroup(g))]).toEqual([[], null, [ALL]]);
    layout.showColumn('commit');
    await settle();
    expect(panel()).toBe('commit');
    // Its own head: the column draws none over it.
    expect(
      document.querySelector('[data-panel] [data-panel-title], [data-panel] [data-measure="panel-header"]'),
    ).toBeNull();
    // The column is one: beside the chat it is as the user left it, closed; so is it back in Git.
    layout.activate('chat');
    await settle();
    expect([pressed(), panel()]).toEqual([[], null]);
    layout.openGit('p1');
    await settle();
    expect([pressed(), panel()]).toEqual([[], null]);
  });

  it('sends Esc in the column back to the graph’s rows', async () => {
    layout.openPanel('changes');
    show(Frame, {});
    await settle();
    const rows = document.createElement('div');
    rows.tabIndex = 0;
    rows.setAttribute('data-column-return', '');
    $('#outside').append(rows);
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    const event = await press('Escape');
    expect([event.defaultPrevented, panel(), document.activeElement]).toEqual([true, 'changes', rows]);
    // One in a tab that is not on screen is not where it goes.
    const hidden = document.createElement('div');
    hidden.setAttribute('inert', '');
    hidden.append(rows);
    $('#outside').append(hidden);
    inside.focus();
    await press('Escape');
    expect(document.activeElement).toBe(button('changes'));
  });

  it('that floats stays while the graph drives it, and closes with Esc and a click elsewhere', async () => {
    layout.contentWidth = 600;
    expect([layout.floats, layout.panelShown]).toEqual([true, null]);
    show(Frame, { floating: true });
    await settle();
    layout.showColumn('commit');
    await settle();
    expect(panel()).toBe('commit');
    const rows = document.createElement('div');
    rows.tabIndex = 0;
    rows.setAttribute('data-panel-drives', '');
    rows.setAttribute('data-column-return', '');
    $('#outside').append(rows);
    rows.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await settle();
    expect(panel()).toBe('commit');
    await click('#outside');
    expect([panel(), layout.column.open]).toEqual([null, false]);
    layout.showColumn('commit');
    await settle();
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    await press('Escape');
    expect([panel(), document.activeElement]).toEqual([null, rows]);
    // Esc on its lit button closes it too.
    await click(button('changes'));
    button('changes').focus();
    expect([(await press('Escape')).defaultPrevented, panel()]).toEqual([true, null]);
  });

  it('closes on Ctrl+Alt+B with what the graph laid over it, the focus back in the tab; opens on the user’s panel', async () => {
    show(Frame, {});
    await settle();
    const rows = document.createElement('div');
    rows.tabIndex = 0;
    rows.setAttribute('data-column-return', '');
    $('#outside').append(rows);
    layout.showColumn('commit');
    await settle();
    $('[data-panel]').append(document.createElement('input'));
    $('[data-panel] input').focus();
    runAction('rightSide');
    await settle();
    expect([panel(), document.activeElement]).toEqual([null, rows]);
    runAction('rightSide');
    await settle();
    expect([panel(), document.activeElement]).toEqual(['files', rows]);
  });
});

describe('the keys that hide a side', () => {
  it('leave the focus of the panel on its button', async () => {
    layout.openPanel('files');
    show(Frame, {});
    await settle();
    const inside = document.createElement('input');
    $('[data-panel]').append(inside);
    inside.focus();
    runAction('rightSide');
    await settle();
    expect([panel(), document.activeElement]).toEqual([null, button('files')]);
    // Reopened, the focus stays where it is.
    runAction('rightSide');
    await settle();
    expect([panel(), document.activeElement]).toEqual(['files', button('files')]);
  });

  it('leave the focus of the side bar on its toggle, at the head of the title bar', async () => {
    app.loaded = app.chatsRead = app.projectsRead = true;
    layout.setSideBar(true);
    show(SideBar, {});
    show(Bar, {});
    await settle();
    $('[data-side-bar] [data-side-row="search"]').focus();
    runAction('leftSide');
    await settle();
    expect([layout.sideBar, document.activeElement]).toEqual([false, $('header [data-side-toggle]')]);
    // Shown again, the toggle keeps it.
    runAction('leftSide');
    await settle();
    expect([layout.sideBar, document.activeElement]).toEqual([true, $('header [data-side-toggle]')]);
    app.loaded = app.chatsRead = app.projectsRead = false;
  });
});
