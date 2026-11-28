// The side bar under the keyboard: the arrows go along the rail and along the list that are drawn,
// in every state of the lists, Right and Left between them, and the row the keyboard took stays in
// view; folded, a tile opens its project's list over the window.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import { app, layout, ui } from '$lib/stores';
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
    expect(await items('a')).toEqual(['Pin', 'Fork', 'Export', 'Archive']);
    expect(await items('f')).toEqual(['Pin', 'Export', 'Archive']);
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
    expect(words()).toEqual(['Pin', 'Export', 'Archive']);
    await press('Escape');
    at('a');
    await settle();
    expect(words()).toEqual(['Pin', 'Fork', 'Export', 'Archive']);
    await press('Escape');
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
