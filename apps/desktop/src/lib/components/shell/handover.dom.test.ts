// The keys in the window's own parts: a chat picked in the side
// bar while another chat shows takes them in its new column, never in the one on its way out; a chat
// switched while its composer or its tab's title field has them reads nothing of that view as it goes, and
// a title edit saved then is that chat's; the terminal hidden hands them into the tab on screen
// when the composer cannot take them; and a tab chosen by a key hands them on from the view that stays
// through the frame of the press, while a place of the side bar takes them with its press.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabRename } from '$lib/chat/titleEdit.svelte';
import { $, cleanup, click, settle, show } from '@monolith/design-system/dom';
import { permissionCard } from '$lib/dev/mocks/cards';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Result } from '$lib/runtime/types';
import { app, layout, sessions, ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { shellPanel } from '$lib/terminal';
import { shellPort, useShellPort, type ShellPort } from '$lib/terminal/shells';
import { chat, project } from '$lib/testing';
import { runAction } from './actions';
import shellSource from './AppShell.svelte?raw';
import Centre from './fixtures/Centre.svelte';
import { trackKeys } from './focus';
import SideBar from './SideBar.svelte';
import TabStrip from './TabStrip.svelte';
import TerminalPlace from './TerminalPlace.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const before = runtime();
const beforeShells = shellPort();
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
  stopKeys = trackKeys();
});

afterEach(async () => {
  stopKeys();
  await cleanup();
  vi.restoreAllMocks();
  for (const tab of [...shellPanel.tabs]) shellPanel.close(tab.id);
  shellPanel.detected = null;
  layout.setTerminal(false);
  useShellPort(beforeShells);
  for (const id of CHATS) sessions.live.delete(id);
  layout.forget();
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

/** Shows a project's chats in the side bar: its row in the switcher. */
async function pickProject(id: string): Promise<void> {
  await click('[data-side-bar] [data-side-row="project"]');
  await click(`[data-project-switch] [data-value="${id}"]`);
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

      // To the chat whose folder is gone, from the keyboard (a focused row's Enter is its click): its
      // project's list first.
      await click('[data-chat-row="a"]');
      await looked();
      await pickProject('p2');
      const row = $('[data-chat-row="c"]');
      row.focus();
      row.click();
      await looked();
      const bar = own('c').querySelector('[data-dock] [data-bar="folderMissing"] button');
      expect(bar).not.toBeNull();
      expect(document.activeElement).toBe(bar);

      await pickProject('p1');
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

describe('a chat switched by a key while its composer has the keys', { timeout: 20_000 }, () => {
  it('reads nothing of that composer as its view comes down', async () => {
    const warn = vi.spyOn(console, 'warn');
    const undo = blurOnRemoval();
    try {
      ui.openChat('a', 'p1');
      show(Centre, {});
      await settle();
      composerOf('a')?.focus();
      expect(document.activeElement).toBe(composerOf('a'));
      // Ctrl+J or a notification opens another chat in the same tab, the keys still in this one.
      ui.openChat('b', 'p1');
      await looked();
      expect(own('b').querySelector('[data-dock] [data-decision]')).not.toBeNull();
      expect(inert(warn)).toEqual([]);
    } finally {
      undo();
    }
  });

  it('Rename makes the title in its tab the field itself, all of it selected; a double click does not', async () => {
    const renamed = vi.spyOn(sessions, 'rename').mockResolvedValue(true);
    ui.openChat('a', 'p1');
    show(Centre, {});
    show(TabStrip, {});
    await settle();
    // The chat has no header: its title is its tab's.
    expect(own('a').querySelector('[data-chat-title]')).toBeNull();
    const title = $('[data-tab-head] [data-chat-title]');
    const text = title.textContent?.trim() ?? '';
    title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(title.querySelector('input')).toBeNull();
    tabRename.ask('a');
    await settle();
    // In the title's own place, with its look: no box around it.
    const field = title.querySelector<HTMLInputElement>('input[aria-label="Chat title"]');
    if (!field) throw new Error('no title field');
    expect(field.matches('[data-inline-input]')).toBe(true);
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual([text, 0, text.length]);
    // A double click in the field selects in it; it starts nothing again.
    field.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await settle();
    expect(title.querySelector('input')).toBe(field);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    expect([title.querySelector('input'), title.textContent?.trim(), renamed.mock.calls]).toEqual([
      null,
      text,
      [],
    ]);
  });

  it('renames the chat whose title was being edited, not the one that came', async () => {
    const warn = vi.spyOn(console, 'warn');
    const renamed = vi.spyOn(sessions, 'rename').mockResolvedValue(true);
    const undo = blurOnRemoval();
    try {
      ui.openChat('a', 'p1');
      show(Centre, {});
      show(TabStrip, {});
      await settle();
      // F2 in the chat's column: its tab's title becomes the field.
      own('a').dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
      await settle();
      const field = $('[data-tab-head]').querySelector<HTMLInputElement>('input[aria-label="Chat title"]');
      if (!field) throw new Error('no title field');
      expect(document.activeElement).toBe(field);
      field.value = 'Tray menu, ported';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await settle();
      // The edit's field is blurred as the tab takes the next chat: a blur saves, this chat's title.
      ui.openChat('b', 'p1');
      await looked();
      expect(renamed.mock.calls).toEqual([['a', 'Tray menu, ported']]);
      expect(inert(warn)).toEqual([]);
    } finally {
      undo();
    }
  });
});

/** A port whose shells never finish starting: the panel shows its head and a tab. */
function shells(): ShellPort {
  const starting = () => new Promise<never>(() => {});
  return {
    available: true,
    detect: vi.fn(async () =>
      ok({
        shells: [{ kind: 'windowsPowerShell' as const, program: 'powershell.exe' }],
        default: 'windowsPowerShell' as const,
      }),
    ),
    list: async () => ok([]),
    open: vi.fn(starting),
    attach: vi.fn(starting),
    start: vi.fn(starting),
  };
}

/**
 * A control of the terminal panel once it is there: the panel is a lazy import, whose first load in a
 * busy run takes longer than a settle.
 */
async function panelControl(): Promise<HTMLElement> {
  await settle();
  return vi.waitFor(() => $('[data-terminal-place] [role="tab"], [data-terminal-place] button'), {
    timeout: 5000,
  });
}

describe('the terminal hidden', { timeout: 20_000 }, () => {
  it('hands the keys into the tab on screen when its composer cannot take them', async () => {
    useShellPort(shells());
    ui.openChat('a', 'p1');
    layout.openGit('p1');
    const strip = document.createElement('div');
    strip.dataset.tabStrip = '';
    strip.innerHTML = `<div role="tab" tabindex="-1" data-tab-id="${layout.active.id}">Git</div>`;
    document.body.append(strip);
    show(Centre, {});
    show(TerminalPlace, { centre: 800 });
    layout.setTerminal(true);
    const inPanel = await panelControl();
    inPanel.focus();
    expect($('[data-terminal-place]').contains(document.activeElement)).toBe(true);
    layout.setTerminal(false);
    await looked();
    expect(document.activeElement).toBe(strip.firstElementChild);
  });

  it('gives them to the card of the chat on screen, which stands in the composer’s place', async () => {
    useShellPort(shells());
    ui.openChat('b', 'p1');
    show(Centre, {});
    show(TerminalPlace, { centre: 800 });
    await settle();
    // The keys were nowhere when the terminal opened: nothing to go back to.
    (document.activeElement as HTMLElement | null)?.blur();
    layout.setTerminal(true);
    (await panelControl()).focus();
    layout.setTerminal(false);
    await looked();
    expect(document.activeElement).toBe($('[data-chat-view="b"] [data-dock] [data-decision]'));
  });
});

describe('a tab chosen while the composer has the keys', { timeout: 20_000 }, () => {
  const stripTab = () => $(`[data-tab-strip] [role="tab"][data-tab-id="${layout.active.id}"]`);

  it('hands them to the tab a key chose, though the view that showed stays through its frame', async () => {
    ui.openChat('a', 'p1');
    layout.openGit('p1');
    ui.openChat('a', 'p1');
    show(TabStrip, {});
    show(Centre, { keys: true });
    await settle();
    composerOf('a')?.focus();
    expect(document.activeElement).toBe(composerOf('a'));
    // Ctrl+PageDown: Git, the next tab of the strip, whose view comes a frame after the key's.
    runAction('nextTab');
    flushSync();
    const view = $('[data-tab-view="chat"]');
    expect([layout.active.kind, view.hasAttribute('inert'), view.hasAttribute('data-tab-leaving')]).toEqual([
      'git',
      false,
      true,
    ]);
    // The chat on its way out has them no more: nothing typed now goes to it.
    expect(document.activeElement).toBe(document.body);
    await looked();
    expect([view.hasAttribute('inert'), view.hasAttribute('data-tab-leaving')]).toEqual([true, false]);
    expect(document.activeElement).toBe(stripTab());
  });

  it('leaves them on the side bar’s Inbox, which the press gave them, as on any button', async () => {
    ui.openChat('a', 'p1');
    show(SideBar, {});
    show(TabStrip, {});
    show(Centre, { keys: true });
    await settle();
    composerOf('a')?.focus();
    await click('[data-side-row="inbox"]');
    await looked();
    expect([layout.active.kind, document.activeElement]).toEqual(['inbox', $('[data-side-row="inbox"]')]);
  });

  it('follow the tab on screen as the window has them', () => {
    expect(shellSource).toContain('followTab(id)');
  });
});
