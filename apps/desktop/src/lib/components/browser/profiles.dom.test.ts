// Browser profiles in the pane, in a DOM: whose sign-ins a tab
// uses, and a page whose profile is gone. The settings of them: components/settings/browser.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Identity } from '$lib/browser/model';
import {
  notConnectedBrowser,
  useBrowserPort,
  type BrowserPort,
  type BrowserProfile,
  type BrowserResult,
} from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { browser, ui } from '$lib/stores';
import IdentityMenu from './IdentityMenu.svelte';
import PageState from './PageState.svelte';

const ok = <T>(data: T): BrowserResult<T> => ({ status: 'ok', data });
const refused = (code: string): BrowserResult<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: 'x' },
});
const PERSONAL: BrowserProfile = {
  id: 'p',
  label: 'Personal',
  color: '#8457c9',
  glyph: 'initial',
  emoji: null,
  letters: null,
  keepData: false,
};
const WORK: BrowserProfile = {
  id: 'w',
  label: 'Work',
  color: '#2f6fd0',
  glyph: 'initial',
  emoji: null,
  letters: null,
  keepData: true,
};

let calls: string[];

const CAPABILITIES = {
  ...{ tabs: true, identities: true, inPrivate: true, localPages: true, capture: true, endsWithApp: true },
  ...{ prompts: true, downloads: true, localWeb: true, devTools: true, smartScreen: true },
  ...{ find: true, zoom: true, cutouts: true, contextMenu: true, localServers: true },
  ...{ runtimeServices: true, trustedInput: false, axTree: false, networkLog: false },
  ...{ responseBodies: false, isolatedWorld: false },
};

const port: BrowserPort = {
  ...notConnectedBrowser,
  available: true,
  status: async () =>
    ok({
      capabilities: CAPABILITIES,
      refusals: [],
      profiles: [PERSONAL, WORK],
      tabs: [],
      prompts: [],
      downloads: [],
      downloadsFolder: null,
      settings: { smartScreen: false, componentUpdates: true, search: 'ask' as const },
      stale: false,
      managed: { blockExternal: false, externalToolsOff: false },
      managedUnknown: false,
    }),
  projectProfiles: async () => ok([]),
  open: async (identity) => {
    calls.push(`open ${'id' in identity ? identity.id : identity.kind}`);
    return refused('browserFailed');
  },
  setChords: async () => ok(null),
};

let mounted: Record<string, unknown>[] = [];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) {
    await new Promise((done) => setTimeout(done));
    flushSync();
  }
};

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
function one(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
}
const text = (selector: string) => all(selector).map((el) => el.textContent?.replace(/\s+/g, ' ').trim());

beforeEach(() => {
  calls = [];
  useBrowserPort(port);
});
afterEach(async () => {
  for (const component of mounted) await unmount(component);
  mounted = [];
  useBrowserPort(notConnectedBrowser);
  document.body.innerHTML = '';
});

describe('the identity of a tab', () => {
  async function chip(identity: Identity): Promise<Page> {
    await browser.refresh();
    const page = browser.page(browser.newTab(null, identity)) as Page;
    mounted.push(mount(IdentityMenu, { target: document.body, props: { page } }));
    await settle();
    return page;
  }
  async function openMenu(): Promise<HTMLElement[]> {
    one('[data-browser-identity]').dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }),
    );
    await settle();
    return all('[data-browser-identities] [role="menuitemradio"]');
  }

  it('is one of the profiles or Private, picked in a menu that only picks', async () => {
    const page = await chip({ kind: 'profile', id: 'w' });
    const button = one('[data-browser-identity]');
    expect([button.dataset.tip, button.textContent?.trim()]).toEqual(['Signed in as', 'Work']);
    expect(one('[data-browser-identity] [data-identity]').style.width).toBe('20px');
    const rows = await openMenu();
    const checked = (row: HTMLElement) => row.getAttribute('aria-checked');
    expect(rows.map((row) => [row.getAttribute('role'), row.textContent?.trim(), checked(row)])).toEqual([
      ['menuitemradio', 'Personal', 'false'],
      ['menuitemradio', 'Work', 'true'],
      ['menuitemradio', 'Private', 'false'],
    ]);
    // One check, on the one it has; no boxes.
    expect(rows.map((row) => row.querySelectorAll('svg.lucide-check').length)).toEqual([0, 1, 0]);
    // In the menu's place for a mark.
    expect(all('[data-browser-identities] [data-identity]').map((mark) => mark.style.width)).toEqual([
      '20px',
      '20px',
    ]);
    expect(all('[role="menuitemcheckbox"]')).toEqual([]);
    // The one it has is no pick.
    rows[1]?.click();
    await settle();
    expect(page.identity).toEqual({ kind: 'profile', id: 'w' });
    (await openMenu())[0]?.click();
    await settle();
    expect([page.identity, page.picked]).toEqual([{ kind: 'profile', id: 'p' }, true]);
    expect((await openMenu()).map((row) => row.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(calls).toEqual([]);
  });

  it('opens the settings at the profiles', async () => {
    await chip({ kind: 'private' });
    await openMenu();
    all('[data-browser-identities] [role="menuitem"]').at(-1)?.click();
    await settle();
    expect([ui.settings.open, ui.settings.section, ui.settings.focus]).toEqual([
      true,
      'browserProfiles',
      null,
    ]);
    ui.closeSettings();
  });
});

describe('a page whose profile is gone', () => {
  async function state(page: Page): Promise<void> {
    await browser.refresh();
    mounted.push(mount(PageState, { target: document.body, props: { page } }));
    await settle();
  }
  function made(id: string, set: (page: Page) => void): Page {
    const page = new Page('browser:x', { kind: 'profile', id }, null);
    page.last = 'https://example.org/';
    set(page);
    return page;
  }

  it('offers nothing that would open it as that profile again', async () => {
    await state(made('gone', (p) => (p.error = { code: 'profileGone', message: 'x' })));
    expect(text('[data-browser-state]')).toEqual(['This profile was removed']);
    expect(all('[data-browser-state] button')).toEqual([]);
    await unmount(mounted.pop() as Record<string, unknown>);
    await state(made('gone', (p) => (p.ended = 'host')));
    expect([text('[data-browser-state]'), all('[data-browser-state] button')]).toEqual([
      ['This page was closed'],
      [],
    ]);
    await unmount(mounted.pop() as Record<string, unknown>);
    // A profile that is there opens again.
    await state(made('w', (p) => (p.ended = 'host')));
    expect(text('[data-browser-state] button')).toEqual(['Open again']);
  });
});
