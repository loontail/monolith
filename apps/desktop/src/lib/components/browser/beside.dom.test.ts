// A page beside the chat, by its keys (docs/design/redesign/browser.md 2.9, 2.12): each column keeps
// its own. Keys typed in the chat never reach the page, Ctrl+F there is not the page's, and nothing
// that comes from the page, or is typed in its column, is the chat's: no Esc stops a turn, no chord
// answers a card.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notConnectedBrowser, useBrowserPort, type BrowserPort } from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { cleanup, settle, show } from '$lib/components/ui/dom';
import type { TabRef } from '$lib/layout/strip';
import { chatHasKeys, CHAT_COLUMN } from '$lib/keys/column';
import { browser, keymap, layout } from '$lib/stores';
import BrowserTabView from './BrowserTabView.svelte';

/** Its props, as a type the mounting helper takes. */
const View = BrowserTabView as unknown as Component<
  { tab: TabRef; visible: boolean },
  Record<string, unknown>,
  ''
>;
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
let history: string[];

const port: BrowserPort = {
  ...notConnectedBrowser,
  available: true,
  history: async (_tab, action) => {
    history.push(action);
    return ok(null);
  },
  focus: async () => ok(null),
  find: async () => ok(null),
  zoom: async (_tab, percent) => ok(percent),
};

/** The chat's column with its message box, as the centre has it. */
function chatColumn(): HTMLTextAreaElement {
  const column = document.body.appendChild(document.createElement('section'));
  column.dataset.centerView = 'chat';
  return column.appendChild(document.createElement('textarea'));
}

function key(target: EventTarget, code: string, more: KeyboardEventInit = {}): KeyboardEvent {
  const name = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  const event = new KeyboardEvent('keydown', { key: name, code, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
}

/** What a page hands to the app: a key the UI gets as if pressed in it (stores/index.ts `key`). */
function fromPage(code: string, more: KeyboardEventInit = {}): KeyboardEvent {
  const name = code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
  const event = new KeyboardEvent('keydown', { key: name, code, bubbles: true, cancelable: true, ...more });
  browser.pageKeys.add(event);
  window.dispatchEvent(event);
  return event;
}

let page: Page;

beforeEach(async () => {
  history = [];
  useBrowserPort(port);
  layout.showChat('m1', 'p1');
  const id = browser.newTab();
  page = browser.page(id) as Page;
  page.tab = 7;
  page.last = 'http://localhost:5173/sessions';
  layout.contentWidth = 1200;
  layout.setSplit(true);
  show(View, { tab: layout.active, visible: true });
  await settle();
});

afterEach(async () => {
  await cleanup();
  layout.setSplit(false);
  layout.contentWidth = 0;
  for (const tab of layout.tabs.filter((t) => t.kind === 'browser')) layout.close(tab.id);
  browser.pages.clear();
  useBrowserPort(notConnectedBrowser);
  vi.restoreAllMocks();
});

describe('a page beside the chat', () => {
  it('stands there with the chat', () => {
    expect([layout.beside, layout.active.kind, layout.chatOnScreen]).toEqual([true, 'browser', 'm1']);
  });

  it('never takes a key typed in the chat', async () => {
    const box = chatColumn();
    box.focus();
    const newTab = vi.spyOn(browser, 'newTab');
    const find = vi.spyOn(browser, 'openFind');
    for (const [code, more] of [
      ['KeyF', { ctrlKey: true }],
      ['KeyL', { ctrlKey: true }],
      ['KeyR', { ctrlKey: true }],
      ['F5', {}],
      ['ArrowLeft', { altKey: true }],
      ['ArrowRight', { altKey: true }],
      ['KeyT', { ctrlKey: true }],
      ['Equal', { ctrlKey: true }],
      ['F3', {}],
      ['Escape', {}],
    ] as const) {
      const event = key(box, code, more);
      expect(event.defaultPrevented, code).toBe(false);
    }
    await settle();
    expect([find.mock.calls.length, page.zooming, history, newTab.mock.calls.length]).toEqual([
      0,
      null,
      [],
      0,
    ]);
    expect(document.activeElement).toBe(box);
  });

  it('takes the keys typed in its own column, and those of the page', async () => {
    chatColumn().focus();
    const find = vi.spyOn(browser, 'openFind');
    expect(fromPage('KeyF', { ctrlKey: true }).defaultPrevented).toBe(true);
    await settle();
    expect(find.mock.calls).toEqual([[page.id]]);
    // More, in the browser's own column.
    const more = document.querySelector<HTMLElement>(
      '[data-browser-view] [data-browser-menu]',
    ) as HTMLElement;
    more.focus();
    expect(document.activeElement).toBe(more);
    key(document.activeElement ?? document.body, 'F5');
    await settle();
    expect(history).toEqual(['reload']);
  });
});

describe('the chat’s keys beside a page', () => {
  it('are never those of a page, nor of the browser’s column', () => {
    const box = chatColumn();
    const bar = document.querySelector<HTMLElement>('[data-browser-bar]') as HTMLElement;
    const at = (target: EventTarget, page = false) => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
      Object.defineProperty(event, 'target', { value: target });
      return chatHasKeys(event, { fromPage: page, beside: layout.beside });
    };
    expect(at(box)).toBe(true);
    expect(at(bar)).toBe(false);
    // The page has the keyboard: nothing in the document has it.
    expect(at(document.body)).toBe(false);
    expect(at(window, true)).toBe(false);
    expect(document.querySelector(CHAT_COLUMN)).not.toBeNull();
    // Alone on screen the chat keeps what it had.
    expect(chatHasKeys(new KeyboardEvent('keydown'), { fromPage: false, beside: false })).toBe(true);
    expect(chatHasKeys(new KeyboardEvent('keydown'), { fromPage: true, beside: false })).toBe(false);
  });

  it('do not match a chord that came from a page, whatever it is bound to', () => {
    const allow = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true });
    const stop = new KeyboardEvent('keydown', { key: '.', code: 'Period', ctrlKey: true });
    const deny = new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', ctrlKey: true });
    const context = { terminal: false, modal: false, chat: true } as const;
    expect([allow, stop, deny].map((e) => keymap.match(e, context))).toEqual([
      'card.allow',
      'chat.stop',
      'card.deny',
    ]);
    for (const e of [allow, stop, deny]) browser.pageKeys.add(e);
    expect([allow, stop, deny].map((e) => keymap.match(e, context))).toEqual([null, null, null]);
    // And a page never hands them over in the first place.
    const handed = keymap.engineChords().map((c) => c.key);
    for (const code of [0x0d, 0x08, 0xbe, 0x1b]) expect(handed).not.toContain(code);
  });
});
