// A chat's own head, over the dev mocks: the chat's account first, its worktree branch after it, its
// menu at the end (whose Rename renames the chat in its tab); New chat's account alone in the same
// place; the menu at the edge of a panel that floats over the chat; and how the row's room is given
// up: the account's name is cut down to about five letters, then its words go, then the branch's
// name, both back once the row's free room holds them.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabRename } from '$lib/chat/titleEdit.svelte';
import { installDevMocks } from '$lib/dev/mocks';
import { accounts, app, layout, limits, ui, worktrees } from '$lib/stores';
import { $, cleanup, click, settle, show } from '@monolith/design-system/dom';
import ChatHead from './ChatHead.svelte';

const CHAT = 'mw1';
const PROJECT = 'mockp1';

const until = async (what: () => boolean) => {
  for (let i = 0; i < 100 && !what(); i++) await settle();
  expect(what()).toBe(true);
};
const has = (selector: string) => document.querySelector(selector) !== null;
const chat = () => {
  const found = app.chat(CHAT);
  if (!found) throw new Error(`no chat ${CHAT}`);
  return found;
};

/** Resizes come when the test says, to every observer. */
const watching: ResizeObserverCallback[] = [];
const resize = async () => {
  for (const told of watching) told([], {} as ResizeObserver);
  await settle();
};
/** Gives an element a width and the width its text needs. */
const sized = (el: Element, client: number, scroll = client) => {
  Object.defineProperty(el, 'clientWidth', { get: () => client, configurable: true });
  Object.defineProperty(el, 'scrollWidth', { get: () => scroll, configurable: true });
};

beforeEach(async () => {
  await installDevMocks('worktree');
  await Promise.all([app.load(), accounts.load(), limits.load(), worktrees.ensure()]);
  ui.openChat(CHAT, PROJECT);
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  watching.length = 0;
  tabRename.end(CHAT);
  layout.floating = false;
  layout.closePanel();
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
});

describe('a chat’s head', () => {
  it('is a pane’s head with the chat’s account, then its branch, and its menu at the end', async () => {
    show(ChatHead, { chat: chat() });
    await until(() => has('[data-worktree-badge]'));
    const head = $('[data-chat-head]');
    expect(head.dataset.chatHead).toBe(CHAT);
    expect(head.hasAttribute('data-pane-head')).toBe(true);
    expect(head.hasAttribute('data-header')).toBe(true);
    // No title: the tab is the chat's one.
    expect(head.querySelector('[data-chat-title]')).toBeNull();
    const order = [
      ...head.querySelectorAll<HTMLElement>(
        '[data-account-chip], [data-worktree-badge], [data-chat-menu-button]',
      ),
    ];
    const kinds = ['accountChip', 'worktreeBadge', 'chatMenuButton'];
    expect(order.map((el) => kinds.find((kind) => kind in el.dataset))).toEqual(kinds);
    expect($('[data-worktree-badge]').dataset.worktreeBadge).toBe('live');
    expect(has('[data-draft-account]')).toBe(false);
  });

  it('has the chat menu, whose Rename renames the chat in its tab and whose F2 says so', async () => {
    show(ChatHead, { chat: chat() });
    await click('[data-chat-menu-button]');
    await until(() => has('[role="menuitem"]'));
    const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('Rename'),
    );
    if (!rename) throw new Error('no Rename');
    expect(rename.textContent).toContain('F2');
    await click(rename);
    expect(tabRename.chatId).toBe(CHAT);
  });

  it('is New chat’s with its account alone, in the same place', async () => {
    show(ChatHead, {});
    await until(() => has('[data-draft-account]'));
    expect($('[data-chat-head]').dataset.chatHead).toBe('new');
    expect([
      has('[data-account-chip]'),
      has('[data-worktree-badge]'),
      has('[data-chat-menu-button]'),
    ]).toEqual([false, false, false]);
  });

  it('keeps its menu at the edge of a panel that floats over the chat', async () => {
    layout.floating = true;
    layout.contentWidth = 652;
    show(ChatHead, { chat: chat() });
    await settle();
    expect(has('[data-chat-head-under]')).toBe(false);
    layout.openPanel('files');
    await settle();
    const under = $('[data-chat-head-under]');
    // The head's gap before it: the menu 8 px from the panel's edge.
    expect([layout.panelSize, under.style.width]).toEqual([392, `${392 - 8}px`]);
    expect(under.previousElementSibling?.contains($('[data-chat-menu-button]'))).toBe(true);
  });

  it('cuts the account’s name, then gives up its words, then the branch’s name, and takes them back', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(told: ResizeObserverCallback) {
          watching.push(told);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    show(ChatHead, { chat: chat() });
    await until(() => has('[data-worktree-badge] [data-cut-text]') && has('[data-account-words]'));
    const room = $('[data-header-room]');
    sized(room, 8);
    // The account's name is cut, but keeps more than its floor (56 px): the words stay.
    sized($('[data-account-words] [data-cut-text]'), 60, 96);
    await resize();
    expect(has('[data-account-words]')).toBe(true);
    // A short name is never cut to go: it is whole at its width.
    sized($('[data-account-words] [data-cut-text]'), 30, 30);
    await resize();
    expect(has('[data-account-words]')).toBe(true);
    // Cut under its floor: its words go, the branch keeps its name.
    sized($('[data-account-words] [data-cut-text]'), 40, 96);
    await resize();
    expect([has('[data-account-words]'), has('[data-worktree-badge] [data-cut-text]')]).toEqual([
      false,
      true,
    ]);
    // Then the branch's name is cut: only its sign is left, the name read out still.
    sized($('[data-worktree-badge] [data-cut-text]'), 20, 70);
    await resize();
    expect(has('[data-worktree-badge] [data-cut-text]')).toBe(false);
    expect($('[data-worktree-badge] .sr-only').textContent?.trim()).not.toBe('');
    // Room again: both come back.
    sized(room, 400);
    await resize();
    await resize();
    expect([has('[data-account-words]'), has('[data-worktree-badge] [data-cut-text]')]).toEqual([true, true]);
  });
});
