// The side bar under the keyboard and the pointer: the arrows go down the column as it is drawn, in
// every state of the lists, and the row the keyboard took stays in view; the switcher shows another
// project's chats (its digits, Alt with the arrows, its menus) and renames it in place, as a chat's
// tile renames its chat; folded, the side bar is gone.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, measureCuts, press, settle, show } from '$lib/components/ui/dom';
import { formatMoment } from '$lib/chat/format';
import { commands } from '$lib/ipc/bindings';
import { i18n } from '$lib/i18n/index.svelte';
import type { ProjectMeta } from '$lib/ipc/client';
import { app, layout, projectMeta, projects, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import SideBar from './SideBar.svelte';
import { side } from './sideState.svelte';
import TitleBar from './TitleBar.svelte';

/** It takes no props and uses no runes: its type is a legacy component's. */
const Bar = TitleBar as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;

const t = i18n.t;

/** What has the focus: its row, or the words of a button that is none. */
const at = () => {
  const el = document.activeElement as HTMLElement | null;
  return el?.dataset.sideRow ?? el?.textContent?.trim() ?? '';
};

async function walk(keys: string[]): Promise<string[]> {
  const seen: string[] = [];
  for (const key of keys) {
    await press(key);
    seen.push(at());
  }
  return seen;
}

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = true;
  side.picked = null;
});
afterEach(async () => {
  await cleanup();
  if (layout.chatId) layout.dropChat(layout.chatId);
  // A project picked in the switcher brought its tabs.
  layout.forget();
  ui.composerProjectId = null;
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  side.picked = null;
  layout.setSideBar(true);
});

describe('the arrows', () => {
  it('go down the column, from the switcher to Settings', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    show(SideBar, {});
    await settle();
    $('[data-side-row="project"]').focus();
    expect(await walk(Array.from({ length: 7 }, () => 'ArrowDown'))).toEqual([
      'new',
      'search',
      'inbox',
      'chat:a',
      'chat:b',
      'settings',
      'settings',
    ]);
    expect(await walk(['ArrowUp', 'Home', 'End'])).toEqual(['chat:b', 'project', 'settings']);
  });

  it('reach Try again when the lists could not be read, and go on from it', async () => {
    app.projectsRead = false;
    show(SideBar, {});
    await settle();
    $('[data-side-row="search"]').focus();
    expect(await walk(['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'])).toEqual([
      'Try again',
      'Try again',
      'search',
      'inbox',
    ]);
  });

  it('reach Add project when there is no project', async () => {
    app.projects = [];
    show(SideBar, {});
    await settle();
    $('[data-side-row="search"]').focus();
    expect(await walk(['ArrowUp', 'ArrowUp', 'ArrowDown'])).toEqual(['add', 'add', 'search']);
  });

  it('keep the chat they took in view, in a long list', async () => {
    app.sessions = Array.from({ length: 60 }, (_, i) => chat(`c${i}`, 'p1', {}, 60 - i));
    show(SideBar, {});
    await settle();
    $('[data-side-row="settings"]').focus();
    await press('ArrowUp');
    expect(at()).toBe('chat:c59');
    const box = $('[data-side-list]');
    // "Chats" (22 px and its gap) heads the list.
    expect(box.scrollTop).toBe(24 + 60 * 32 - 2 - box.clientHeight);
  });
});

describe('folded', () => {
  it('the side bar is gone: its one toggle heads the title bar either way, and keeps the focus', async () => {
    show(SideBar, {});
    show(Bar, {});
    await settle();
    expect(document.querySelectorAll('[data-side-toggle]')).toHaveLength(1);
    expect(document.querySelector('[data-side-bar] [data-side-toggle]')).toBeNull();
    $('header [data-side-toggle]').focus();
    $('header [data-side-toggle]').click();
    await settle();
    expect([layout.sideBar, document.querySelector('[data-side-bar]')]).toEqual([false, null]);
    expect(document.activeElement).toBe($('header [data-side-toggle]'));
    $('header [data-side-toggle]').click();
    await settle();
    expect(document.activeElement).toBe($('header [data-side-toggle]'));
    expect(document.querySelectorAll('[data-side-toggle]')).toHaveLength(1);
  });
});

describe('the switcher', () => {
  /** The projects of its list, in their order. */
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>('[data-project-switch] [data-pick-row]')].map(
      (el) => el.dataset.value,
    );
  const head = () => $('[data-side-bar] [data-side-row="project"]');

  it('shows the chats of the project picked, and always its New chat with its tabs', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p2', {}, 1), chat('c', 'p2', {}, 0)];
    show(SideBar, {});
    await settle();
    // Chat b was the one of billing on screen last; then atlas's chat a came.
    ui.openChat('b', 'p2');
    ui.openChat('a', 'p1');
    await settle();
    await click(head());
    expect(rows()).toEqual(['p1', 'p2', 'add-project', 'new-folder', 'clone']);
    // The project shown is checked, and lit.
    expect(document.querySelector('[data-project-switch] [data-switch-current]')).not.toBeNull();
    expect($('[data-project-switch] [aria-selected="true"]').dataset.value).toBe('p1');
    await click('[data-project-switch] [data-value="p2"]');
    expect(document.querySelector('[data-project-switch]')).toBeNull();
    expect(head().dataset.projectHead).toBe('p2');
    expect(document.querySelector('[data-chat-row="b"]')).not.toBeNull();
    expect(document.querySelector('[data-chat-row="a"]')).toBeNull();
    // Though chat b was open there last, the project comes on its New chat.
    expect([layout.projectId, layout.chatId, layout.active.kind]).toEqual(['p2', null, 'new']);
    expect(ui.composerProjectId).toBe('p2');
    // A chat of another project in view brings that project's list.
    ui.openChat('a', 'p1');
    await settle();
    expect(document.querySelector('[data-chat-row="a"]')).not.toBeNull();
    // A project never shown comes with its New chat.
    app.projects = [...app.projects, project('p3', 'web')];
    await settle();
    await click(head());
    await click('[data-project-switch] [data-value="p3"]');
    expect([layout.projectId, layout.chatId, layout.active.kind]).toEqual(['p3', null, 'new']);
    expect(ui.composerProjectId).toBe('p3');
    layout.forget();
  });

  it('picks a row by its digit while nothing is typed; typed, the digit is the field’s', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing'), project('p3', 'web-2')];
    show(SideBar, {});
    await settle();
    await click(head());
    const keys = () => [...document.querySelectorAll('[data-switch-key]')].map((el) => el.textContent);
    expect(keys()).toEqual(['1', '2', '3']);
    const field = $('[data-project-switch] input');
    expect(document.activeElement).toBe(field);
    (field as HTMLInputElement).value = 'web';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect([rows(), keys()]).toEqual([['p3', 'add-project', 'new-folder', 'clone'], []]);
    expect((await press('2')).defaultPrevented).toBe(false);
    (field as HTMLInputElement).value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    // A digit no row has is the field's too.
    expect((await press('7')).defaultPrevented).toBe(false);
    // Ctrl with a digit stays the tabs'.
    expect((await press('2', { ctrlKey: true })).defaultPrevented).toBe(false);
    await press('2');
    expect([document.querySelector('[data-project-switch]'), head().dataset.projectHead]).toEqual([
      null,
      'p2',
    ]);
  });

  it('lists each project once; its menu pins it, Alt and the arrows move a pinned one', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing'), project('p3', 'web')];
    const pins = vi.spyOn(commands, 'projectSetPins').mockImplementation(async (ids) => ({
      status: 'ok',
      data: Object.fromEntries(
        ids.map((id, pin): [string, ProjectMeta] => [id, { look: null, pin, chats: [] }]),
      ),
    }));
    show(SideBar, {});
    await settle();
    await click(head());
    const labels = () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[data-project-switch] [role="group"][aria-labelledby] > :first-child',
        ),
      ].map((el) => el.textContent?.trim());
    // Without a pinned one, no group says "Recent"; no row has buttons of its own.
    expect([labels(), rows()]).toEqual([[], ['p1', 'p2', 'p3', 'add-project', 'new-folder', 'clone']]);
    expect(document.querySelectorAll('[data-project-switch] [data-pick-row] button')).toHaveLength(0);
    await press('Escape');
    await projectMeta.pin(app.projects, 'p1', true);
    await click(head());
    const groups = () =>
      [
        ...document.querySelectorAll<HTMLElement>('[data-project-switch] [role="group"][aria-labelledby]'),
      ].map((group) =>
        [...group.querySelectorAll<HTMLElement>('[data-pick-row]')].map((el) => el.dataset.value),
      );
    expect([labels(), groups()]).toEqual([
      ['Pinned', 'Recent'],
      [['p1'], ['p2', 'p3']],
    ]);
    $('[data-project-switch] [data-value="p3"]').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0] as HTMLElement);
    await settle();
    // The switcher stays, the project among the pinned ones.
    expect(groups()).toEqual([['p1', 'p3'], ['p2']]);
    $('[data-project-switch] input').focus();
    // The keys on the second pinned one: Alt and Up put it first, and they stay on it.
    await press('ArrowDown');
    expect($('[data-project-switch] [aria-selected="true"]').dataset.value).toBe('p3');
    await press('ArrowUp', { altKey: true });
    await settle();
    expect(groups()).toEqual([['p3', 'p1'], ['p2']]);
    expect($('[data-project-switch] [aria-selected="true"]').dataset.value).toBe('p3');
    // The first one goes no higher.
    await press('ArrowUp', { altKey: true });
    expect(pins).toHaveBeenCalledTimes(3);
    await press('Escape');
    for (const id of ['p1', 'p3']) await projectMeta.pin(app.projects, id, false);
    pins.mockRestore();
  });

  /** The first words of the rows of the menu that is open. */
  const words = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent?.trim().split(/\s+/u)[0] ?? '',
    );
  const rightClick = (el: HTMLElement) =>
    el.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
  // The dialog has the icon only: the name is renamed in place.
  const MENU = ['Pin', 'Change', 'Rename', 'Open', 'Open', 'Remove'];
  const item = (key: Parameters<typeof t>[0]) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
      el.textContent?.includes(t(key)),
    ) as HTMLElement;

  it('opens the project’s menu on its right click, and on a row’s; Change icon… opens the dialog', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    show(SideBar, {});
    await settle();
    rightClick(head());
    await settle();
    expect(words()).toEqual(MENU);
    await press('Escape');
    await click(head());
    rightClick($('[data-project-switch] [data-value="p2"]'));
    await settle();
    expect(words()).toEqual(MENU);
    // What opens something else closes the switcher too.
    await click(item('project.look.change'));
    expect(projectMeta.editing).toEqual({ id: 'p2' });
    expect(document.querySelector('[data-project-switch]')).toBeNull();
    projectMeta.editing = null;
  });

  it('a row’s Open Git opens that project’s Git among its own tabs, not the ones on screen', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2)];
    layout.restore({ sessions: app.sessions, projects: app.projects });
    ui.openChat('a', 'p1');
    show(SideBar, {});
    await settle();
    await click(head());
    rightClick($('[data-project-switch] [data-value="p2"]'));
    await settle();
    await click(item('shell.side.openGit'));
    expect([layout.setProject, layout.chatId, layout.tabs.map((tab) => tab.id)]).toEqual([
      'p2',
      null,
      ['new', 'git:p2'],
    ]);
    // The chat's project kept its own.
    ui.openChat('a', 'p1');
    expect(layout.tabs.map((tab) => tab.id)).toEqual(['chat']);
    layout.forget();
  });

  it('renames the project in place: F2, a double click on its name, Rename of its menus', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2)];
    const renamed = vi.spyOn(projects, 'rename').mockResolvedValue(null);
    show(SideBar, {});
    await settle();
    side.show('p1');
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('[data-project-name-field]');
    // F2: the name itself takes the caret, all of it selected; the switcher is no button while it does.
    head().focus();
    await press('F2');
    await settle();
    expect([field()?.value, document.activeElement, field()?.selectionStart, field()?.selectionEnd]).toEqual([
      'atlas',
      field(),
      0,
      5,
    ]);
    expect(field()?.closest('button')).toBeNull();
    // No dialog: that is the icon's.
    expect(projectMeta.editing).toBeNull();
    // Its keys are the field's: the column does not move on them.
    await press('ArrowDown');
    expect(document.activeElement).toBe(field());
    (field() as HTMLInputElement).value = ' ';
    field()?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    // What is wrong stands under it, and the field stays.
    expect($('[data-project-renaming] [role="alert"]').textContent).toContain(
      t('settings.projects.name.empty'),
    );
    expect(field()).not.toBeNull();
    (field() as HTMLInputElement).value = 'atlas-api';
    field()?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    expect(renamed).toHaveBeenCalledWith('p1', 'atlas-api', true);
    await settle();
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(head());
    // A double click on the name: its first press opened the list, the second leaves it so, and the
    // double click closes it and renames. Esc keeps the name.
    await click(head());
    expect(document.querySelector('[data-project-switch]')).not.toBeNull();
    $('[data-project-name]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    await settle();
    expect(document.querySelector('[data-project-switch]')).not.toBeNull();
    $('[data-project-name]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect([field()?.value, document.querySelector('[data-project-switch]')]).toEqual(['atlas', null]);
    await settle();
    expect(document.activeElement).toBe(field());
    await press('Escape');
    await settle();
    expect([field(), renamed.mock.calls.length]).toEqual([null, 1]);
    // Rename of the switcher's own menu.
    rightClick(head());
    await settle();
    await click(item('project.rename'));
    await settle();
    expect([field()?.value, document.activeElement]).toEqual(['atlas', field()]);
    await press('Escape');
    await settle();
    // Rename of another project's row: the column shows it, its name takes the caret.
    await click(head());
    rightClick($('[data-project-switch] [data-value="p2"]'));
    await settle();
    await click(item('project.rename'));
    await settle();
    expect(document.querySelector('[data-project-switch]')).toBeNull();
    expect($('[data-project-renaming]').dataset.projectHead).toBe('p2');
    expect([field()?.value, document.activeElement]).toEqual(['billing', field()]);
    // Leaving it unchanged saves nothing.
    field()?.blur();
    await settle();
    expect([field(), renamed.mock.calls.length]).toEqual([null, 1]);
    renamed.mockRestore();
  });
});

describe('a tile’s menu', () => {
  /** The first words of the rows of the menu that is open. */
  const words = () =>
    [...document.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent?.trim().split(/\s+/u)[0] ?? '',
    );

  /** The menu ⋯ opens on a chat's tile, under the pointer. */
  async function items(id: string): Promise<string[]> {
    const tile = $(`[data-chat-tile="${id}"]`);
    tile.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    await click(`[data-chat-tile="${id}"] [data-chat-menu]`);
    const seen = words();
    await press('Escape');
    tile.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await settle();
    return seen;
  }

  it('comes under the pointer, and offers no Fork where the tile says why its chat stopped', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('f', 'p1', { status: { state: 'failed' } }, 1)];
    show(SideBar, {});
    await settle();
    expect(document.querySelector('[data-chat-actions]')).toBeNull();
    expect(await items('a')).toEqual(['Rename', 'Pin', 'Fork', 'Export', 'Archive']);
    // Under the pointer the tile has ⋯ alone: Pin is in its menu.
    const tile = $('[data-chat-tile="a"]');
    tile.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    expect(tile.querySelectorAll('[data-chat-actions] button')).toHaveLength(1);
    tile.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await settle();
    expect(await items('f')).toEqual(['Rename', 'Pin', 'Export', 'Archive']);
    // The menu gave the keys back to its button: they keep it in view until they leave the tile.
    expect(document.querySelector('[data-chat-tile="f"] [data-chat-actions]')).not.toBeNull();
    $('[data-side-row="new"]').focus();
    await settle();
    expect(document.querySelector('[data-chat-actions]')).toBeNull();
  });

  it('stands before the account, which stands over the status that follows the title', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('w', 'p1', { status: { state: 'working' } }, 1)];
    show(SideBar, {});
    await settle();
    /** What a tile draws, in its order. */
    const PARTS = { title: '[data-tile-title]', mark: '[data-mark]', account: '[data-account-avatar]' };
    const parts = (id: string) =>
      [...$(`[data-chat-row="${id}"]`).querySelectorAll(Object.values(PARTS).join(', '))].map(
        (el) => Object.entries(PARTS).find(([, selector]) => el.matches(selector))?.[0],
      );
    // Nothing before the title: no room kept for a status the tile has not.
    expect(parts('w')).toEqual(['title', 'mark', 'account']);
    expect(parts('a')).toEqual(['title', 'account']);
    expect($('[data-chat-row="a"] [data-tile-title]').previousElementSibling).toBeNull();
    // Under the pointer the account takes the status's place, ⋯ before it; the status is still read
    // out.
    const tile = $('[data-chat-tile="w"]');
    tile.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    expect(tile.querySelector('[data-chat-menu]')).not.toBeNull();
    expect(tile.querySelector('[data-chat-mark-place]')?.classList.contains('opacity-0')).toBe(true);
    expect(tile.querySelector('[data-mark="working"]')?.getAttribute('aria-label')).toBe('Working');
    tile.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await settle();
    expect(tile.querySelector('[data-chat-mark-place]')?.classList.contains('opacity-0')).toBe(false);
  });

  it('is the right click’s too, one for the list', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('f', 'p1', { status: { state: 'failed' } }, 1)];
    show(SideBar, {});
    await settle();
    const at = (id: string) =>
      $(`[data-chat-row="${id}"]`).dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
      );
    at('f');
    await settle();
    expect(words()).toEqual(['Rename', 'Pin', 'Export', 'Archive']);
    await press('Escape');
    at('a');
    await settle();
    expect(words()).toEqual(['Rename', 'Pin', 'Fork', 'Export', 'Archive']);
    await press('Escape');
  });

  it('renames a chat in place on its tile: F2, a double click and Rename', async () => {
    app.sessions = [chat('a', 'p1', { title: 'Alpha' }, 2), chat('b', 'p1', { title: 'Beta' }, 1)];
    const renamed = vi.spyOn(sessions, 'rename').mockResolvedValue(true);
    show(SideBar, {});
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('[data-chat-title-field]');
    $('[data-chat-row="b"]').focus();
    await press('F2');
    await settle();
    // The title itself, all of it selected; the tile is no button while it is renamed.
    expect([field()?.value, document.activeElement]).toEqual(['Beta', field()]);
    expect([field()?.selectionStart, field()?.selectionEnd]).toEqual([0, 4]);
    // Drawn as the title was: a quiet title's field is no heavier.
    expect(field()?.parentElement?.className).not.toContain('font-medium');
    expect(document.querySelector('[data-chat-renaming="b"]')?.closest('button')).toBeNull();
    // Its keys are the field's: the list does not move on them.
    await press('ArrowUp');
    expect(document.activeElement).toBe(field());
    (field() as HTMLInputElement).value = 'Beta two';
    field()?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    expect(renamed).toHaveBeenCalledWith('b', 'Beta two');
    expect(field()).toBeNull();
    expect(document.activeElement).toBe($('[data-chat-row="b"]'));
    // The tile has the keys back, and no ⋯ for it: that focus was the rename's, not the user's.
    await settle();
    expect(document.querySelector('[data-chat-actions]')).toBeNull();
    // A double click of the mouse: its first press opens the chat, the second press and the clicks
    // open nothing more, the double click renames; Esc keeps the old title.
    const opened = vi.spyOn(ui, 'openChat');
    const a = $('[data-chat-row="a"]');
    for (const detail of [1, 2]) {
      a.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }),
      );
      a.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerType: 'mouse' }));
      a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    }
    a.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    await settle();
    expect(layout.chatId).toBe('a');
    expect(opened.mock.calls.map(([id]) => id)).toEqual(['a', 'a']);
    opened.mockRestore();
    expect(field()?.value).toBe('Alpha');
    await press('Escape');
    expect([field(), renamed.mock.calls.length]).toEqual([null, 1]);
    await settle();
    expect(document.querySelector('[data-chat-actions]')).toBeNull();
    // Rename of the list's right click; the chat on screen stays as it is.
    const before = layout.chatId;
    $(`[data-chat-row="a"]`).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0] as HTMLElement);
    await settle();
    expect([field()?.value, layout.chatId]).toEqual(['Alpha', before]);
    // Leaving it with the title unchanged saves nothing.
    field()?.blur();
    await settle();
    expect([field(), renamed.mock.calls.length]).toEqual([null, 1]);
    renamed.mockRestore();
  });

  it('of an archived chat: Rename, Export, Unarchive, and no Pin', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('z', 'p1', { archived: true }, 1)];
    show(SideBar, {});
    await settle();
    expect(document.querySelector('[data-chat-row="z"]')).toBeNull();
    await click('[data-side-row="archived:p1"]');
    expect($('[data-side-row="archived:p1"]').getAttribute('aria-expanded')).toBe('true');
    expect(await items('z')).toEqual(['Rename', 'Export', 'Unarchive']);
    await click('[data-side-row="archived:p1"]');
    expect(document.querySelector('[data-chat-row="z"]')).toBeNull();
    side.archived.clear();
  });
});

describe('the Inbox', () => {
  afterEach(() => layout.forget());

  it('its row opens the Inbox page in the centre, and is lit while it shows', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [
      chat('n', 'p2', { status: { state: 'blocked', kind: 'permission' } }, 1),
      chat('a', 'p1', {}, 3),
    ];
    layout.restore({ sessions: app.sessions, projects: app.projects });
    show(SideBar, {});
    await settle();
    await click('[data-side-row="inbox"]');
    expect(layout.active.kind).toBe('inbox');
    expect($('[data-side-row="inbox"]').getAttribute('aria-current')).toBe('page');
    // The column keeps the project's chats: the Inbox lists every project's on its page.
    expect(document.querySelector('[data-side-list] [data-chat-row]')).not.toBeNull();
    expect(document.querySelector('[data-side-label="needsYou"]')).toBeNull();
    expect(document.querySelector('[data-inbox-head]')).toBeNull();
    // Its row again keeps the page.
    await click('[data-side-row="inbox"]');
    expect(layout.active.kind).toBe('inbox');
  });

  it('its row and New chat are gone to as the mouse’s button goes down; Search and Settings on the click', async () => {
    show(SideBar, {});
    await settle();
    const down = (row: string) =>
      $(`[data-side-row="${row}"]`).dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }),
      );
    down('inbox');
    await settle();
    expect(layout.active.kind).toBe('inbox');
    down('new');
    await settle();
    expect(layout.active.kind).toBe('new');
    const search = vi.spyOn(ui, 'openSearch');
    const settings = vi.spyOn(ui, 'openSettings');
    down('search');
    down('settings');
    await settle();
    expect([search.mock.calls.length, settings.mock.calls.length]).toEqual([0, 0]);
    await click('[data-side-row="search"]');
    expect(search).toHaveBeenCalledTimes(1);
    search.mockRestore();
    settings.mockRestore();
    ui.closeSearch();
  });

  it('a chat a limit stopped is red on its tile, saying until when and nothing more', async () => {
    const resetsAt = Date.now() + 2 * 60 * 60_000;
    app.sessions = [
      chat('l', 'p1', {}, 2, { limitStop: { resetsAt, window: 'five_hour' } }),
      chat('a', 'p1', {}, 3),
    ];
    show(SideBar, {});
    await settle();
    const said = t('mark.limit.until', { time: formatMoment(resetsAt, Date.now()) });
    const tile = $('[data-chat-row="l"]');
    expect(tile.dataset.chatMark).toBe('failed');
    // Its mark says it, once: no words beside the title say it again (its tooltip shows it).
    expect(tile.querySelector('[data-mark="failed"]')?.getAttribute('aria-label')).toBe(said);
    expect(tile.querySelector('[data-chat-reason]')).toBeNull();
    expect(tile.dataset.tip?.split('\n')[0]).toBe(`Chat l — ${said}`);
    // The menu of its tile offers no way around the limit.
    const box = $('[data-chat-tile="l"]');
    box.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    await click('[data-chat-tile="l"] [data-chat-menu]');
    const rows = [...document.querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent?.trim() ?? '',
    );
    expect(rows.some((row) => /fork|account|continue/iu.test(row))).toBe(false);
    await press('Escape');
  });

  it('names a tile’s account in its tooltip, its title while that is cut or with why it stopped', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [
      chat('f', 'p2', { status: { state: 'failed' } }, Date.now() - 5 * 60_000),
      chat('p', 'p2', {}, Date.now() - 6 * 60_000),
    ];
    show(SideBar, {});
    await settle();
    side.picked = 'p2';
    await settle();
    expect($('[data-chat-row="p"]').dataset.tip).toBe('Work');
    // Why it stopped follows its title, which it says whole.
    expect($('[data-chat-row="f"]').dataset.tip).toBe('Chat f — Failed\nWork');
    await cleanup();
    // The title has the room of three letters.
    measureCuts((el) => (el.matches('[data-tile-title]') ? 28 : 1000));
    show(SideBar, {});
    await settle();
    side.picked = 'p2';
    await settle();
    expect($('[data-chat-row="p"] [data-tile-title]').dataset.cut).toBe('end');
    expect($('[data-chat-row="p"]').dataset.tip).toBe('Chat p\nWork');
    expect($('[data-chat-row="f"]').dataset.tip).toBe('Chat f — Failed\nWork');
  });

  it('shows a tile’s account letter over the line’s end under the pointer, with the keys in it and while its menu is open, moving nothing', async () => {
    app.sessions = [
      chat('a', 'p1', {}, Date.now() - 5 * 60_000),
      chat('w', 'p1', { status: { state: 'working' } }, Date.now() - 6 * 60_000),
    ];
    show(SideBar, {});
    await settle();
    const letter = (id = 'a') => $(`[data-chat-tile="${id}"] [data-chat-account]`);
    const title = (id = 'a') => $(`[data-chat-tile="${id}"] [data-tile-title]`);
    const tile = $('[data-chat-tile="a"]');
    /** What the line holds and how its parts are drawn: none of it may change under the pointer. */
    const line = (id = 'a') =>
      [
        ...$(`[data-chat-row="${id}"]`).querySelectorAll('[data-tile-title] ~ *, [data-tile-title] ~ * *'),
      ].map((el) => el.getAttribute('class'));
    // No part of the line: it stands over its end, clipped away at rest (never only made clear, which
    // would draw it in a layer of its own over a working chat's spinner), read out.
    const CLIPPED = '[clip-path:inset(50%)]';
    expect(letter().classList).toContain('absolute');
    expect(letter().classList).toContain(CLIPPED);
    expect(letter().classList).not.toContain('opacity-0');
    expect(letter().querySelector('[data-account-avatar]')?.getAttribute('aria-label')).toBeTruthy();
    expect(letter('w').classList).toContain(CLIPPED);
    const [rest, restW] = [line(), line('w')];
    const shown = (id = 'a') => {
      // Its end fades under them, unless it ends before the fade (`data-over-clear`, read as the
      // pointer or the keys come): a mask takes its sharpness.
      expect(title(id).className, id).toMatch(/(^|\s)not-data-over-clear:mask-r-from-/u);
      expect(title(id).className, id).not.toMatch(/(^|\s)mask-r-from-/u);
      expect(letter(id).classList, id).not.toContain(CLIPPED);
      expect(letter(id).classList, id).not.toContain('opacity-0');
    };
    /** A part's classes but what shows or hides it. */
    const still = (c: string | null) => c?.replace(/\s*(?:opacity-0|\[clip-path:inset\(50%\)\])/gu, '');
    expect(title().hasAttribute('data-over-clear')).toBe(false);
    tile.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    shown();
    // Nothing is laid out here: the title reaches no fade.
    expect(title().hasAttribute('data-over-clear')).toBe(true);
    // The menu's button is no menu until it is asked for.
    expect(tile.querySelector('[data-chat-menu]')?.getAttribute('aria-haspopup')).toBe('menu');
    expect(all('[role="menu"]')).toHaveLength(0);
    await click('[data-chat-tile="a"] [data-chat-menu]');
    expect(all('[role="menu"]')).toHaveLength(1);
    tile.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await settle();
    // While its menu is open it stays, and so does what was read of its title.
    shown();
    expect(title().hasAttribute('data-over-clear')).toBe(true);
    await press('Escape');
    // The keys in the tile show it too.
    $('[data-side-row="new"]').focus();
    await settle();
    expect(letter().classList).toContain(CLIPPED);
    expect(title().className).not.toMatch(/mask-r-from-/u);
    $('[data-chat-row="a"]').focus();
    await settle();
    shown();
    // The line of a tile with a status keeps its parts too: the account over the status.
    const w = $('[data-chat-tile="w"]');
    w.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    shown('w');
    expect(line('w').map(still)).toEqual(restW.map(still));
    expect(line().map(still)).toEqual(rest.map(still));
  });
});

/**
 * A tab's view with its composer, as the centre draws it (a chat's in the column of `chatId`); gone
 * after `run`.
 */
async function withView(
  id: string,
  run: (box: HTMLTextAreaElement) => Promise<void>,
  chatId?: string,
): Promise<void> {
  const view = document.createElement('div');
  view.dataset.tabView = id;
  const composer = '<div data-composer><textarea aria-label="Message"></textarea></div>';
  view.innerHTML = chatId ? `<div data-chat-view="${chatId}">${composer}</div>` : composer;
  document.body.append(view);
  try {
    await run(view.querySelector('textarea') as HTMLTextAreaElement);
  } finally {
    view.remove();
  }
}

describe('what the side bar opens to write in', () => {
  it('a chat: its composer takes the keys from the row', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    await withView(
      'chat',
      async (box) => {
        show(SideBar, {});
        await settle();
        const row = $('[data-chat-row="b"]');
        row.focus();
        row.click();
        await settle();
        expect([layout.chatId, layout.active.kind]).toEqual(['b', 'chat']);
        expect(document.activeElement).toBe(box);
      },
      'b',
    );
  });

  it('a chat pressed with the mouse opens as the button goes down, its composer taking the keys; the click does nothing more', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    await withView(
      'chat',
      async (box) => {
        show(SideBar, {});
        await settle();
        const opened = vi.spyOn(ui, 'openChat');
        const row = $('[data-chat-row="b"]');
        const down = new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerType: 'mouse',
        });
        row.dispatchEvent(down);
        await settle();
        expect(down.defaultPrevented).toBe(true);
        expect([layout.chatId, layout.active.kind]).toEqual(['b', 'chat']);
        expect(document.activeElement).toBe(box);
        row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        await settle();
        expect(opened).toHaveBeenCalledTimes(1);
        opened.mockRestore();
      },
      'b',
    );
  });

  it('New chat, from its row and from its key wherever the keys were', async () => {
    await withView('new', async (box) => {
      show(SideBar, {});
      await settle();
      const row = $('[data-side-row="new"]');
      row.focus();
      row.click();
      await settle();
      expect([layout.active.kind, document.activeElement]).toEqual(['new', box]);
      expect(ui.composerProjectId).toBe('p1');
      layout.close('new');
      row.focus();
      expect(runAction('newChat')).toBe(true);
      await settle();
      expect([layout.active.kind, document.activeElement]).toEqual(['new', box]);
      layout.close('new');
    });
  });
});
