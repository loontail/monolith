// The keys in the window's own parts (docs/design/redesign/shell.md 2.3): a chat picked in the side bar
// while another chat shows takes them in its new column, never in the one on its way out.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { permissionCard } from '$lib/dev/mocks/cards';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Result } from '$lib/runtime/types';
import { app, layout, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat, project } from '$lib/testing';
import Centre from './fixtures/Centre.svelte';
import { trackKeys } from './focus';
import SideBar from './SideBar.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const before = runtime();
const CHATS = ['a', 'b', 'c'];

let stopKeys = () => {};
beforeEach(() => {
  useRuntime({
    ...notConnected,
    available: true,
    interactions: { open: vi.fn(async () => ok([])), answer: vi.fn(async () => ok(null)) },
  });
  app.projects = [project('p1', 'atlas'), project('p2', 'gone', { missing: true })];
  // `a` takes a message, a card waits in `b`, the folder of `c` is gone.
  app.sessions = [chat('a', 'p1', {}, 3), chat('b', 'p1', {}, 2), chat('c', 'p2', {}, 1)];
  app.loaded = app.chatsRead = app.projectsRead = true;
  for (const id of CHATS) sessions.live.set(id, new LiveSession(id));
  const waiting = sessions.live.get('b');
  if (waiting)
    waiting.cards = [
      { request: permissionCard('b', Date.now()), status: 'open', answeredWith: null, error: null },
    ];
  ui.expanded.add('p1');
  ui.expanded.add('p2');
  stopKeys = trackKeys();
});

afterEach(async () => {
  stopKeys();
  await cleanup();
  vi.restoreAllMocks();
  for (const id of CHATS) sessions.live.delete(id);
  layout.forget();
  ui.expanded.clear();
  app.sessions = [];
  app.projects = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  useRuntime(before);
});

/** Lets a hand-over look again after the view came (it looks every 50 ms). */
const looked = async () => {
  await new Promise((done) => setTimeout(done, 120));
  await settle();
};

/**
 * The window's engine blurs a focused element as it is taken out of the page, before it goes; happy-dom
 * does not. Returns the undo.
 */
function blurOnRemoval(): () => void {
  const remove = Element.prototype.remove;
  Element.prototype.remove = function (this: Element) {
    const now = document.activeElement;
    if (now instanceof HTMLElement && this.contains(now)) now.blur();
    remove.call(this);
  };
  return () => {
    Element.prototype.remove = remove;
  };
}

const own = (id: string) => $(`[data-chat-view="${id}"]`);
const composerOf = (id: string) => own(id).querySelector<HTMLElement>('[data-composer] textarea');
const inert = (warn: { mock: { calls: unknown[][] } }) =>
  warn.mock.calls.flat().filter((part) => String(part).includes('derived_inert'));

describe('a chat picked in the side bar while another chat shows', { timeout: 20_000 }, () => {
  it('takes the keys in its own column: the card, the bar’s button, the composer', async () => {
    const warn = vi.spyOn(console, 'warn');
    const undo = blurOnRemoval();
    try {
      ui.openChat('a', 'p1');
      show(SideBar, {});
      show(Centre, {});
      await settle();
      await click('[data-chat-row="a"]');
      await looked();
      expect(document.activeElement).toBe(composerOf('a'));

      // From the composer's chat to the one whose card waits.
      await click('[data-chat-row="b"]');
      await looked();
      expect(document.activeElement).toBe(own('b').querySelector('[data-dock] [data-decision]'));

      // To the chat whose folder is gone, from the keyboard (a focused row's Enter is its click).
      await click('[data-chat-row="a"]');
      await looked();
      const row = $('[data-chat-row="c"]');
      row.focus();
      row.click();
      await looked();
      const bar = own('c').querySelector('[data-dock] [data-bar="folderMissing"] button');
      expect(bar).not.toBeNull();
      expect(document.activeElement).toBe(bar);

      await click('[data-chat-row="a"]');
      await looked();
      expect(document.activeElement).toBe(composerOf('a'));
      // The outgoing composer never had the keys, so nothing read it after its view came down.
      expect(inert(warn)).toEqual([]);
    } finally {
      undo();
    }
  });
});
