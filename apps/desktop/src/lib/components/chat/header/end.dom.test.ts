// The head tab's end of the frame row, over the dev mocks: a chat's worktree branch, account and
// menu (whose Rename renames the chat in its tab), New chat's account, nothing for other tabs; and
// how the row's room is given up: the account's words first, then the branch's name, both back once
// the row's free room holds them.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabRename } from '$lib/chat/titleEdit.svelte';
import { installDevMocks } from '$lib/dev/mocks';
import { accounts, app, layout, limits, ui, worktrees } from '$lib/stores';
import { $, cleanup, click, settle, show } from '../../ui/dom';
import ChatEnd from './ChatEnd.svelte';
import RowFixture from './fixtures/Row.svelte';

/** It takes no props and uses no runes: its type is a legacy component's. */
const Row = RowFixture as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;
const CHAT = 'mw1';
const PROJECT = 'mockp1';

const until = async (what: () => boolean) => {
  for (let i = 0; i < 100 && !what(); i++) await settle();
  expect(what()).toBe(true);
};
const has = (selector: string) => document.querySelector(selector) !== null;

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
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
});

describe('the end of the frame row', () => {
  it('has the chat’s worktree branch, its account and its menu, whose Rename renames it in its tab', async () => {
    show(ChatEnd, {});
    await until(() => has('[data-worktree-badge]'));
    expect($('[data-chat-end]').dataset.chatEnd).toBe(CHAT);
    expect($('[data-worktree-badge]').dataset.worktreeBadge).toBe('live');
    expect(has('[data-account-chip]')).toBe(true);
    expect(has('[data-draft-account]')).toBe(false);
    await click('[data-chat-menu-button]');
    await until(() => has('[role="menuitem"]'));
    const rename = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('Rename'),
    );
    if (!rename) throw new Error('no Rename');
    await click(rename);
    expect(tabRename.chatId).toBe(CHAT);
  });

  it('has New chat’s account while New chat is the tab on screen, and nothing beside another tab', async () => {
    layout.dropChat(CHAT);
    await settle();
    expect(layout.active.kind).toBe('new');
    show(ChatEnd, {});
    await until(() => has('[data-draft-account]'));
    expect([has('[data-account-chip]'), has('[data-worktree-badge]')]).toEqual([false, false]);
    expect($('[data-chat-end]').dataset.chatEnd).toBe('new');
    layout.openGit(PROJECT);
    await settle();
    expect(has('[data-chat-end]')).toBe(false);
  });

  it('gives up the account’s words first, then the branch’s name, and takes them back with room', async () => {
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
    show(Row, {});
    await until(() => has('[data-worktree-badge] [data-cut-text]') && has('[data-account-words]'));
    const room = $('[data-header-room]');
    sized(room, 56);
    // The account's name is cut: its words go, the branch keeps its name.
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
