// The side bar under the keyboard (docs/design/redesign/shell.md 2.5): the arrows go along the rows
// that are drawn, in every state of the lists, and the row the keyboard took stays in view.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, cleanup, press, settle, show } from '$lib/components/ui/dom';
import { app, layout, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import { ROW_PX } from './side';
import SideBar from './SideBar.svelte';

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
  ui.expanded.clear();
  ui.expanded.add('p1');
});
afterEach(async () => {
  await cleanup();
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  ui.expanded.clear();
  ui.allShown.clear();
});

describe('the arrows', () => {
  it('go from Inbox to Settings while the lists load', async () => {
    app.loaded = false;
    show(SideBar, {});
    $('[data-side-row="inbox"]').focus();
    expect(await walk(['ArrowDown', 'ArrowUp'])).toEqual(['settings', 'inbox']);
  });

  it('reach Try again when the lists could not be read, and go on from it', async () => {
    app.projectsRead = false;
    show(SideBar, {});
    $('[data-side-row="inbox"]').focus();
    expect(await walk(['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'End', 'Home'])).toEqual([
      'Try again',
      'settings',
      'Try again',
      'inbox',
      'settings',
      'new',
    ]);
  });

  it('reach Add project when there is no project', async () => {
    app.projects = [];
    show(SideBar, {});
    $('[data-side-row="inbox"]').focus();
    expect(await walk(['ArrowDown', 'ArrowDown', 'ArrowUp'])).toEqual(['add', 'settings', 'add']);
  });

  it('go through the projects and their chats', async () => {
    app.sessions = [chat('a', 'p1', {}, 2), chat('b', 'p1', {}, 1)];
    show(SideBar, {});
    $('[data-side-row="inbox"]').focus();
    expect(await walk(['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft'])).toEqual([
      'project:p1',
      'chat:a',
      'chat:b',
      'settings',
      'settings',
    ]);
  });
});

describe('Show all', () => {
  it('taken by a key stays in view with the focus, as Show fewer', async () => {
    app.sessions = Array.from({ length: 40 }, (_, i) => chat(`c${i}`, 'p1', {}, 40 - i));
    show(SideBar, {});
    await settle();
    const box = $('[data-side-list]');
    const more = $('[data-side-row="more:p1"]');
    more.focus();
    // Enter on a button: the click of a key.
    more.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    await settle();
    expect(ui.allShown.has('p1')).toBe(true);
    expect(at()).toBe('more:p1');
    expect(document.activeElement?.textContent?.trim()).toBe('Show fewer');
    // The last of 42 rows (the project, 40 chats, Show fewer) is at the bottom of the view.
    expect(box.scrollTop).toBe(42 * ROW_PX - box.clientHeight);
  });

  it('under the pointer leaves the list where it is', async () => {
    app.sessions = Array.from({ length: 40 }, (_, i) => chat(`c${i}`, 'p1', {}, 40 - i));
    show(SideBar, {});
    await settle();
    const box = $('[data-side-list]');
    $('[data-side-row="more:p1"]').dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
    );
    await settle();
    expect([ui.allShown.has('p1'), box.scrollTop]).toEqual([true, 0]);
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
      const row = $('[data-side-row="new"]');
      row.focus();
      row.click();
      await settle();
      expect([layout.active.kind, document.activeElement]).toEqual(['new', box]);
      layout.close('new');
      row.focus();
      expect(runAction('newChat')).toBe(true);
      await settle();
      expect([layout.active.kind, document.activeElement]).toEqual(['new', box]);
      layout.close('new');
    });
  });
});
