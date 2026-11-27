// A page beside the chat, by its keys (docs/design/redesign/browser.md 2.9, 2.12): each column keeps
// its own. Keys typed in the chat never reach the page, Ctrl+F there is not the page's, and nothing
// that comes from the page, or is typed in its column, is the chat's: no key stops a turn, no chord
// answers a card.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { notConnectedBrowser, useBrowserPort, type BrowserPort } from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { cleanup, settle, show } from '$lib/components/ui/dom';
import type { SessionListItem } from '$lib/ipc/client';
import type { TabRef } from '$lib/layout/strip';
import { browser, keymap, layout, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import BrowserTabView from './BrowserTabView.svelte';
import ChatColumnHarness from './ChatColumnHarness.svelte';

/** Its props, as a type the mounting helper takes. */
const View = BrowserTabView as unknown as Component<
  { tab: TabRef; visible: boolean },
  Record<string, unknown>,
  ''
>;
const Column = ChatColumnHarness as unknown as Component<
  { chat: SessionListItem },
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

/** A chat of the list. */
function item(id: string): SessionListItem {
  return {
    session: {
      id,
      providerId: 'claude',
      profileId: 'p1',
      projectId: 'proj',
      worktreeId: null,
      vendorSessions: [],
      title: 'Fix the build',
      status: { state: 'working' },
      parentSessionId: null,
      createdAt: 1,
      archived: false,
    },
    projectPath: 'C:\\src\\demo',
    profileLabel: 'Work',
    profileColor: '#4f9fd5',
    lastEventAt: 1,
    openInteractions: 0,
    runningSubagents: 0,
    interrupted: false,
    bypass: false,
  } as SessionListItem;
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

describe('the chat’s Stop beside a page', () => {
  /** The chat in its column beside the page, with a turn that runs; its own section and Stop. */
  async function working(): Promise<{ chat: HTMLElement; stop: MockInstance }> {
    const live = new LiveSession('m1', (run) => run());
    live.running = true;
    live.state = 'working';
    sessions.live.set('m1', live);
    show(Column, { chat: item('m1') });
    await settle();
    const stop = vi.spyOn(sessions, 'stopWork').mockResolvedValue(true);
    const chat = document.querySelector<HTMLElement>('[data-center-view="chat"] > section') as HTMLElement;
    return { chat, stop };
  }
  afterEach(async () => {
    // The chat goes first: it shows that chat until then.
    await cleanup();
    sessions.live.delete('m1');
  });
  const STOP = { ctrlKey: true, key: '.' } as const;

  it('stops nothing from the browser’s column or from the page', async () => {
    const { stop } = await working();
    const more = document.querySelector<HTMLElement>(
      '[data-browser-view] [data-browser-menu]',
    ) as HTMLElement;
    more.focus();
    expect(key(more, 'Period', STOP).defaultPrevented).toBe(false);
    expect(fromPage('Period', STOP).defaultPrevented).toBe(false);
    await settle();
    expect(stop).not.toHaveBeenCalled();
  });

  it('stops the turn from the chat’s own column, and never by Esc', async () => {
    const { chat, stop } = await working();
    // What has the focus in the chat that is not a field: the list, a button of a row.
    const control = chat.appendChild(document.createElement('div'));
    control.tabIndex = 0;
    control.focus();
    expect(key(control, 'Escape').defaultPrevented).toBe(false);
    await settle();
    expect(stop).not.toHaveBeenCalled();
    expect(key(control, 'Period', STOP).defaultPrevented).toBe(true);
    await settle();
    expect(stop.mock.calls).toEqual([['m1']]);
  });
});
