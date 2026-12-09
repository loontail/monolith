// The Settings window in a DOM: its keys, what
// closes it, where the focus goes, the row a link opens at, pages that break, the keys that are
// recorded, and that About asks nobody without a click.

import { flushSync, type Component } from 'svelte';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { api, bindings, useApi, type Api, type ProgramRow } from '$lib/ipc/client';
import { installDevMocks } from '$lib/dev/mocks';
import { ACCOUNT } from '$lib/dev/mocks/reference';
import { gitUi } from '$lib/git/ui.svelte';
import { en } from '$lib/i18n/en';
import { lspPort } from '$lib/lsp/port';
import { followPress, LIT_ATTRIBUTE } from '$lib/pressLight';
import { accountFacts, hitText, projectFacts, settingsIndex } from '$lib/settings/index';
import type { SettingsSection } from '$lib/settings/sections';
import { runtime } from '$lib/runtime';
import { settingRows } from '$lib/search/all';
import {
  accounts,
  app,
  cli,
  keymap,
  links,
  notices,
  settings,
  ui,
  updates,
  windowOptions,
} from '$lib/stores';
import { updatesPort, useUpdatesPort, type UpdatesPort } from '$lib/updates/port';
import { shellPort, useShellPort, type ShellsView } from '$lib/terminal/shells';
import { $, all, cleanup, click, focused, measureCuts, press, settle, show } from '../ui/dom';
import { GRACE_MS } from '../ui/hold.svelte';
import Broken, { broken } from './fixtures/Broken.svelte';
import Things from './fixtures/Things.svelte';
import { SOUGHT_ATTRIBUTE } from './focus';
import { entryOf, SETTINGS } from './sections';
import SettingsWindow from './SettingsWindow.svelte';

/** Pages are chunks of their own: their first import takes a while. */
const there = async (selector: string) => {
  for (let i = 0; i < 100 && all(selector).length === 0; i++) await settle();
  return $(selector);
};
const isOpen = () => all('[data-settings]').length > 0;
const section = () => $('#settings-page').dataset.settingsSection;
const row = (id: string) => $(`[data-setting-row="${id}"]`);
const page = async (id: SettingsSection, rowId?: string) => {
  ui.openSettings(id, rowId ? { row: rowId } : null);
  await there('[data-settings-page]');
};

/** The mocks' core, each call of it seen. */
const core = {} as { [K in 'settingsSet' | 'programsStatus']: Mock<Api[K]> };
const CALLS = [
  'appInfo',
  'settingsGet',
  'settingsGetAll',
  'settingsSet',
  'listSessions',
  'projectsList',
  'programsStatus',
  'openDataFolder',
  'openLogsFolder',
  'openLicenses',
] as const;

beforeAll(async () => {
  await installDevMocks('ref');
  const seen = Object.fromEntries(
    CALLS.map((key) => [key, vi.fn(api[key] as (...args: never[]) => unknown)]),
  );
  Object.assign(core, seen);
  // The other calls stay the mocks' (Projects reads its cards with them).
  const mocked = Object.fromEntries(Object.keys(bindings).map((key) => [key, api[key as keyof Api]]));
  useApi({ ...mocked, ...seen } as unknown as Api);
  await Promise.all([settings.load(), app.load(), cli.load(), cli.loadRuntime(), keymap.load()]);
  // Every page once, so that a test waits for none.
  await Promise.all(SETTINGS.map((entry) => entry.view()));
}, 60_000);

beforeEach(() => {
  const opener = document.createElement('button');
  opener.id = 'opener';
  document.body.append(opener);
  opener.focus();
  show(SettingsWindow, {});
});

afterEach(async () => {
  ui.closeSettings();
  await settle();
  await cleanup();
  await keymap.put({});
  keymap.recording = false;
  for (const notice of notices.items) notices.dismiss(notice.id);
  vi.restoreAllMocks();
  for (const call of Object.values(core)) call.mockClear();
});

describe('the window', () => {
  it('opens at the section it was left at, with the focus in its menu', async () => {
    ui.showSection('keyboard');
    ui.openSettings();
    await there('[data-settings-page]');
    expect(section()).toBe('keyboard');
    expect(document.activeElement?.getAttribute('data-section')).toBe('keyboard');
    const tabs = all('[data-settings] [role="tab"]');
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(SETTINGS.map((s) => en[s.label]));
    // One stop of the Tab key, and one that is open.
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
    expect(tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect($('[data-settings]').getAttribute('aria-modal')).toBe('true');
    expect($('[data-settings]').getAttribute('aria-label')).toBe('Settings');
  });

  it('switches with the arrows, Home and End, and goes into the page with Enter or Right', async () => {
    await page('general');
    const at = () => document.activeElement?.getAttribute('data-section');
    for (const [key, want] of [
      ['ArrowDown', 'appearance'],
      ['ArrowDown', 'keyboard'],
      ['ArrowUp', 'appearance'],
      ['Home', 'general'],
      ['ArrowUp', 'about'],
      ['ArrowDown', 'general'],
      ['End', 'about'],
      ['Home', 'general'],
    ] as const) {
      await press(key);
      expect([key, at(), section()]).toEqual([key, want, want]);
    }
    await there('[data-settings-group="window"]');
    await press('ArrowRight');
    expect($('#settings-page').contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('role')).toBe('switch');
    $('[data-section="general"]').focus();
    await press('Enter');
    expect(document.activeElement?.getAttribute('role')).toBe('switch');
  });

  it('switches as the mouse’s button goes down, the focus on the tab, and its click does nothing more', async () => {
    await page('general');
    const pick = (event: Event) => {
      $('[data-section="keyboard"]').dispatchEvent(event);
      return event;
    };
    const down = pick(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }),
    );
    await settle();
    expect([section(), document.activeElement?.getAttribute('data-section')]).toEqual([
      'keyboard',
      'keyboard',
    ]);
    expect(down.defaultPrevented).toBe(true);
    // Its click is that press's: the page shown meanwhile stays.
    ui.showSection('general');
    await settle();
    pick(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(section()).toBe('general');
    // The click of a key does switch.
    pick(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    await settle();
    expect(section()).toBe('keyboard');
  });

  it('closes on Esc, the close button and a click outside, and gives the focus back', async () => {
    await page('general');
    await press('Escape');
    expect(isOpen()).toBe(false);
    expect(focused()).toBe('opener');
    await page('general');
    await click($('[data-settings] button[aria-label="Close settings"]'));
    expect(isOpen()).toBe(false);
    expect(focused()).toBe('opener');
    await page('general');
    await click($('[data-settings] h3'));
    expect(isOpen()).toBe(true);
    await click($('[data-overlay="sheet"]'));
    expect(isOpen()).toBe(false);
  });

  it('stands its close button over the page, the last stop of the Tab key, and marks the page scrolled under it', async () => {
    await page('keyboard');
    const close = $('[data-settings] [data-window-close]');
    // Out of the page's flow: the page runs to the island's top.
    expect(close.className.split(/\s+/u)).toEqual(
      expect.arrayContaining(['absolute', 'top-[10px]', 'right-[10px]']),
    );
    const stops = all('[data-settings] button:not([disabled]), [data-settings] [tabindex="0"]');
    expect(stops.at(-1)).toBe(close);
    // Its band frosts while the page is scrolled under it, and clears at its top again.
    const pane = close.closest('[data-pane]') as HTMLElement;
    const scroller = $('[data-settings-page]');
    expect(pane.contains(scroller)).toBe(true);
    scroller.scrollTop = 40;
    scroller.dispatchEvent(new Event('scroll'));
    expect(pane.hasAttribute('data-scrolled')).toBe(true);
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    expect(pane.hasAttribute('data-scrolled')).toBe(false);
    // A page head with actions ends clear of it.
    expect($('[data-page-head]').className.split(/\s+/u)).toContain('pr-10');
  });

  it('a menu over it takes Esc first', async () => {
    await page('general');
    await click(row('permissions').querySelector('button') as HTMLElement);
    expect(all('[data-overlay="menu"]')).toHaveLength(1);
    await press('Escape');
    expect(all('[data-overlay="menu"]')).toHaveLength(0);
    expect(isOpen()).toBe(true);
    await press('Escape');
    expect(isOpen()).toBe(false);
  });

  it('opens at a row: it has the focus and is lit for a moment, once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      await page('general', 'checklist');
      await settle();
      expect(row('checklist').contains(document.activeElement)).toBe(true);
      expect(row('checklist').hasAttribute(SOUGHT_ATTRIBUTE)).toBe(true);
      expect(ui.settings.focus).toBeNull();
      await vi.advanceTimersByTimeAsync(1300);
      expect(row('checklist').hasAttribute(SOUGHT_ATTRIBUTE)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('paints the row it opens at chosen, never a button the pointer lit and left', async () => {
    await page('projects');
    await settle();
    // What the page paints with the chosen tone: the row it was opened at, by its own marker.
    const painted = /\[&_\[([\w-]+)\]\]:bg-selected/u.exec($('#settings-page').className)?.[1];
    expect(painted).toBe(SOUGHT_ATTRIBUTE);
    // A ghost button under the pointer is lit by lib/pressLight.ts, which keeps its light a moment
    // after the pointer leaves: never as the row it was opened at.
    document.documentElement.setAttribute('data-glass', '');
    const stop = followPress(document.documentElement, () => ({ matches: false }) as MediaQueryList);
    try {
      const ghost = $('[data-settings-page] .glass-ghost');
      ghost.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerType: 'mouse', buttons: 0 }),
      );
      expect(ghost.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
      document.body.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, isPrimary: true, pointerType: 'mouse', buttons: 0 }),
      );
      expect(ghost.hasAttribute(LIT_ATTRIBUTE)).toBe(true);
      expect(ghost.matches(`[${painted}], [${painted}] *`)).toBe(false);
    } finally {
      stop();
      document.documentElement.removeAttribute('data-glass');
    }
  });

  it('opens at a row whose control comes later: the control gets the focus when it is drawn', async () => {
    const port = shellPort();
    let answer: (view: ShellsView) => void = () => undefined;
    useShellPort({
      ...port,
      detect: () => new Promise((resolve) => (answer = (data) => resolve({ status: 'ok', data }))),
    });
    try {
      await page('editor', 'terminal-shell');
      await there('[data-setting-row="terminal-shell"]');
      await settle();
      expect(row('terminal-shell').hasAttribute(SOUGHT_ATTRIBUTE)).toBe(true);
      expect(row('terminal-shell').contains(document.activeElement)).toBe(false);
      answer({
        shells: [{ kind: 'pwsh', program: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }],
        default: 'pwsh',
      });
      await settle();
      expect(row('terminal-shell').contains(document.activeElement)).toBe(true);
    } finally {
      useShellPort(port);
    }
  });

  it('a page that breaks says so, the menu goes on, and "Try again" shows it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    broken.on = true;
    vi.spyOn(entryOf('projects'), 'view').mockResolvedValue({ default: Broken as unknown as Component });
    ui.openSettings('projects');
    await there('[data-state-view="error"]');
    expect($('#settings-page').textContent).toContain('This page could not be shown');
    await click($('[data-section="general"]'));
    await there('[data-settings-group="window"]');
    await click($('[data-section="projects"]'));
    await there('[data-state-view="error"]');
    broken.on = false;
    const again = all('#settings-page button').find((b) => b.textContent?.trim() === 'Try again');
    await click(again as HTMLElement);
    expect($('#settings-page').textContent).toContain('Shown');
  });

  it('paints the press that chose a page first: the page that showed stays through its frame', async () => {
    await page('appearance');
    await page('general');
    await settle();
    const before = $('[data-settings-page]');
    $('[data-section="appearance"]').dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }),
    );
    flushSync();
    // The row is chosen in that frame; the page it chose, loaded already, comes after it.
    expect($('[data-section="appearance"]').getAttribute('aria-selected')).toBe('true');
    expect($('[data-settings-page]')).toBe(before);
    await settle();
    expect($('#settings-page h3').textContent).toBe(en['settings.nav.appearance']);
    expect(all('[data-settings-page]')).toHaveLength(1);
  });

  it('leaves the page that shows for a moment while the next one loads, then a spinner, then the next', async () => {
    await page('general');
    const before = $('[data-settings-page]');
    const title = $('#settings-page h3').textContent;
    const loaded = await entryOf('keyboard').view();
    let give: (page: typeof loaded) => void = () => {};
    vi.spyOn(entryOf('keyboard'), 'view').mockReturnValue(new Promise((done) => (give = done)));
    await click($('[data-section="keyboard"]'));
    await new Promise((done) => setTimeout(done, GRACE_MS + 100));
    await settle();
    // The page laid out still where it stood, unseen, under one spinner of its own.
    const box = $('#settings-page > [data-steady]');
    expect([$('[data-settings-page]'), all('#settings-page [data-state-view="loading"]').length]).toEqual([
      before,
      1,
    ]);
    expect([
      box.dataset.steady,
      box.classList.contains('invisible'),
      all('[data-steady-late]').length,
    ]).toEqual(['pending', true, 1]);
    give(loaded);
    await settle();
    expect($('#settings-page h3').textContent).not.toBe(title);
    expect(all('[data-settings-page]')).toHaveLength(1);
    expect([
      box.dataset.steady,
      box.classList.contains('invisible'),
      all('[data-steady-late]').length,
    ]).toEqual(['ready', false, 0]);
  });

  it('a page that cannot be loaded says why and is loaded again', async () => {
    const view = vi.spyOn(entryOf('browser'), 'view').mockRejectedValueOnce(new Error('the file is gone'));
    ui.openSettings('browser');
    await there('[data-state-view="error"]');
    view.mockRestore();
    const again = all('#settings-page button').find((b) => b.textContent?.trim() === 'Try again');
    await click(again as HTMLElement);
    await there('[data-settings-page]');
    expect($('#settings-page h3').textContent).toBe('Browser');
  });
});

describe('Tools', () => {
  it('says the accounts are on their way, why they could not be read, and has none only when read', async () => {
    // No account has been read in this file yet.
    expect(accounts.ready).toBe(false);
    const live = vi.spyOn(accounts, 'live', 'get').mockReturnValue([]);
    const list = vi.spyOn(runtime().profiles, 'list').mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'unavailable', code: 'offline', message: 'the runtime is not there' },
    });
    try {
      await page('tools');
      await new Promise((done) => setTimeout(done, 200));
      await settle();
      expect(all('[data-settings-page] [data-state-view="loading"]')).toHaveLength(1);
      expect($('[data-settings-page]').textContent).not.toContain('No AI accounts');
      await accounts.load();
      await settle();
      expect($('[data-tools-accounts]').textContent).toContain('the runtime is not there');
      expect($('[data-settings-page]').textContent).not.toContain('No AI accounts');
      const again = $('[data-tools-accounts] button');
      expect(again.textContent?.trim()).toBe('Try again');
      await click(again);
      await settle();
      expect(list).toHaveBeenCalledTimes(2);
      expect(accounts.failed).toBeNull();
      expect($('[data-settings-page]').textContent).toContain('No AI accounts');
    } finally {
      live.mockRestore();
      list.mockRestore();
    }
  });
});

describe('the index of Search', () => {
  /** The world of the reference as the pages have it: the languages, accounts and projects. */
  const world = async () => {
    // The accounts of this file are read only later.
    const listed = await runtime().profiles.list();
    const views = listed.status === 'ok' ? listed.data.filter((v) => !v.removed) : [];
    const overview = await lspPort().overview();
    return {
      views,
      index: settingsIndex({
        languages: overview.status === 'ok' ? overview.data.languages.map((l) => l.id) : null,
        accounts: views.map(accountFacts),
        projects: app.projects.map((p) => projectFacts(p, undefined, false)),
      }),
    };
  };
  /** What a row is called on its page: its own words, its controls' names, its card's label. */
  const named = (row: HTMLElement) => {
    const card = row.closest('section[aria-labelledby]');
    const label = card ? document.getElementById(card.getAttribute('aria-labelledby') ?? '') : null;
    const names = [...row.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
    return `${row.textContent} ${names.join(' ')} ${label?.textContent ?? ''}`;
  };

  it('has every section, and rows that are on their pages, each opened at a thing that has it', async () => {
    await windowOptions.load();
    const { views, index } = await world();
    expect(index.filter((hit) => !hit.row).map((hit) => hit.section)).toEqual(SETTINGS.map((s) => s.id));
    const keys = index.map((hit) => `${hit.section}/${hit.row ?? ''}`);
    expect(new Set(keys).size).toBe(keys.length);
    // The cards of AI accounts and Projects: each is on the page of some account or project here.
    const rows = (section: SettingsSection) =>
      index.filter((hit) => hit.section === section && hit.row).map((hit) => hit.row);
    expect(rows('aiAccounts')).toEqual(['sign-in', 'limits', 'account', 'continue-in', 'look']);
    expect(rows('projects')).toEqual(['git-profile', 'copy-files', 'run', 'browser-profile', 'trust']);
    // Tools draws its groups for an account.
    const live = vi.spyOn(accounts, 'live', 'get').mockReturnValue(views);
    try {
      for (const hit of index) {
        if (!hit.row) continue;
        await page(hit.section, hit.row);
        const found = await there(`[data-settings-section="${hit.section}"] [data-setting-row="${hit.row}"]`);
        expect(named(found), hit.row).toContain(hitText(hit, (key) => en[key]));
        ui.closeSettings();
        await settle();
      }
    } finally {
      live.mockRestore();
      ui.closeSettings();
    }
  }, 60_000);

  it('opens a card at an account or a project that has it, the one shown when it does', async () => {
    const { views } = await world();
    const live = vi.spyOn(accounts, 'live', 'get').mockReturnValue(views);
    // None while a page gave way to the wait for the next.
    const head = () => all('[data-settings-section] [data-detail-head] h3')[0]?.textContent;
    // The list stands as an island of its own beside the section's page.
    const item = async (section: SettingsSection, id: string) => {
      await there(`[data-settings-section="${section}"]`);
      return there(`[data-master="list"] [data-item="${id}"]`);
    };
    /** Another project's page comes once it is read; the one before stays until then. */
    const shows = async (name: string) => {
      for (let i = 0; i < 200 && head() !== name; i++) await settle();
      expect(head()).toBe(name);
    };
    try {
      // Claude Personal is no organization's account: Claude Work is.
      ui.openSettings('aiAccounts');
      await click(await item('aiAccounts', 'refpersonal'));
      expect(head()).toBe('Claude Personal');
      ui.openSettings('aiAccounts', { row: 'continue-in' });
      await there('[data-setting-row="continue-in"]');
      expect(head()).toBe('Claude Work');
      // Limits: Claude Work has them, it stays.
      ui.openSettings('aiAccounts', { row: 'limits' });
      await there('[data-setting-row="limits"]');
      expect(head()).toBe('Claude Work');
      // atlas and billing-api are in a repository, loontail-launcher is in none: New worktree of
      // the one shown when it is, else of the first, each after it was read.
      ui.openSettings('projects');
      await click(await item('projects', 'billing-api'));
      await shows('billing-api');
      ui.openSettings('projects', { row: 'copy-files' });
      await there('[data-setting-row="copy-files"]');
      expect(head()).toBe('billing-api');
      await click(await item('projects', 'loontail-launcher'));
      await shows('loontail-launcher');
      ui.openSettings('projects', { row: 'run' });
      await there('[data-setting-row="run"]');
      expect(head()).toBe('atlas');
      // Trust: every project whose folder is there has it.
      await click(await item('projects', 'web-admin'));
      ui.openSettings('projects', { row: 'trust' });
      await there('[data-setting-row="trust"]');
      await shows('web-admin');
    } finally {
      live.mockRestore();
    }
  }, 30_000);

  it('finds the words of the cards of AI accounts and Projects', async () => {
    const { index } = await world();
    const found = (...words: string[]) =>
      settingRows(
        index,
        words,
        (hit) => hitText(hit, (key) => en[key]),
        (hit) => en[entryOf(hit.section).label],
      ).map((r) => `${r.item.section}/${r.item.row ?? ''}`);
    expect(found('limits')).toEqual(['aiAccounts/limits']);
    expect(found('sign-in')).toEqual(['aiAccounts/sign-in']);
    expect(found('continue')[0]).toBe('aiAccounts/continue-in');
    expect(found('organization')).toEqual(['aiAccounts/', 'aiAccounts/account', 'aiAccounts/continue-in']);
    expect(found('profile', 'folder')).toEqual(['aiAccounts/account']);
    expect(found('copy', 'files')).toEqual(['projects/copy-files']);
    expect(found('new', 'worktree')).toEqual(['projects/copy-files', 'projects/run']);
    expect(found('commits')).toEqual(['projects/git-profile']);
    expect(found('add', 'folder')).toEqual(['projects/']);
    expect(found('rename')).toEqual(['aiAccounts/', 'projects/']);
  });

  it('finds every row of the pages that are the same for everyone', async () => {
    const { index } = await world();
    const indexed = new Set(index.map((hit) => `${hit.section}/${hit.row ?? ''}`));
    for (const id of ['general', 'appearance', 'keyboard', 'editor', 'about'] as const) {
      await page(id);
      // Rows that read what they show come a moment later.
      await there(`[data-settings-section="${id}"] [data-setting-row]`);
      for (let i = 0; i < 20; i++) await settle();
      const rows = all(`[data-settings-section="${id}"] [data-setting-row]`).map(
        (el) => el.dataset.settingRow,
      );
      expect(rows.length, id).toBeGreaterThan(0);
      expect(
        rows.filter((r) => !indexed.has(`${id}/${r}`)),
        id,
      ).toEqual([]);
      ui.closeSettings();
      await settle();
    }
  }, 30_000);
});

describe('AI accounts', () => {
  const open = async (id: string) => {
    ui.openSettings('aiAccounts', { account: id });
    await there('[data-settings-section="aiAccounts"]');
    // The list stands as an island of its own beside the section's page.
    await there(`[data-master="list"] [data-item="${id}"][aria-selected="true"]`);
    await settle();
  };
  const more = () => click($('[data-detail-head] button[aria-haspopup="menu"]'));

  it('the head’s menu: Rename, Open profile folder, Sign out, and Remove last, after a line', async () => {
    await open(ACCOUNT.P);
    await more();
    const rows = all('[data-overlay="menu"] [role="menuitem"], [data-overlay="menu"] [role="separator"]');
    expect(
      rows.map((el) => (el.getAttribute('role') === 'separator' ? '-' : el.textContent?.trim())),
    ).toEqual(['Rename', 'Open profile folder', 'Sign out…', '-', 'Remove…']);
    await press('Escape');
  });

  it('a name another account has stays in the field with what is wrong, also when the focus left it', async () => {
    await open(ACCOUNT.P);
    await more();
    const rename = all('[data-overlay="menu"] [role="menuitem"]').find(
      (el) => el.textContent?.trim() === 'Rename',
    );
    await click(rename as HTMLElement);
    const field = (await there('[data-detail-head] input')) as HTMLInputElement;
    field.value = 'claude work';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    field.blur();
    await settle();
    expect($('[data-detail-head] [role="alert"]').textContent).toBe(
      'There is already an account with this name',
    );
    expect(($('[data-detail-head] input') as HTMLInputElement).value).toBe('claude work');
    field.focus();
    await press('Escape');
    expect($('[data-detail-head] h3').textContent).toBe('Claude Personal');
  });

  it('an organization’s rule says where it comes from to the keyboard too', async () => {
    await open(ACCOUNT.W);
    const rule = await there('[data-org-rule]');
    expect(rule.tabIndex).toBe(0);
    expect(rule.getAttribute('aria-description')).toContain('Managed settings file');
    expect(rule.hasAttribute('data-tip')).toBe(true);
  });
});

describe('General', () => {
  it('a switch saves its setting, and one that cannot be saved goes back and says why', async () => {
    await page('general');
    const set = core.settingsSet;
    const knob = () => row('notify-finished').querySelector('[role="switch"]') as HTMLElement;
    expect(knob().getAttribute('aria-checked')).toBe('false');
    await click(knob());
    expect(set).toHaveBeenCalledWith('notifications.finished', true);
    expect(knob().getAttribute('aria-checked')).toBe('true');
    set.mockResolvedValueOnce({ status: 'error', error: { kind: 'storage', message: 'disk full' } });
    await click(knob());
    expect(knob().getAttribute('aria-checked')).toBe('true');
    expect(row('notify-finished').textContent).toContain('Not saved: disk full');
    await click(knob());
    expect(row('notify-finished').textContent).not.toContain('Not saved');
  });

  it('never offers bypass, and only rows whose effect is there', async () => {
    await page('general');
    await click(row('permissions').querySelector('button') as HTMLElement);
    const words = all('[data-overlay="menu"] [role="menuitemradio"]').map((el) => el.textContent?.trim());
    expect(words).toHaveLength(4);
    expect(words.join(' ')).not.toMatch(/bypass/iu);
    await press('Escape');
    expect(all('[data-settings-page] [data-setting-row]').map((el) => el.dataset.settingRow)).toEqual([
      'open-with-windows',
      'keep-in-tray',
      'notify-needs-you',
      'notify-finished',
      'notify-limit-resets',
      'permissions',
      'thinking-summaries',
      'checklist',
      'git-pull',
      'git-background-fetch',
    ]);
  });

  it('has the Git group: Pull as Merge or Rebase, and Fetch in the background, off at first', async () => {
    await page('general');
    const group = $('[data-settings-group="git"]');
    expect(group.textContent).toContain('Git');
    const radios = () => [...row('git-pull').querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios().map((r) => [r.textContent?.trim(), r.getAttribute('aria-checked')])).toEqual([
      ['Merge', 'false'],
      ['Rebase', 'true'],
    ]);
    await click(radios()[0] as HTMLElement);
    expect(core.settingsSet).toHaveBeenCalledWith('git.pull', 'merge');
    expect(settings.get('git.pull')).toBe('merge');
    // The Pull tool's tooltip says it at once.
    expect(gitUi.pull).toBe('merge');
    expect(radios()[0]?.getAttribute('aria-checked')).toBe('true');
    const fetch = row('git-background-fetch').querySelector('[role="switch"]') as HTMLElement;
    expect(fetch.getAttribute('aria-checked')).toBe('false');
    await click(fetch);
    expect(core.settingsSet).toHaveBeenCalledWith('git.backgroundFetch', true);
    await click(radios()[1] as HTMLElement);
    await click(fetch);
    expect(settings.get('git.pull')).toBe('rebase');
    expect(settings.get('git.backgroundFetch')).toBe(false);
  });

  it('is found by Search at its Git rows', () => {
    // Without a language, an account or a project: the rows that are the same for everyone.
    const index = settingsIndex({ languages: null, accounts: [], projects: [] });
    const git = index.filter((hit) => hit.row?.startsWith('git-'));
    expect(git.map((hit) => [hit.section, hit.row, en[hit.label]])).toEqual([
      ['general', 'git-pull', 'Pull'],
      ['general', 'git-background-fetch', 'Fetch in the background'],
    ]);
    // Each row by its own words: a way to pull finds Pull and nothing else.
    const found = (word: string) =>
      settingRows(
        index,
        [word],
        (hit) => en[hit.label],
        (hit) => en[entryOf(hit.section).label],
      ).map((r) => r.item.row ?? r.item.section);
    expect(found('rebase')).toEqual(['git-pull']);
    expect(found('merge')).toEqual(['git-pull']);
    expect(found('fetch')).toEqual(['git-background-fetch']);
    expect(found('notify')).toEqual(['notify-needs-you', 'notify-finished', 'notify-limit-resets']);
  });
});

describe('Keyboard', () => {
  const caps = (id: string) =>
    [...row(`key-${id}`).querySelectorAll('kbd')].map((k) => k.textContent).join(' ');
  const record = async (id: string) => {
    const buttons = row(`key-${id}`).querySelectorAll('button');
    await click(buttons[buttons.length - 1] as HTMLElement);
  };

  it('takes the next chord, and nothing else acts on keys meanwhile', async () => {
    await page('keyboard');
    expect(caps('search')).toBe('Ctrl K');
    await record('search');
    expect(keymap.recording).toBe(true);
    expect(row('key-search').textContent).toContain('Press keys');
    // A modifier alone is no chord.
    await press('Control', { code: 'ControlLeft', ctrlKey: true });
    expect(keymap.recording).toBe(true);
    const event = await press('k', { code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(caps('search')).toBe('Ctrl Shift S');
    expect(keymap.recording).toBe(false);
    expect(keymap.overrides).toEqual({ search: 'Ctrl+Shift+KeyS' });
  });

  it('Esc ends it and leaves the window open, Backspace clears, a click elsewhere ends it', async () => {
    await page('keyboard');
    await record('git');
    await press('Escape');
    expect([keymap.recording, isOpen(), caps('git')]).toEqual([false, true, 'Ctrl Shift G']);
    await record('git');
    await press('Backspace');
    expect([keymap.recording, caps('git')]).toEqual([false, '']);
    expect(row('key-git').textContent).toContain('None');
    await record('browser');
    await click($('[data-settings] h3'));
    expect([keymap.recording, isOpen(), caps('browser')]).toEqual([false, true, 'Ctrl Shift B']);
  });

  it('says who has the keys, and Replace takes them', async () => {
    await page('keyboard');
    await record('search');
    await press('`', { code: 'Backquote', ctrlKey: true });
    expect(row('key-search').textContent).toContain('Used by Terminal');
    // The keys that were pressed show, the ones Replace would take; Cancel brings the old ones back.
    expect([caps('search'), caps('terminal')]).toEqual(['Ctrl `', 'Ctrl `']);
    expect(keymap.overrides).toEqual({});
    const action = (text: string) =>
      [...row('key-search').querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === text,
      ) as HTMLElement;
    await click(action('Cancel'));
    expect(row('key-search').textContent).not.toContain('Used by');
    expect(caps('search')).toBe('Ctrl K');
    // What went away hands the focus to the row's keys.
    expect(document.activeElement?.hasAttribute('data-key-recorder')).toBe(true);
    expect(row('key-search').contains(document.activeElement)).toBe(true);
    await record('search');
    await press('`', { code: 'Backquote', ctrlKey: true });
    await click(action('Replace'));
    expect([caps('search'), caps('terminal')]).toEqual(['Ctrl `', '']);
    expect(document.activeElement?.hasAttribute('data-key-recorder')).toBe(true);
    expect(row('key-search').contains(document.activeElement)).toBe(true);
  });

  it('Esc while it asks is Cancel: the window stays open', async () => {
    await page('keyboard');
    await record('search');
    await press('`', { code: 'Backquote', ctrlKey: true });
    expect(row('key-search').textContent).toContain('Used by Terminal');
    const esc = await press('Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(isOpen()).toBe(true);
    expect(row('key-search').textContent).not.toContain('Used by');
    expect([caps('search'), caps('terminal')]).toEqual(['Ctrl K', 'Ctrl `']);
    expect(row('key-search').contains(document.activeElement)).toBe(true);
    // Asked nothing, Esc is the window's again.
    await press('Escape');
    expect(isOpen()).toBe(false);
  });

  it('refuses a bare key and what the system keeps, and goes on recording', async () => {
    await page('keyboard');
    await record('search');
    await press('q', { code: 'KeyQ' });
    expect(row('key-search').textContent).toContain('Needs Ctrl or Alt');
    await press('c', { code: 'KeyC', ctrlKey: true });
    expect(row('key-search').textContent).toContain('Windows keeps this one');
    expect(keymap.recording).toBe(true);
    await press('Escape');
    expect(row('key-search').textContent).not.toContain('Windows keeps');
    expect(caps('search')).toBe('Ctrl K');
  });

  it('Reset brings the defaults back, with an Undo in the window that has the focus', async () => {
    await page('keyboard');
    const button = (text: string) =>
      all('[data-settings-page] button').find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
    expect(button('Reset').disabled).toBe(true);
    await record('search');
    await press('s', { code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(button('Reset').disabled).toBe(false);
    await click(button('Reset'));
    expect(caps('search')).toBe('Ctrl K');
    // Inside the window, where its focus trap lets the keyboard reach it, and nothing in the corner.
    expect($('[data-keys-reset]').textContent).toContain('Shortcuts reset');
    expect(notices.items).toEqual([]);
    expect(focused()).toBe('Undo');
    await click(button('Undo'));
    expect(caps('search')).toBe('Ctrl Shift S');
    expect(all('[data-keys-reset]')).toHaveLength(0);
    expect(focused()).toBe('Reset');
    // The next change ends it.
    await click(button('Reset'));
    expect(all('[data-keys-reset]')).toHaveLength(1);
    await record('search');
    await press('s', { code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(caps('search')).toBe('Ctrl Shift S');
    expect(all('[data-keys-reset]')).toHaveLength(0);
  });

  it('a reset that could not be stored offers no Undo, and says why', async () => {
    await page('keyboard');
    await record('search');
    await press('s', { code: 'KeyS', ctrlKey: true, shiftKey: true });
    core.settingsSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', message: 'disk full' },
    });
    const reset = all('[data-settings-page] button').find((b) => b.textContent?.trim() === 'Reset');
    await click(reset as HTMLElement);
    await settle();
    expect(caps('search')).toBe('Ctrl Shift S');
    expect(all('[data-keys-reset]')).toHaveLength(0);
    expect($('[data-settings-page] [role="alert"]').textContent).toContain('Not saved: disk full');
    expect(focused()).toBe('Reset');
  });

  it('keys that could not be stored go back, and the row says why', async () => {
    await page('keyboard');
    core.settingsSet.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', message: 'disk full' },
    });
    await record('search');
    await press('s', { code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(caps('search')).toBe('Ctrl K');
    expect(row('key-search').textContent).toContain('Not saved: disk full');
  });

  it('recording ends with the window', async () => {
    await page('keyboard');
    await record('search');
    ui.closeSettings();
    await settle();
    expect(keymap.recording).toBe(false);
  });
});

describe('About', () => {
  /** The update's port, each call of it seen; the mocks' answer unless a test gives its own. */
  let port: { [K in 'check' | 'install']: Mock<UpdatesPort[K]> };
  let mocked: UpdatesPort;
  beforeEach(() => {
    mocked = updatesPort();
    port = { check: vi.fn(mocked.check), install: vi.fn(mocked.install) };
    useUpdatesPort({ ...mocked, ...port });
    updates.state = { kind: 'none' };
    updates.newest = false;
    updates.checkFailed = null;
  });
  afterEach(() => useUpdatesPort(mocked));

  /** A build that checks for updates (a release build with the updater's key). */
  const checking = async (run: () => Promise<void>) => {
    const info = app.info;
    app.info = info && { ...info, updateFeed: true };
    try {
      await run();
    } finally {
      app.info = info;
    }
  };

  it('reads the programs each time it opens, and asks for no update without a click', async () => {
    const read = core.programsStatus;
    await page('about');
    await there('[data-program="ok"]');
    expect(row('program-claude').textContent).toContain('2.1.330');
    expect(row('program-glab').textContent).toContain('How to install');
    // A build that does not check has no button, and its switch says why it does nothing.
    expect(all('[data-about-head] button')).toHaveLength(0);
    expect(row('updates-automatic').textContent).toContain('This build does not check for updates');
    expect(row('updates-automatic').querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe(
      'false',
    );
    await click($('[data-section="general"]'));
    await click($('[data-section="about"]'));
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(port.check).not.toHaveBeenCalled();
  });

  it('in a build that checks, one click asks once, and a newer version is Restart to update', async () => {
    await checking(async () => {
      port.check.mockResolvedValueOnce({ status: 'ok', data: { kind: 'available', version: '0.2.0' } });
      port.install.mockResolvedValueOnce({ status: 'ok', data: null });
      await page('about');
      expect(port.check).not.toHaveBeenCalled();
      // The automatic checks are on unless the user turned them off.
      const knob = row('updates-automatic').querySelector('[role="switch"]') as HTMLElement;
      expect(knob.getAttribute('aria-checked')).toBe('true');
      await click($('[data-about-head] button'));
      expect(port.check).toHaveBeenCalledTimes(1);
      expect($('[data-about-head]').textContent).toContain('0.2.0 is available');
      // The button that was pressed is the restart now, with the focus still on it.
      expect($('[data-about-head] button').textContent).toContain('Restart to update');
      expect(focused()).toBe('Restart to update');
      expect(port.install).not.toHaveBeenCalled();
      await click($('[data-about-head] button'));
      expect(port.install).toHaveBeenCalledTimes(1);
      await click(knob);
      expect(core.settingsSet).toHaveBeenCalledWith('updates.automatic', false);
      await click(knob);
    });
  });

  it('says what became of the update, and a failure in words', async () => {
    await checking(async () => {
      await page('about');
      updates.state = { kind: 'downloading', version: '0.2.0', received: 4_500_000, total: 10_000_000 };
      await settle();
      expect($('[data-update]').textContent?.trim()).toBe('Downloading 0.2.0 · 45 %');
      expect(all('[data-about-head] button')).toHaveLength(0);
      updates.state = { kind: 'failed', version: '0.2.0', code: 'readOnly', message: 'x' };
      await settle();
      expect($('[data-update]').dataset.update).toBe('failed');
      expect($('[data-update]').textContent).toContain('Drag it to Applications');
      // Where it runs from keeps it from being replaced: trying again would change nothing.
      expect($('[data-about-head] button').textContent).toContain('Check for updates');
      updates.state = {
        kind: 'failed',
        version: '0.2.0',
        code: 'offline',
        message: 'the connection was reset',
      };
      await settle();
      expect($('[data-update]').textContent).toContain(
        'It could not be downloaded: the connection was reset',
      );
      expect($('[data-about-head] button').textContent).toContain('Try again');
    });
  });

  it('says it is not affiliated whatever the check found (hard constraint 6)', async () => {
    const notice = 'Not affiliated with the AI providers it works with';
    await checking(async () => {
      port.check.mockResolvedValueOnce({ status: 'ok', data: { kind: 'none' } }).mockResolvedValueOnce({
        status: 'error',
        error: { kind: 'unavailable', code: 'offline', message: 'the server took too long' },
      });
      await page('about');
      expect($('[data-about-notice]').textContent).toBe(notice);
      await click($('[data-about-head] button'));
      expect($('[data-update]').textContent?.trim()).toBe('This is the newest version');
      expect($('[data-about-notice]').textContent).toBe(notice);
      // The button stays where it was, and so does the focus.
      expect(focused()).toBe('Check for updates');
      await click($('[data-about-head] button'));
      expect($('[data-update]').textContent?.trim()).toBe('No answer: the server took too long');
      expect($('[data-about-head]').textContent).toContain(notice);
    });
  });

  const claude = (over: Partial<ProgramRow>): ProgramRow => ({
    id: 'claude',
    state: 'ok',
    version: '2.1.331',
    required: '2.1.330',
    path: 'C:/a/claude.exe',
    problem: null,
    page: 'https://code.claude.com/docs/en/setup',
    pane: false,
    ...over,
  });

  it('a Claude Code new enough that the launches cannot start says why, and is not old', async () => {
    const late = 'could not read the version of C:/a/claude.exe: timed out';
    core.programsStatus.mockResolvedValueOnce({
      status: 'ok',
      data: [claude({ state: 'failed', problem: late })],
    });
    await page('about');
    await there('[data-program="failed"]');
    const text = row('program-claude').textContent ?? '';
    expect(text).toContain('2.1.331');
    expect(text).toContain(`Not usable: ${late}`);
    expect(text).not.toContain('needs');
    expect(all('[data-setting-row="program-claude"] button')).toHaveLength(0);
  });

  it('an AI vendor’s page is offered to the system browser only', async () => {
    core.programsStatus.mockResolvedValueOnce({
      status: 'ok',
      data: [claude({ state: 'missing', version: null, path: null })],
    });
    await page('about');
    await there('[data-program="missing"]');
    try {
      await click($('[data-setting-row="program-claude"] button'));
      expect(links.pending).toMatchObject({ url: 'https://code.claude.com/docs/en/setup', pane: false });
    } finally {
      links.cancel();
    }
  });

  it('"Try again" reads the programs again, and the focus stays in the page', async () => {
    core.programsStatus.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'unavailable', code: 'offline', message: 'the environment cannot be read' },
    });
    await page('about');
    await there('[data-row-state="failed"]');
    expect($('[data-settings-group="programs"]').textContent).toContain('the environment cannot be read');
    await click($('[data-row-state="failed"] button'));
    await there('[data-program="ok"]');
    expect(document.activeElement?.getAttribute('data-setting-row')).toBe('program-claude');
  });
});

describe('a list and the thing chosen in it', () => {
  let seen: string[] = [];
  const log = (what: string) => void seen.push(what);
  const THINGS = [
    { id: 'a', name: 'Alpha' },
    { id: 'b', name: 'Beta' },
    { id: 'c', name: 'Gamma' },
  ];
  const tabs = () => all('[role="tab"][data-item]');
  beforeEach(() => void (seen = []));

  it('shows the first, switches with the keys, and goes into the page', async () => {
    show(Things, { log, things: THINGS });
    await settle();
    expect($('[data-detail-head] h3').textContent).toBe('Alpha');
    tabs()[0]?.focus();
    await press('ArrowDown');
    expect($('[data-detail-head] h3').textContent).toBe('Beta');
    await press('End');
    await press('ArrowDown');
    expect(seen).toEqual(['select b', 'select c', 'select a']);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    await press('Enter');
    expect($('[role="tabpanel"]').contains(document.activeElement)).toBe(true);
    await click($('[data-master-add]'));
    expect(seen.at(-1)).toBe('add');
  });

  it('chooses a thing as the mouse’s button goes down, the row that adds on the click', async () => {
    show(Things, { log, things: THINGS });
    await settle();
    const down = () =>
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' });
    tabs()[2]?.dispatchEvent(down());
    await settle();
    expect([$('[data-detail-head] h3').textContent, document.activeElement]).toEqual(['Gamma', tabs()[2]]);
    tabs()[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    expect(seen).toEqual(['select c']);
    $('[data-master-add]').dispatchEvent(down());
    await settle();
    expect(seen).toEqual(['select c']);
  });

  it('renames in place with F2: Enter saves, Esc keeps the old name, what is wrong stands below', async () => {
    show(Things, { log, things: THINGS });
    await settle();
    tabs()[0]?.focus();
    await press('F2');
    const field = () => $('[data-detail-head] input') as HTMLInputElement;
    const type = async (text: string) => {
      field().value = text;
      field().dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    expect(field().value).toBe('Alpha');
    await type('taken');
    field().focus();
    await press('Enter');
    expect($('[data-detail-head] [role="alert"]').textContent).toBe('Taken');
    expect(seen).not.toContain('save taken');
    await type('locked');
    await press('Enter');
    expect($('[data-detail-head] [role="alert"]').textContent).toBe('The disk is full');
    await press('Escape');
    expect($('[data-detail-head] h3').textContent).toBe('Alpha');
    tabs()[0]?.focus();
    await press('F2');
    await type(' Omega ');
    field().focus();
    await press('Enter');
    expect(seen.at(-1)).toBe('save Omega');
    expect($('[data-detail-head] h3').textContent).toBe('Omega');
  });

  it('leaving the field saves; a name that is wrong or was refused keeps the field and says why', async () => {
    show(Things, { log, things: THINGS });
    await settle();
    tabs()[0]?.focus();
    await press('F2');
    const field = () => $('[data-detail-head] input') as HTMLInputElement;
    const type = async (text: string) => {
      field().value = text;
      field().dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    };
    const leave = async () => {
      field().focus();
      field().blur();
      await settle();
    };
    const alert = () => all('[data-detail-head] [role="alert"]').map((el) => el.textContent);
    await type('taken');
    await leave();
    expect([alert(), field().value]).toEqual([['Taken'], 'taken']);
    expect(seen).not.toContain('save taken');
    await type('locked');
    expect(alert()).toEqual([]);
    await leave();
    expect([alert(), field().value, seen.at(-1)]).toEqual([['The disk is full'], 'locked', 'save locked']);
    await type('Omega');
    await leave();
    expect([all('[data-detail-head] input'), $('[data-detail-head] h3').textContent]).toEqual([[], 'Omega']);
  });

  it('a name or a path that is cut shows whole on hover', async () => {
    const long = 'Alpha of the western office team and of the shared libraries';
    measureCuts(() => 70);
    show(Things, { log, things: [{ id: 'a', name: long }] });
    await settle();
    const name = $('[data-detail-head] h3 [data-cut-text]');
    const path = $('[data-detail-head] button [data-cut-text]');
    // The name gives way at its end, the path at its start, where it says least.
    expect([name.dataset.cut, path.dataset.cut]).toEqual(['end', 'start']);
    expect([name.dataset.tip, path.dataset.tip]).toEqual([long, 'C:\\things\\a']);
  });

  it('says what is missing: nothing yet, or why the list could not be read', async () => {
    show(Things, { log, things: [] });
    await settle();
    expect(document.body.textContent).toContain('No thing yet');
    await cleanup();
    show(Things, { log, things: [], failed: 'no disk' });
    await settle();
    expect(document.body.textContent).toContain('Things could not be read');
    expect(document.body.textContent).toContain('no disk');
    const again = all('button').find((b) => b.textContent?.trim() === 'Try again');
    await click(again as HTMLElement);
    expect(seen).toEqual(['retry']);
  });
});
