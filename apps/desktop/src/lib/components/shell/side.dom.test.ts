// The side bar under the keyboard: the arrows go along the rail and along the list that are drawn,
// in every state of the lists, Right and Left between them, and the row the keyboard took stays in
// view; folded, a tile opens its project's list over the window.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { permissionCard } from '$lib/dev/mocks/cards';
import { commands } from '$lib/ipc/bindings';
import { i18n } from '$lib/i18n/index.svelte';
import type { ProjectMeta } from '$lib/ipc/client';
import { app, layout, projectMeta, projects, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import SideBar from './SideBar.svelte';
import { side } from './sideState.svelte';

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
  it('go along the rail, from its toggle to Settings', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    show(SideBar, {});
    await settle();
    $('[data-side-toggle]').focus();
    expect(
      await walk(['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']),
    ).toEqual(['search', 'inbox', 'project:p1', 'project:p2', 'all-projects', 'add-project']);
    expect(await walk(['End', 'Home'])).toEqual(['settings', '']);
    expect(document.activeElement?.hasAttribute('data-side-toggle')).toBe(true);
  });

  it('reach Try again when the lists could not be read, and go on from it', async () => {
    app.projectsRead = false;
    show(SideBar, {});
    await settle();
    $('[data-side-row="inbox"]').focus();
    await press('ArrowRight');
    expect(at()).toBe('Try again');
    await press('ArrowLeft');
    expect(at()).toBe('');
  });

  it('reach Add project when there is no project', async () => {
    app.projects = [];
    show(SideBar, {});
    await settle();
    $('[data-side-row="inbox"]').focus();
    expect(await walk(['ArrowRight', 'ArrowDown', 'ArrowUp'])).toEqual(['add', 'add', 'add']);
  });

  it('go from the rail into the list, through its chats, and back', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    show(SideBar, {});
    await settle();
    $('[data-side-row="project:p1"]').focus();
    expect(await walk(['ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'])).toEqual([
      'chat:a',
      'chat:b',
      'chat:b',
      'chat:a',
      'new',
      'chat:b',
    ]);
    expect(await walk(['ArrowLeft'])).toEqual(['project:p1']);
  });

  it('keep the chat they took in view, in a long list', async () => {
    app.sessions = Array.from({ length: 60 }, (_, i) => chat(`c${i}`, 'p1', {}, 60 - i));
    show(SideBar, {});
    await settle();
    $('[data-side-row="new"]').focus();
    await press('End');
    expect(at()).toBe('chat:c59');
    const box = $('[data-side-list]');
    expect(box.scrollTop).toBe(60 * 32 - 2 - box.clientHeight);
  });
});

describe('the rail', () => {
  it('shows the chats of the project picked, without touching the tabs', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p2', {}, 1)];
    show(SideBar, {});
    await settle();
    const tabs = layout.tabs.map((t) => t.id);
    $('[data-side-row="project:p2"]').click();
    await settle();
    expect(document.querySelector('[data-chat-row="b"]')).not.toBeNull();
    expect(document.querySelector('[data-chat-row="a"]')).toBeNull();
    expect(layout.tabs.map((t) => t.id)).toEqual(tabs);
    // A chat of another project in view brings that project's list.
    ui.openChat('a', 'p1');
    await settle();
    expect(document.querySelector('[data-chat-row="a"]')).not.toBeNull();
  });

  it('a tile’s Open Git opens that project’s Git among its own tabs, not the ones on screen', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2)];
    layout.restore({ sessions: app.sessions, projects: app.projects });
    ui.openChat('a', 'p1');
    show(SideBar, {});
    await settle();
    $('[data-side-row="project:p2"]').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await settle();
    await click(
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
        el.textContent?.includes(t('shell.side.openGit')),
      ) as HTMLElement,
    );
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

  it('folded, the arrows go into the list over the window and back to its tile', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    layout.setSideBar(false);
    show(SideBar, {});
    await settle();
    // The project in view keeps its line on the rail.
    expect($('[data-side-row="project:p1"]').getAttribute('aria-current')).toBe('true');
    $('[data-side-row="project:p1"]').focus();
    await press('ArrowRight');
    await settle();
    expect(side.peek).toBe('p1');
    expect(at()).toBe('new');
    expect(await walk(['End', 'Home', 'ArrowDown'])).toEqual(['chat:b', 'new', 'chat:a']);
    await press('ArrowLeft');
    await settle();
    expect([side.peek, at()]).toEqual([null, 'project:p1']);
  });

  it('moves a pinned project with Alt and the arrows, the keys staying on it', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    const pins = vi.spyOn(commands, 'projectSetPins').mockImplementation(async (ids) => ({
      status: 'ok',
      data: Object.fromEntries(
        ids.map((id, pin): [string, ProjectMeta] => [id, { look: null, pin, chats: [] }]),
      ),
    }));
    await projectMeta.pin(app.projects, 'p1', true);
    await projectMeta.pin(app.projects, 'p2', true);
    show(SideBar, {});
    await settle();
    const order = () =>
      [...document.querySelectorAll<HTMLElement>('[data-rail-project]')].map((el) => el.dataset.railProject);
    expect(order()).toEqual(['p1', 'p2']);
    $('[data-side-row="project:p2"]').focus();
    await press('ArrowUp', { altKey: true });
    await settle();
    expect(order()).toEqual(['p2', 'p1']);
    expect(at()).toBe('project:p2');
    // The first one goes no higher.
    await press('ArrowUp', { altKey: true });
    expect(pins).toHaveBeenCalledTimes(3);
    await projectMeta.pin(app.projects, 'p1', false);
    await projectMeta.pin(app.projects, 'p2', false);
    pins.mockRestore();
  });

  it('folded, opens a project’s list over the window, and a chat chosen closes it', async () => {
    app.sessions = [chat('a', 'p1', {}, 2)];
    layout.setSideBar(false);
    show(SideBar, {});
    await settle();
    expect(document.querySelector('[data-side-bar]')).toBeNull();
    $('[data-side-row="project:p1"]').click();
    await settle();
    expect(side.peek).toBe('p1');
    const tile = $('[data-side-peek="p1"] [data-chat-row="a"]');
    tile.click();
    await settle();
    expect([side.peek, layout.chatId]).toEqual([null, 'a']);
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

  it('renames a chat in place on its tile: F2, a double click and Rename', async () => {
    app.sessions = [chat('a', 'p1', { title: 'Alpha' }, 2), chat('b', 'p1', { title: 'Beta' }, 1)];
    const renamed = vi.spyOn(sessions, 'rename').mockResolvedValue(true);
    show(SideBar, {});
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('[data-chat-title-field]');
    $('[data-chat-row="b"]').focus();
    await press('F2');
    await settle();
    // The title itself, the caret at its end; the tile is no button while it is renamed.
    expect([field()?.value, document.activeElement]).toEqual(['Beta', field()]);
    expect(field()?.selectionStart).toBe(4);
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
    // A double click, and Esc keeps the old title.
    $('[data-chat-row="a"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(field()?.value).toBe('Alpha');
    await press('Escape');
    expect([field(), renamed.mock.calls.length]).toEqual([null, 1]);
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

  it('renames a project in place in the head of its list: F2 on its tile, a double click, Rename', async () => {
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    app.sessions = [chat('a', 'p1', {}, 2)];
    const renamed = vi.spyOn(projects, 'rename').mockResolvedValue(null);
    show(SideBar, {});
    await settle();
    const field = () => document.querySelector<HTMLInputElement>('[data-project-name-field]');
    // F2 on another project's tile: its list shows, its name takes the caret at its end.
    $('[data-side-row="project:p2"]').focus();
    await press('F2');
    await settle();
    expect($('[data-project-head]').dataset.projectHead).toBe('p2');
    expect([field()?.value, document.activeElement, field()?.selectionStart]).toEqual([
      'billing',
      field(),
      7,
    ]);
    // No dialog: that is the icon's.
    expect(projectMeta.editing).toBeNull();
    (field() as HTMLInputElement).value = ' ';
    field()?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    // What is wrong stands under it, and the field stays.
    expect($('[data-project-head] [role="alert"]').textContent).toContain(t('settings.projects.name.empty'));
    expect(field()).not.toBeNull();
    (field() as HTMLInputElement).value = 'billing-api';
    field()?.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await press('Enter');
    expect(renamed).toHaveBeenCalledWith('p2', 'billing-api', true);
    expect(field()).toBeNull();
    expect(document.activeElement).toBe($('[data-side-row="project:p2"]'));
    // A double click on the name; Esc keeps it.
    $('[data-project-head] h2').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(field()?.value).toBe('billing');
    await press('Escape');
    expect(field()).toBeNull();
    // Rename of its menu.
    await click('[data-project-menu]');
    await click(
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
        el.textContent?.includes(t('project.rename')),
      ) as HTMLElement,
    );
    await settle();
    expect(field()?.value).toBe('billing');
    expect(document.activeElement).toBe(field());
    await press('Escape');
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
    const tile = $('[data-chat-tile="z"]');
    tile.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    await settle();
    expect(tile.querySelector('[data-chat-pin]')).toBeNull();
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

  it('the rail’s button shows it in the panel, over every project, and the project’s list again', async () => {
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
    expect($('[data-side-row="inbox"]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-project-head]')).toBeNull();
    expect($('[data-inbox-sub]').textContent).toBe('2 chats in 2 projects');
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-side-list] [data-chat-row]')];
    expect(tiles.map((el) => el.dataset.chatRow)).toEqual(['n', 'f']);
    expect(
      tiles.map((el) => el.querySelector('[data-chat-project]')?.getAttribute('data-chat-project')),
    ).toEqual(['p2', 'p1']);
    // No tile of the rail is the list's while it shows; the keys go into it from the rail.
    expect(document.querySelector('[data-rail-project] [aria-current]')).toBeNull();
    $('[data-side-row="inbox"]').focus();
    await press('ArrowRight');
    expect(document.activeElement?.getAttribute('data-side-row')).toBe('chat:n');
    // A chat opened from it keeps it on screen.
    tiles[1]?.click();
    await settle();
    expect([layout.chatId, side.inbox]).toEqual(['f', true]);
    // The whole Inbox is one click further.
    await click('[data-side-inbox-open]');
    expect(layout.active.kind).toBe('inbox');
    // Inbox again, or a project's tile: the project's list.
    await click('[data-side-row="inbox"]');
    expect(side.inbox).toBe(false);
    await click('[data-side-row="inbox"]');
    $('[data-side-row="project:p2"]').click();
    await settle();
    expect([side.inbox, $('[data-project-head]').dataset.projectHead]).toEqual([false, 'p2']);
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
