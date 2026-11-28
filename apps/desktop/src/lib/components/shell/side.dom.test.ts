// The side bar under the keyboard and the pointer: the arrows go down the column as it is drawn, in
// every state of the lists, and the row the keyboard took stays in view; the switcher shows another
// project's chats (its digits, Alt with the arrows, its menus); folded, the arrows go along the rail
// and Right opens the project's list over the window.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { permissionCard } from '$lib/dev/mocks/cards';
import { commands } from '$lib/ipc/bindings';
import type { ProjectMeta } from '$lib/ipc/client';
import { app, layout, projectMeta, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import SideBar from './SideBar.svelte';
import { side } from './sideState.svelte';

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
  side.peek = null;
});
afterEach(async () => {
  await cleanup();
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  side.picked = null;
  side.peek = null;
  layout.setSideBar(true);
});

describe('the arrows', () => {
  it('go down the column, from its toggle to Settings', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    show(SideBar, {});
    await settle();
    $('[data-side-toggle]').focus();
    expect(await walk(Array.from({ length: 8 }, () => 'ArrowDown'))).toEqual([
      'project',
      'new',
      'search',
      'inbox',
      'chat:a',
      'chat:b',
      'settings',
      'settings',
    ]);
    expect(await walk(['ArrowUp', 'Home', 'End'])).toEqual(['chat:b', 'toggle', 'settings']);
  });

  it('reach Try again when the lists could not be read, and go on from it', async () => {
    app.projectsRead = false;
    show(SideBar, {});
    await settle();
    $('[data-side-row="search"]').focus();
    expect(await walk(['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'])).toEqual([
      'Try again',
      'toggle',
      'Try again',
      'search',
    ]);
  });

  it('reach Add project when there is no project', async () => {
    app.projects = [];
    show(SideBar, {});
    await settle();
    $('[data-side-row="search"]').focus();
    expect(await walk(['ArrowUp', 'ArrowUp', 'ArrowDown'])).toEqual(['add', 'toggle', 'add']);
  });

  it('keep the chat they took in view, in a long list', async () => {
    app.sessions = Array.from({ length: 60 }, (_, i) => chat(`c${i}`, 'p1', {}, 60 - i));
    show(SideBar, {});
    await settle();
    $('[data-side-row="settings"]').focus();
    await press('ArrowUp');
    expect(at()).toBe('chat:c59');
    const box = $('[data-side-list]');
    expect(box.scrollTop).toBe(60 * 32 - 2 - box.clientHeight);
  });

  it('folded, go along the rail, into the list over the window and back to the square', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    layout.setSideBar(false);
    show(SideBar, {});
    await settle();
    $('[data-side-toggle]').focus();
    expect(await walk(['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown'])).toEqual([
      'project',
      'new',
      'search',
      'inbox',
      'settings',
    ]);
    // The project in view keeps its line on the rail.
    expect($('[data-side-rail] [data-side-row="project"]').getAttribute('aria-current')).toBe('true');
    $('[data-side-rail] [data-side-row="project"]').focus();
    await press('ArrowRight');
    await settle();
    expect(side.peek).toBe('p1');
    expect(at()).toBe('new');
    // The switcher heads the list over the window.
    expect(await walk(['End', 'Home', 'ArrowDown', 'ArrowDown'])).toEqual([
      'chat:b',
      'project',
      'new',
      'chat:a',
    ]);
    await press('ArrowLeft');
    await settle();
    expect(side.peek).toBeNull();
    expect(document.activeElement).toBe($('[data-side-rail] [data-side-row="project"]'));
  });
});

describe('the switcher', () => {
  /** The projects of its list, in their order. */
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>('[data-project-switch] [data-pick-row]')].map(
      (el) => el.dataset.value,
    );
  const head = () => $('[data-side-bar] [data-side-row="project"]');

  it('shows the chats of the project picked, without touching the tabs', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p2', {}, 1)];
    show(SideBar, {});
    await settle();
    const tabs = layout.tabs.map((t) => t.id);
    await click(head());
    expect(rows()).toEqual(['p1', 'p2', 'add-project']);
    // The project shown is checked, and lit.
    expect(document.querySelector('[data-project-switch] [data-switch-current]')).not.toBeNull();
    expect($('[data-project-switch] [aria-selected="true"]').dataset.value).toBe('p1');
    await click('[data-project-switch] [data-value="p2"]');
    expect(document.querySelector('[data-project-switch]')).toBeNull();
    expect(head().dataset.projectHead).toBe('p2');
    expect(document.querySelector('[data-chat-row="b"]')).not.toBeNull();
    expect(document.querySelector('[data-chat-row="a"]')).toBeNull();
    expect(layout.tabs.map((t) => t.id)).toEqual(tabs);
    // A chat of another project in view brings that project's list.
    ui.openChat('a', 'p1');
    await settle();
    expect(document.querySelector('[data-chat-row="a"]')).not.toBeNull();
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
    expect([rows(), keys()]).toEqual([['p3', 'add-project'], []]);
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
      [...document.querySelectorAll<HTMLElement>('[data-project-switch] [role="group"] > :first-child')].map(
        (el) => el.textContent?.trim(),
      );
    // Without a pinned one, no group says "Recent"; no row has buttons of its own.
    expect([labels(), rows()]).toEqual([[], ['p1', 'p2', 'p3', 'add-project']]);
    expect(document.querySelectorAll('[data-project-switch] [data-pick-row] button')).toHaveLength(0);
    await press('Escape');
    await projectMeta.pin(app.projects, 'p1', true);
    await click(head());
    const groups = () =>
      [...document.querySelectorAll<HTMLElement>('[data-project-switch] [role="group"]')].map((group) =>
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
  // "Name and icon…" is one row: the dialog has both.
  const MENU = ['Pin', 'Name', 'Open', 'Open', 'Remove'];

  it('opens the project’s menu on its right click, and on a row’s; F2 renames', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    show(SideBar, {});
    await settle();
    rightClick(head());
    await settle();
    expect(words()).toEqual(MENU);
    await press('Escape');
    head().focus();
    await press('F2');
    expect(projectMeta.editing).toEqual({ id: 'p1', name: true });
    projectMeta.editing = null;
    await click(head());
    rightClick($('[data-project-switch] [data-value="p2"]'));
    await settle();
    expect(words()).toEqual(MENU);
    // What opens something else closes the switcher too.
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][1] as HTMLElement);
    expect(projectMeta.editing).toEqual({ id: 'p2', name: true });
    expect(document.querySelector('[data-project-switch]')).toBeNull();
    projectMeta.editing = null;
  });

  it('folded, heads the list over the window: picked there, the other project’s list floats', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p2', {}, 1)];
    layout.setSideBar(false);
    show(SideBar, {});
    await settle();
    expect(document.querySelector('[data-side-bar]')).toBeNull();
    $('[data-side-rail] [data-side-row="project"]').click();
    await settle();
    expect(side.peek).toBe('p1');
    await click('[data-side-peek] [data-side-row="project"]');
    await click('[data-project-switch] [data-value="p2"]');
    expect([side.peek, side.picked]).toEqual(['p2', 'p2']);
    expect($('[data-side-rail] [data-rail-project]').dataset.railProject).toBe('p2');
    const tile = $('[data-side-peek="p2"] [data-chat-row="b"]');
    tile.click();
    await settle();
    expect([side.peek, layout.chatId]).toEqual([null, 'b']);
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

  it('renames in the chat’s header: Rename and F2 bring the chat with the edit asked for', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    show(SideBar, {});
    await settle();
    $('[data-chat-row="b"]').focus();
    await press('F2');
    expect([layout.chatId, ui.renameAsked]).toEqual(['b', 'b']);
    ui.renameAsked = null;
    $(`[data-chat-row="a"]`).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')][0] as HTMLElement);
    expect([layout.chatId, ui.renameAsked]).toEqual(['a', 'a']);
    ui.renameAsked = null;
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
  const waitingIn = (id: string) => {
    const live = new LiveSession(id);
    live.cards = [
      { request: permissionCard(id, Date.now()), status: 'open', answeredWith: null, error: null },
    ];
    sessions.live.set(id, live);
  };
  afterEach(() => {
    for (const id of ['n', 'f', 'r']) sessions.live.delete(id);
    side.inbox = false;
    side.float(null);
  });

  it('its row lists it in the column, over every project, and the project’s chats again', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [
      chat('n', 'p2', { status: { state: 'blocked', kind: 'permission' } }, 1),
      chat('f', 'p1', { status: { state: 'failed' } }, 2),
      chat('a', 'p1', {}, 3),
    ];
    waitingIn('n');
    show(SideBar, {});
    await settle();
    await click('[data-side-row="inbox"]');
    expect(side.inbox).toBe(true);
    expect($('[data-side-row="inbox"]').getAttribute('aria-current')).toBe('page');
    expect($('[data-inbox-sub]').textContent).toBe('2 chats in 2 projects');
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-side-list] [data-chat-row]')];
    expect(tiles.map((el) => el.dataset.chatRow)).toEqual(['n', 'f']);
    expect(
      tiles.map((el) => el.querySelector('[data-chat-project]')?.getAttribute('data-chat-project')),
    ).toEqual(['p2', 'p1']);
    // The keys go down into it.
    $('[data-side-row="inbox"]').focus();
    await press('ArrowDown');
    expect(document.activeElement?.getAttribute('data-side-row')).toBe('chat:n');
    // A chat opened from it keeps it on screen.
    tiles[1]?.click();
    await settle();
    expect([layout.chatId, side.inbox]).toEqual(['f', true]);
    // The whole Inbox is one click further.
    await click('[data-side-inbox-open]');
    expect(layout.active.kind).toBe('inbox');
    // Inbox again, or the switcher: the project's chats, without the switcher's list.
    await click('[data-side-row="inbox"]');
    expect(side.inbox).toBe(false);
    await click('[data-side-row="inbox"]');
    await click('[data-side-bar] [data-side-row="project"]');
    expect([side.inbox, document.querySelector('[data-project-switch]')]).toEqual([false, null]);
    expect(document.querySelector('[data-inbox-head]')).toBeNull();
  });

  it('folded, floats over the window, and a chat chosen closes it', async () => {
    app.sessions = [chat('f', 'p1', { status: { state: 'failed' } }, 2)];
    layout.setSideBar(false);
    show(SideBar, {});
    await settle();
    await click('[data-side-row="inbox"]');
    expect(side.peekInbox).toBe(true);
    $('[data-side-peek="inbox"] [data-chat-row="f"]').click();
    await settle();
    expect([side.peekInbox, layout.chatId]).toEqual([false, 'f']);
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
