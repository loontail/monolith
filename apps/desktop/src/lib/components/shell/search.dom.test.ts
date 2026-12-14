// Search: its scopes, rows and states, and what a row opens.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, press, settle, show } from '@monolith/design-system/dom';
import { api, bindings, useApi, type Api, type ChatHit } from '$lib/ipc/client';
import { targetId } from '$lib/layout/strip';
import { app, layout, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { useWorkspace } from '$lib/workspace';
import { runAction } from './actions';
import SearchDialog from './SearchDialog.svelte';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const error = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'storage' as const, message },
});
const root = (id: string) => ({
  id: `root-${id}`,
  kind: 'project',
  name: id,
  path: `C:\\src\\${id}`,
  readOnly: false,
  isFile: false,
});

let index: Record<string, string[]> = {};
let complete = true;
let hits: ChatHit[] = [];
let failing = false;

const workspace = {
  wsRoots: vi.fn(async ({ id }: { id: string }) => ok([root(id)])),
  wsRefusedRoots: vi.fn(async () => ok([])),
  fsList: vi.fn(async () => ok({ entries: [], truncated: false })),
  wsQuickOpen: vi.fn(async (id: string) =>
    ok({
      items: (index[id] ?? []).map((path) => ({ path, isDir: false, positions: [] })),
      indexed: 1,
      complete,
      truncated: false,
    }),
  ),
};
const chatsSearch = vi.fn<Api['chatsSearch']>(async () => (failing ? error('locked') : ok(hits)));

const hit = (sessionId: string, seq = 4): ChatHit => ({
  sessionId,
  seq,
  itemId: null,
  from: 'answer',
  ts: 1,
  parts: [
    { text: '…the ', hit: false },
    { text: 'resize', hit: true },
    { text: ' is\nclamped', hit: false },
  ],
});

const text = (el: Element) => el.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
const rows = () => all('[data-search] [data-pick-row]').map((el) => el.dataset.value ?? '');
const on = () => $('[data-search] [data-pick-row][aria-selected="true"]').dataset.value;
const row = (value: string) => $(`[data-pick-row][data-value="${CSS.escape(value)}"]`);
const field = () => $('[data-measure="search-field"] input') as HTMLInputElement;
const scope = () => $('[data-search-scope]').dataset.searchScope;
const groups = () => all('[data-search] [role="group"] > div:first-child').map(text);

async function type(value: string): Promise<void> {
  field().value = value;
  field().dispatchEvent(new InputEvent('input', { bubbles: true }));
  await settle();
  // The core is asked a moment after a key.
  await wait(140);
  await settle();
}

async function open(query = '', within?: Parameters<typeof ui.openSearch>[1]): Promise<void> {
  ui.openSearch(query, within);
  show(SearchDialog, {});
  await settle();
  await wait(140);
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  useWorkspace(workspace as never);
  useApi({ ...bindings, chatsSearch } as unknown as Api);
  expect(api.chatsSearch).toBe(chatsSearch);
  index = {};
  hits = [];
  complete = true;
  failing = false;
  app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
  app.sessions = [
    chat('c1', 'p1', { title: 'Clamp terminal resize' }, 30),
    chat('c2', 'p2', { title: 'Port the tray menu' }, 20),
    chat('c3', 'p1', { title: 'Old resize work', archived: true }, 40),
    chat('c4', 'p2', { title: ' ' }, 10),
  ];
  app.chatsRead = true;
  ui.openChat('c1', 'p1');
});
afterEach(async () => {
  ui.closeSearch();
  ui.closePlus();
  ui.closeSettings();
  await cleanup();
  useApi(bindings);
  sessions.revealing = null;
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  layout.closePanel();
  app.projects = [];
  app.sessions = [];
  app.chatsRead = false;
  vi.clearAllMocks();
});

describe('with nothing typed', () => {
  it('lists the recent chats and the places every window has, as what to do next', async () => {
    await open();
    expect(document.activeElement).toBe(field());
    // The first commands, with their keys, are Suggested while nothing is typed.
    expect(groups()).toEqual(['Chats', 'Suggested']);
    expect(rows()).toEqual([
      'chat:c1',
      'chat:c2',
      'chat:c4',
      'command:new-chat',
      'command:find-file',
      'command:git',
      'command:browser',
      'command:terminal',
    ]);
    expect(text(row('chat:c4'))).toContain('New chat');
    expect(text(row('chat:c2'))).toContain('billing');
    expect(chatsSearch).not.toHaveBeenCalled();
  });

  it('start each chat with its icon, its status in the icon’s place as on its tab', async () => {
    app.sessions = [
      chat('w', 'p1', { title: 'Working one', status: { state: 'working' } }, 30),
      chat('r', 'p1', { title: 'Done one' }, 20),
      chat('f', 'p1', { title: 'Broken one', status: { state: 'failed' } }, 10),
      chat('q', 'p1', { title: 'Quiet one' }, 5),
    ];
    ui.resultArrived('r');
    try {
      await open();
      const mark = (id: string) => row(`chat:${id}`).querySelector('[data-mark]');
      // A new result is amber news, and says what it is.
      expect(
        ['w', 'r', 'f'].map((id) => [
          mark(id)?.getAttribute('data-mark'),
          mark(id)?.getAttribute('aria-label'),
        ]),
      ).toEqual([
        ['working', 'Working'],
        ['needsYou', 'New result'],
        ['failed', 'Failed'],
      ]);
      // At rest the chat's icon, no empty room.
      expect(mark('q')).toBeNull();
      expect(row('chat:q').querySelector('svg.lucide-message-square')).not.toBeNull();
    } finally {
      ui.seen('r');
    }
  });

  it('lists eight chats at most', async () => {
    app.sessions = Array.from({ length: 20 }, (_, i) => chat(`n${i}`, 'p1', {}, i));
    await open();
    expect(rows().filter((value) => value.startsWith('chat:'))).toHaveLength(8);
    expect(rows()[0]).toBe('chat:n19');
  });
});

describe('its scopes', () => {
  it('are gone through with Tab and Shift+Tab, the focus stays in the field', async () => {
    await open('resize');
    expect(scope()).toBe('all');
    for (const next of ['chats', 'files', 'commands', 'settings', 'all']) {
      await press('Tab');
      expect([scope(), document.activeElement]).toEqual([next, field()]);
    }
    await press('Tab', { shiftKey: true });
    expect(scope()).toBe('settings');
    expect(field().value).toBe('resize');
  });

  it('a > in front is the commands; another scope takes it away', async () => {
    await open('>');
    expect([scope(), groups()]).toEqual(['commands', ['Commands']]);
    expect(rows()).toContain('command:quit');
    await type('>  theme fog');
    expect(rows()).toEqual(['command:theme-light']);
    await press('Tab');
    expect([scope(), field().value]).toEqual(['settings', 'theme fog']);
    expect(rows()).toEqual(['setting:appearance/theme']);
    await type('>');
    await type('');
    expect(scope()).toBe('settings');
  });

  it('show everything of theirs; everything together shows six and leads there', async () => {
    app.sessions = Array.from({ length: 20 }, (_, i) => chat(`n${i}`, 'p1', { title: `Fix ${i}` }, i));
    await open('fix');
    expect(rows().filter((value) => value.startsWith('chat:'))).toHaveLength(6);
    expect(text(row('more:chats'))).toBe('Show more');
    row('more:chats').click();
    await settle();
    expect(scope()).toBe('chats');
    expect(rows().filter((value) => value.startsWith('chat:'))).toHaveLength(20);
    expect(rows()).not.toContain('more:chats');
    expect(on()).toBe('chat:n19');
  });

  it('settings are found by their names; a row opens its page at the row', async () => {
    await open('text size');
    expect(groups()).toEqual(['Settings', 'Files']);
    expect(text(row('setting:appearance/text-size'))).toContain('Appearance');
    row('setting:appearance/text-size').click();
    await settle();
    expect(ui.settings).toMatchObject({ open: true, section: 'appearance', focus: { row: 'text-size' } });
    expect(ui.search.open).toBe(false);
  });
});

describe('chats', () => {
  it('are found by their title, archived ones last, then by what was written in them', async () => {
    hits = [hit('c2'), hit('gone')];
    await open('resize');
    expect(rows().slice(0, 3)).toEqual(['chat:c1', 'chat:c3', 'message:c2']);
    expect(text(row('chat:c3'))).toContain('Archived');
    expect(text(row('chat:c1'))).not.toContain('Archived');
    // The text around the words, on one line, the words apart.
    expect(text(row('message:c2'))).toContain('…the resize is clamped');
    expect(all('[data-value="message:c2"] .font-medium').map(text)).toEqual(['resize']);
    expect(chatsSearch).toHaveBeenCalledWith('resize', 50);
  });

  it('found by their title and by a message, stand there once, at the message', async () => {
    hits = [hit('c1', 9)];
    await open('resize');
    expect(rows().filter((value) => value.endsWith(':c1'))).toEqual(['chat:c1']);
    expect(text(row('chat:c1'))).toContain('…the resize is clamped');
    await press('Enter');
    expect(sessions.revealing).toEqual({ id: 'c1', target: hits[0] });
  });

  it('are read ahead when a row stays highlighted a moment, or is pressed', async () => {
    hits = [hit('c2')];
    const ahead = vi.spyOn(sessions, 'readAhead').mockImplementation(() => {});
    await open('resize');
    expect(rows().slice(0, 3)).toEqual(['chat:c1', 'chat:c3', 'message:c2']);
    await wait(200);
    expect(ahead.mock.calls).toEqual([['c1']]);
    // The row the keys stay on.
    await press('ArrowDown');
    await press('ArrowDown');
    await wait(200);
    expect(ahead.mock.calls.at(-1)).toEqual(['c2']);
    // A press reads at once, before its click opens the chat; another button's does not.
    row('chat:c3').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(ahead.mock.calls.at(-1)).toEqual(['c3']);
    row('chat:c1').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 }));
    expect(ahead.mock.calls.at(-1)).toEqual(['c3']);
  });

  it('open in the first tab, an archived one too', async () => {
    await open('old resize');
    await press('Enter');
    expect([layout.chatId, layout.active.kind, ui.search.open]).toEqual(['c3', 'chat', false]);
    expect(sessions.revealing).toBeNull();
  });

  it('open at the message that was found', async () => {
    hits = [hit('c2', 7)];
    await open('clamped');
    expect(on()).toBe('message:c2');
    await press('Enter');
    expect(layout.chatId).toBe('c2');
    expect(sessions.revealing).toEqual({ id: 'c2', target: hits[0] });
  });

  it('keep what an earlier text found while the core looks for this one, only where it still matches', async () => {
    hits = [hit('c4'), hit('c1', 9)];
    await open('resize');
    expect(rows()).toContain('message:c4');
    expect(text(row('chat:c1'))).toContain('…the resize is clamped');
    const chats = () => rows().filter((value) => value.startsWith('chat:') || value.startsWith('message:'));
    let answer: (result: Awaited<ReturnType<Api['chatsSearch']>>) => void = () => undefined;
    chatsSearch.mockImplementationOnce(() => new Promise((done) => (answer = done)));
    // More of it: the passages that hold it stay as they were until the core answers.
    await type('resize clamp');
    expect(chats()).toEqual(['chat:c1', 'message:c4']);
    expect(text(row('chat:c1'))).toContain('…the resize is clamped');
    answer(ok([hit('c1', 9)]));
    await settle();
    expect(chats()).toEqual(['chat:c1']);
    chatsSearch.mockImplementationOnce(() => new Promise((done) => (answer = done)));
    await type('terminal');
    // Its title still finds the chat, without the message of the text before; Enter opens no message.
    expect(chats()).toEqual(['chat:c1']);
    expect(text(row('chat:c1'))).not.toContain('…the resize');
    await press('Enter');
    expect([layout.chatId, sessions.revealing]).toEqual(['c1', null]);
    answer(ok([]));
    await settle();
  });

  it('say that nothing matches only once the core answered', async () => {
    hits = [hit('c4')];
    await open('resize');
    let answer: (result: Awaited<ReturnType<Api['chatsSearch']>>) => void = () => undefined;
    chatsSearch.mockImplementationOnce(() => new Promise((done) => (answer = done)));
    await type('zzz');
    expect(rows()).toEqual(['find']);
    expect(all('[data-search] [aria-live="polite"]:not(.sr-only)')).toEqual([]);
    answer(ok([]));
    await settle();
    expect(text($('[data-search] [aria-live="polite"]:not(.sr-only)'))).toBe('Nothing matches');
  });

  it('say when the messages could not be searched, and search again', async () => {
    failing = true;
    await open('tray');
    expect(all('[data-search] [data-pick-failed]').map(text)).toEqual(['Messages could not be searched']);
    expect(rows()).toContain('chat:c2');
    failing = false;
    hits = [hit('c4')];
    row('retry:messages').click();
    await wait(140);
    await settle();
    expect(all('[data-search] [data-pick-failed]')).toEqual([]);
    expect(rows()).toContain('message:c4');
  });
});

describe('files', () => {
  it('are those of the project in view, then of those that have a tab', async () => {
    index = { 'root-p1': ['src/resize.rs'], 'root-p2': ['web/resize.ts'] };
    await open('resize.');
    expect(rows().filter((value) => value.startsWith('file:'))).toEqual(['file:C:\\src\\p1|src/resize.rs']);
    ui.closeSearch();
    await cleanup();

    layout.openGit('p2');
    layout.activate('chat');
    await open('resize.');
    expect(rows().filter((value) => value.startsWith('file:'))).toEqual([
      'file:C:\\src\\p1|src/resize.rs',
      'file:C:\\src\\p2|web/resize.ts',
    ]);
    // The other project's folder names it.
    expect(text(row('file:C:\\src\\p2|web/resize.ts'))).toBe('resize.ts billing/web');
    expect(text(row('file:C:\\src\\p1|src/resize.rs'))).toBe('resize.rs src');
  });

  it('open as kept tabs, at a line when it is typed', async () => {
    index = { 'root-p1': ['src/resize.rs'] };
    await open('resize.rs:42', 'files');
    await press('Enter');
    const target = {
      scope: { kind: 'project', id: 'p1' } as const,
      base: 'C:\\src\\p1',
      path: 'src/resize.rs',
    };
    expect(layout.active).toMatchObject({
      id: targetId('file', target),
      reveal: { line: 42 },
      projectId: 'p1',
    });
  });

  it('come after what is known as the text is typed, as what was written in the chats does', async () => {
    // A command matches at once; the messages and the files come from the core a moment later and
    // stand under it, so its row stays where it is, lit, and Enter runs it.
    index = { 'root-p1': ['src/inbox.rs'] };
    hits = [hit('c2')];
    await open('inbox');
    expect(groups()).toEqual(['Commands', 'Chats', 'Files']);
    expect(rows()).toEqual(['command:inbox', 'message:c2', 'file:C:\\src\\p1|src/inbox.rs', 'find']);
    expect(on()).toBe('command:inbox');
    // A title that matches brings its chats first.
    await type('clamp');
    expect(groups()[0]).toBe('Chats');
  });

  it('the last row finds the text in the files', async () => {
    index = { 'root-p1': ['src/resize.rs'] };
    await open('resize', 'files');
    expect(rows()).toEqual(['file:C:\\src\\p1|src/resize.rs', 'find']);
    expect(text(row('find'))).toBe('Find “resize” in files');
    row('find').click();
    await settle();
    expect([layout.panelShown, layout.panelFocus('files')]).toEqual(['files', { find: 'resize' }]);
  });

  it('turn while the folder is still walked', async () => {
    complete = false;
    await open('zzz', 'files');
    expect(groups()).toEqual(['Files']);
    expect(all('[data-search] [role="group"] .spinner')).toHaveLength(1);
  });

  it('say that there are no projects', async () => {
    app.projects = [];
    await open('', 'files');
    expect(text($('[data-search]'))).toContain('No projects yet');
  });
});

describe('when nothing matches', () => {
  it('says so and offers the files', async () => {
    await open('qqqq');
    expect(groups()).toEqual(['Files']);
    expect(text($('[data-search] [aria-live="polite"]:not(.sr-only)'))).toBe('Nothing matches');
    expect(rows()).toEqual(['find']);
    await press('Escape');
    expect(ui.search.open).toBe(false);
  });

  it('a chat list that was not read says why, and reads it again', async () => {
    app.chatsRead = false;
    app.loading = false;
    app.sessions = [];
    const load = vi.spyOn(app, 'load').mockResolvedValue();
    await open();
    expect(all('[data-search] [data-pick-failed]').map(text)).toEqual(['The chats did not load']);
    row('retry:chats').click();
    expect(load).toHaveBeenCalled();
  });
});

describe('commands', () => {
  it('run and close it; the keys of the window close it, too', async () => {
    await open('inbox');
    // What opens with Enter; the text in the files comes after it, in a group of its own.
    expect([on(), rows().at(-1)]).toEqual(['command:inbox', 'find']);
    expect(groups()).toEqual(['Commands', 'Files']);
    await press('Enter');
    expect([layout.active.kind, ui.search.open]).toEqual(['inbox', false]);

    runAction('commands');
    expect([ui.search.open, ui.searchScope]).toEqual([true, 'commands']);
    runAction('commands');
    expect(ui.search.open).toBe(false);
    runAction('search');
    runAction('commands');
    expect([ui.search.open, ui.searchScope]).toEqual([true, 'commands']);
    runAction('search');
    expect(ui.search.open).toBe(false);
  });
});

describe('the focus', () => {
  /** A view of the centre, as it comes once its tab is active: a chat's in the column of its chat. */
  const view = (id: string, inner: string) => {
    const section = document.createElement('section');
    section.dataset.tabView = id;
    const chat = layout.tabs.find((tab) => tab.id === id && tab.kind === 'chat')?.chatId;
    section.innerHTML = chat ? `<div data-chat-view="${chat}">${inner}</div>` : inner;
    document.body.append(section);
    return section;
  };
  const composer = '<div data-composer><textarea id="box"></textarea></div>';
  afterEach(() => document.querySelectorAll('[data-tab-view], [role="tab"]').forEach((el) => el.remove()));

  it('goes to the composer of the chat a row opened, once it is there', async () => {
    await open('tray');
    await press('Enter');
    expect(layout.chatId).toBe('c2');
    await settle();
    view(layout.active.id, composer);
    await wait(80);
    expect(document.activeElement?.id).toBe('box');
  });

  it('goes to the card that waits in the composer’s place', async () => {
    await open('tray');
    await press('Enter');
    await settle();
    view(
      layout.active.id,
      '<div data-dock><section tabindex="-1" data-decision="question" id="card"></section></div>',
    );
    await wait(80);
    expect(document.activeElement?.id).toBe('card');
  });

  it('goes to the composer of the chat of a message', async () => {
    hits = [hit('c4', 7)];
    await open('clamped');
    expect(on()).toBe('message:c4');
    await press('Enter');
    view(layout.active.id, composer);
    await wait(80);
    expect([document.activeElement?.id, sessions.revealing?.id]).toEqual(['box', 'c4']);
  });

  it('goes to the editor of a file', async () => {
    index = { 'root-p1': ['src/resize.rs'] };
    await open('resize.rs', 'files');
    await press('Enter');
    expect(layout.active.kind).toBe('file');
    view(layout.active.id, '<div class="cm-content" contenteditable="true" tabindex="0" id="code"></div>');
    await wait(80);
    expect(document.activeElement?.id).toBe('code');
  });

  it('goes to the tab a command brought where it has no composer', async () => {
    await open('inbox');
    await press('Enter');
    expect(layout.active.kind).toBe('inbox');
    const tab = document.createElement('div');
    tab.setAttribute('role', 'tab');
    tab.tabIndex = -1;
    tab.id = 'tab';
    tab.dataset.tabId = layout.active.id;
    document.body.append(tab);
    view(layout.active.id, '<p>Inbox</p>');
    await wait(80);
    expect(document.activeElement?.id).toBe('tab');
  });

  it('goes back where it was with Esc', async () => {
    const was = document.createElement('textarea');
    was.id = 'was';
    view(layout.active.id, '').append(was);
    was.focus();
    await open('tray');
    expect(document.activeElement).toBe(field());
    await press('Escape');
    await wait(80);
    expect(document.activeElement?.id).toBe('was');
  });

  it('stays where the user put it meanwhile', async () => {
    await open('tray');
    await press('Enter');
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    view(layout.active.id, composer);
    await wait(80);
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });
});

describe('accounts (C5)', () => {
  it('are named by their chats only; the one action links an account, none moves a chat', async () => {
    app.sessions = [
      chat('w', 'p1', { title: 'Limit reached in Work', status: { state: 'failed' } }, 5),
      chat('h', 'p1', { title: 'Home chat', profileId: 'home1234' }, 4, { profileLabel: 'Home' }),
    ];
    await open('account');
    expect(rows().filter((value) => value.startsWith('command:'))).toEqual(['command:link-account']);
    expect(rows().filter((value) => value.startsWith('setting:'))).toEqual(['setting:aiAccounts/']);
    await type('limit');
    // And the setting about limits' notifications.
    expect(rows()).toEqual(['chat:w', 'setting:general/notify-limit-resets', 'find']);
    // Its own account, and nothing to do with it.
    expect(
      all('[data-value="chat:w"] [data-account-avatar], [data-value="chat:w"] [aria-label]').map((el) =>
        el.getAttribute('aria-label'),
      ),
    ).not.toContain('Home');
    for (const value of rows())
      expect(text(row(value))).not.toMatch(/switch|continue in|move|other account|Home/iu);
  });
});
