// The pane's face: the address field by its keys, the
// four answers of a question and its 500 ms, the words of every state, whose sign-ins, and More on a
// blank tab. No state, strip or menu offers another account (hard constraint 5).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { escInView, paneHasKeys, type BrowserStatus, type Prompt, type TabInfo } from '$lib/browser/model';
import { ipcBrowser, notConnectedBrowser, useBrowserPort, type BrowserProfile } from '$lib/browser/port';
import { Page } from '$lib/browser/store.svelte';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import { LATE_MS } from '@monolith/design-system/LoadingState.svelte';
import { en } from '$lib/i18n/en';
import { browser } from '$lib/stores';
import AddressField from './AddressField.svelte';
import AskStrip from './AskStrip.svelte';
import DownloadStrip from './DownloadStrip.svelte';
import IdentityMenu from './IdentityMenu.svelte';
import MoreMenu from './MoreMenu.svelte';
import PageState from './PageState.svelte';
import SitePopover from './SitePopover.svelte';

const PROFILES: BrowserProfile[] = [
  {
    id: 'b1',
    label: 'Personal',
    color: '#8457c9',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: false,
  },
  {
    id: 'b2',
    label: 'Work',
    color: '#2f6fd0',
    glyph: 'initial',
    emoji: null,
    letters: null,
    keepData: false,
  },
];

function status(more: Partial<BrowserStatus> = {}): BrowserStatus {
  return {
    capabilities: {
      tabs: true,
      identities: true,
      inPrivate: true,
      localPages: true,
      capture: true,
      endsWithApp: true,
      prompts: true,
      downloads: true,
      localWeb: true,
      devTools: true,
      smartScreen: true,
      runtimeServices: true,
      find: true,
      zoom: true,
      cutouts: true,
      contextMenu: true,
      localServers: false,
      trustedInput: false,
      axTree: false,
      networkLog: false,
      responseBodies: false,
      isolatedWorld: false,
    },
    refusals: [],
    profiles: PROFILES,
    tabs: [],
    prompts: [],
    downloads: [],
    downloadsFolder: null,
    settings: { smartScreen: false, componentUpdates: true, search: 'ask' },
    stale: false,
    managed: { blockExternal: false, externalToolsOff: false },
    managedUnknown: false,
    ...more,
  };
}

/** A click the user made: the gate of a strip takes only those. */
async function userClick(el: HTMLElement): Promise<void> {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  Object.defineProperty(event, 'isTrusted', { get: () => true });
  el.dispatchEvent(event);
  await settle();
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The strip's yes takes clicks: 500 ms after it came, later on a busy machine. */
async function settled(): Promise<void> {
  await wait(510);
  for (let i = 0; i < 100 && ($('[data-answer="accept"]') as HTMLButtonElement).disabled; i++) await wait(20);
}
const text = (el: Element | null) => el?.textContent?.replace(/\s+/gu, ' ').trim() ?? '';

/** A page of tab 7 at `url`, there. */
const tabInfo = (url: string): TabInfo => ({
  id: 7,
  identity: { kind: 'private' },
  opener: null,
  local: false,
  web: [],
  url,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  crashed: false,
  zoom: 100,
  ready: true,
  document: 1,
});

beforeEach(() => {
  useBrowserPort({ ...notConnectedBrowser, available: true });
  browser.status = status();
});

afterEach(async () => {
  await cleanup();
  browser.status = null;
  browser.pages.clear();
  useBrowserPort(ipcBrowser);
  vi.restoreAllMocks();
});

describe('a question of a page', { timeout: 20_000 }, () => {
  const feature: Prompt = {
    id: 1,
    tab: 7,
    ask: { kind: 'feature', feature: 'camera', origin: 'http://localhost:5173' },
  };

  it('names the site and what it wants', () => {
    show(AskStrip, { prompt: feature });
    expect(text($('[data-browser-prompt="feature"]'))).toContain('localhost:5173 wants to use your camera');
  });

  it('takes a "yes" only after 500 ms, and only from the user', async () => {
    const answer = vi.spyOn(browser, 'answer').mockResolvedValue();
    show(AskStrip, { prompt: feature });
    const allow = $('[data-answer="accept"]') as HTMLButtonElement;
    expect(allow.disabled).toBe(true);
    await settled();
    expect(allow.disabled).toBe(false);
    // A click that a page or a script makes is none.
    allow.click();
    await settle();
    expect(answer).not.toHaveBeenCalled();
    await userClick(allow);
    expect(answer.mock.calls.map(([, a]) => a)).toEqual([{ kind: 'accept', text: null }]);
  });

  it('maps Block and Allow, with Remember, to the four answers', async () => {
    const answer = vi.spyOn(browser, 'answer').mockResolvedValue();
    const answers = async (remember: boolean, which: 'refuse' | 'accept') => {
      show(AskStrip, { prompt: feature });
      if (remember) await click('[role="checkbox"]');
      await settled();
      await userClick($(`[data-answer="${which}"]`));
      await cleanup();
      return answer.mock.calls.at(-1)?.[1];
    };
    expect(await answers(false, 'refuse')).toEqual({ kind: 'refuse' });
    expect(await answers(true, 'refuse')).toEqual({ kind: 'remember', allow: false });
    expect(await answers(false, 'accept')).toEqual({ kind: 'accept', text: null });
    expect(await answers(true, 'accept')).toEqual({ kind: 'remember', allow: true });
  });

  it('answers Enter and Esc outside its buttons with nothing', async () => {
    const answer = vi.spyOn(browser, 'answer').mockResolvedValue();
    show(AskStrip, { prompt: feature });
    await settled();
    $('[data-browser-prompt="feature"]').focus();
    await press('Enter');
    await press('Escape');
    expect(answer).not.toHaveBeenCalled();
  });

  it('quotes the words of a page, and an alert has no Cancel', () => {
    show(AskStrip, {
      prompt: {
        id: 2,
        tab: 7,
        ask: { kind: 'dialog', dialog: 'alert', message: 'Saved.', defaultText: '', host: 'x.test' },
      },
    });
    expect(text($('[data-page-words]'))).toBe('Saved.');
    expect(all('[data-answer]').map((b) => b.dataset.answer)).toEqual(['refuseAll', 'accept']);
  });

  it('sends what is typed in a prompt with Enter, once it settled', async () => {
    const answer = vi.spyOn(browser, 'answer').mockResolvedValue();
    show(AskStrip, {
      prompt: {
        id: 3,
        tab: 7,
        ask: { kind: 'dialog', dialog: 'prompt', message: 'Name?', defaultText: 'conpty', host: null },
      },
    });
    expect(text($('[data-browser-prompt="prompt"]'))).toContain('The page says');
    await settled();
    const input = $('[data-browser-prompt="prompt"] input') as HTMLInputElement;
    // The field follows the question it answers, among its words, not the buttons at the end.
    expect(input.closest('[id$="-text"]')?.querySelector('[data-page-words]')).not.toBeNull();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(enter, 'isTrusted', { get: () => true });
    input.dispatchEvent(enter);
    await settle();
    expect(answer.mock.calls.map(([, a]) => a)).toEqual([{ kind: 'accept', text: 'conpty' }]);
  });

  it('says that a download can run a program, and saves it only "anyway"', () => {
    show(AskStrip, {
      prompt: {
        id: 4,
        tab: 7,
        ask: {
          kind: 'download',
          fileName: 'setup.exe',
          host: 'localhost:5173',
          size: 18 * 1024 * 1024,
          runs: true,
        },
      },
    });
    expect(text($('[data-browser-prompt="download"]'))).toContain('setup.exe 18 MB from localhost:5173');
    expect(all('[data-answer]').map((b) => text(b))).toEqual(['Save anyway', 'Cancel']);
  });
});

describe('what the slot says without a page', () => {
  function stateOf(change: (page: Page) => void): string {
    const page = new Page('browser:1', { kind: 'private' }, null);
    page.last = 'http://localhost:3000/';
    change(page);
    show(PageState, { page });
    const shown = text(document.querySelector('[data-browser-state]'));
    return shown;
  }

  it('has a sentence for every way a page is gone, and offers no account', async () => {
    const words: string[] = [];
    for (const error of ['refused', 'timeout', 'notFound', 'other', 'disconnected', 'certificate'] as const) {
      words.push(
        stateOf((p) => {
          p.tab = 7;
          p.info = {
            id: 7,
            identity: { kind: 'private' },
            opener: null,
            local: false,
            web: [],
            url: 'http://localhost:3000/',
            title: '',
            loading: false,
            canGoBack: false,
            canGoForward: false,
            error,
            crashed: false,
            zoom: 100,
            ready: true,
            document: 1,
          };
        }),
      );
      await cleanup();
    }
    expect(words).toEqual([
      'localhost:3000 did not answer Reload',
      'localhost:3000 took too long to answer Reload',
      'localhost:3000 was not found Reload',
      'localhost:3000 did not open Reload',
      'There is no connection Reload',
      'localhost:3000 has no valid certificate Reload',
    ]);
    for (const shown of words) expect(shown).not.toMatch(/account|profile/iu);
  });

  it('says why the browser does not start, every reason on a line, and offers to try again', () => {
    browser.status = status({ refusals: ['one reason', 'another reason'] });
    const shown = stateOf((p) => (p.error = { code: 'browserGuard', message: 'x' }));
    expect(shown).toMatch(/^The browser cannot start .* Try again$/u);
    expect(all('[data-browser-reasons] > span').map((r) => text(r))).toEqual([
      'one reason',
      'another reason',
    ]);
  });

  it('keeps an AI vendor out, and offers the system browser', () => {
    const shown = stateOf((p) => (p.error = { code: 'blockedVendor', message: 'x' }));
    expect(shown).toBe(
      'localhost:3000 does not open here AI vendor sites stay closed in this browser. Open in system browser',
    );
  });

  it('says that twelve pages are open, that the browser stopped, and that it did not answer', async () => {
    expect(stateOf((p) => (p.error = { code: 'tabLimit', message: 'x' }))).toBe(
      'Twelve pages are open Close one first. Try again',
    );
    await cleanup();
    expect(stateOf((p) => (p.ended = 'browserEnded'))).toBe('The browser of Private stopped Open again');
    await cleanup();
    browser.statusFailed = true;
    expect(stateOf((p) => (p.last = null))).toBe('The browser did not answer Try again');
    browser.statusFailed = false;
  });

  it('shows nothing on a blank tab, and a starting one with the spinner that waits a moment', async () => {
    expect(stateOf((p) => (p.last = null))).toBe('');
    await cleanup();
    stateOf((p) => (p.busy = true));
    // LoadingState's own wait is the only one: it is there at once, seen after LATE_MS.
    const loading = $('[data-state-view="loading"]');
    expect(text(loading)).toBe('Starting the browser');
    expect(loading.getAttribute('style')).toContain(`--late: ${LATE_MS}ms`);
  });

  it('has a word for every code of the core', () => {
    const codes = ['runtimeMissing', 'folderInUse', 'folder', 'notTied', 'tampered', 'timeout', 'stopped'];
    for (const code of codes) expect(en[`browser.error.${code}` as keyof typeof en], code).toBeTruthy();
  });
});

describe('whose sign-ins', () => {
  it('lists the profiles, then Private, then the way to manage them; never an account', async () => {
    const page = new Page('browser:1', { kind: 'profile', id: 'b2' }, null);
    show(IdentityMenu, { page });
    expect(text($('[data-browser-identity]'))).toBe('Work');
    await click('[data-browser-identity]');
    expect(all('[role="menuitemradio"]').map((r) => text(r))).toEqual(['Personal', 'Work', 'Private']);
    expect($('[role="menuitemradio"][aria-checked="true"]').textContent).toContain('Work');
    expect(all('[role="menuitem"]').map((r) => text(r))).toEqual(['Manage profiles']);
    expect(text($('[data-browser-identities]'))).not.toMatch(/account/iu);
  });

  it('opens the page again as the one picked', async () => {
    const pick = vi.spyOn(browser, 'setIdentity').mockResolvedValue();
    const page = new Page('browser:1', { kind: 'profile', id: 'b2' }, null);
    show(IdentityMenu, { page });
    await click('[data-browser-identity]');
    await click(all('[role="menuitemradio"]')[0] as HTMLElement);
    expect(pick.mock.calls).toEqual([['browser:1', { kind: 'profile', id: 'b1' }]]);
  });
});

describe('More', () => {
  it('is all off on a blank tab', async () => {
    show(MoreMenu, { page: new Page('browser:1', { kind: 'private' }, null) });
    await click('[data-browser-menu]');
    const rows = all('[data-browser-more] [role="menuitem"]');
    expect(rows.map((r) => text(r).replace(/ (Ctrl F|F12)$/u, ''))).toEqual([
      'Find in page',
      'Zoom 100%',
      'Copy address',
      'Open in system browser',
      'Developer tools',
    ]);
    expect(rows.every((r) => r.hasAttribute('data-disabled'))).toBe(true);
  });
});

describe('the address', () => {
  let page: Page;
  let go: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    page = new Page('browser:1', { kind: 'private' }, null);
    browser.pages.set(page.id, page);
    go = vi.spyOn(browser, 'go').mockResolvedValue();
    show(AddressField, { page, visible: true });
    await settle();
  });

  const field = () => $('[data-browser-address]') as HTMLInputElement;
  async function type(words: string): Promise<void> {
    field().focus();
    field().value = words;
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }

  it('goes where an address says, and the page takes the keys then', async () => {
    await type('localhost:5173');
    await press('Enter');
    expect(go.mock.calls).toEqual([['browser:1', 'localhost:5173', { focus: true }]]);
  });

  it('sends no words before an engine is picked: Enter highlights the first one', async () => {
    await type('svelte runes');
    expect(all('[data-browser-list] [data-pick-row]').map((r) => text(r))).toEqual([
      'DuckDuckGo',
      'Google',
      'Bing',
    ]);
    await press('Enter');
    expect(go).not.toHaveBeenCalled();
    expect(text($('[data-pick-row][aria-selected="true"]'))).toBe('DuckDuckGo');
    await press('ArrowDown');
    expect(text($('[data-pick-row][aria-selected="true"]'))).toBe('Google');
    const pick = vi.spyOn(browser, 'searchWith').mockResolvedValue();
    await press('Enter');
    expect(pick.mock.calls).toEqual([['browser:1', 'google', 'svelte runes']]);
  });

  it('shows the site’s mark only beside the page’s own address', async () => {
    page.tab = 7;
    page.info = tabInfo('http://localhost:3000/issues');
    // A new tab starts in the field; at rest it shows the page.
    field().blur();
    await settle();
    expect($('[data-browser-site]').dataset.browserSite).toBe('loopback');
    // Typed and left, or refused: the field names another site than the page under it.
    page.draft = 'claude.ai';
    await settle();
    expect(document.querySelector('[data-browser-site]')).toBeNull();
    expect(field().value).toBe('claude.ai');
    page.draft = null;
    await settle();
    expect($('[data-browser-site]').dataset.browserSite).toBe('loopback');
  });

  it('closes the list with Esc, and puts the address back with the next one', async () => {
    await type('svelte runes');
    const drop = vi.spyOn(browser, 'drop');
    const first = await press('Escape');
    expect(document.querySelector('[data-browser-list]')).toBeNull();
    expect(page.draft).toBe('svelte runes');
    // Every Esc of the browser's view is its own.
    expect(first.defaultPrevented).toBe(true);
    await press('Escape');
    expect(drop).toHaveBeenCalledWith('browser:1');
    expect(document.activeElement).not.toBe(field());
  });
});

describe('what is known of the site (2.3)', () => {
  function popover(url: string, change: (page: Page) => void = () => {}): void {
    const page = new Page('browser:1', { kind: 'private' }, null);
    page.tab = 7;
    page.info = tabInfo(url);
    change(page);
    show(SitePopover, { page, open: true, anchor: null, opener: null });
  }
  const head = () => $('[data-browser-site-popover] svg');

  it('warns of a plain connection in the tone of the field’s mark', async () => {
    popover('http://plain.example.org/path');
    await settle();
    expect(text($('[data-browser-site-title]'))).toBe('plain.example.org');
    expect(text($('[data-browser-site-state]'))).toBe('Not encrypted');
    expect(head().classList.contains('text-attention')).toBe(true);
  });

  it('names the host of a refusal only when it is another than the page’s, whatever its port', async () => {
    popover('http://localhost:8765/hostile', (p) => {
      p.blocked = [
        { what: 'newWindow', reason: 'newWindow', host: 'localhost', count: 3 },
        { what: 'frame', reason: 'vendor', host: 'claude.ai', count: 1 },
      ];
    });
    await settle();
    const [own, other] = all('[data-browser-refused]').map(text);
    expect(own).toBe('Pop-up window');
    expect(other).toMatch(/^Embedded page\s*claude\.ai$/u);
  });

  it('names each Forget by what it forgets, as Settings › Browser does', async () => {
    useBrowserPort({
      ...notConnectedBrowser,
      available: true,
      sites: async () => ({
        status: 'ok',
        data: [
          { origin: 'http://localhost:5173', feature: 'camera', allow: true },
          { origin: 'http://localhost:5173', feature: 'microphone', allow: true },
          { origin: 'http://localhost:5173', feature: 'location', allow: false },
        ],
      }),
    });
    popover('http://localhost:5173/sessions');
    await settle();
    const forgets = all('[data-browser-site-row] button');
    expect(forgets.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Forget: Camera, localhost:5173',
      'Forget: Microphone, localhost:5173',
      'Forget: Location, localhost:5173',
    ]);
    // What it shows on hover stays the one word.
    expect(forgets.map((b) => b.dataset.tip)).toEqual(['Forget', 'Forget', 'Forget']);
  });

  it('says nothing of a connection where nothing has arrived', async () => {
    // Refused on its way from a blank tab: only what was blocked is known.
    popover('about:blank', (p) => {
      p.fresh = true;
      p.last = 'https://example.org/';
      p.blocked = [{ what: 'navigation', reason: 'vendor', host: 'claude.ai', count: 1 }];
    });
    await settle();
    expect(text($('[data-browser-site-title]'))).toBe('example.org');
    expect(document.querySelector('[data-browser-site-state]')).toBeNull();
    expect(text($('[data-browser-site-popover]'))).not.toMatch(/encrypted/iu);
    expect(head().classList.contains('text-attention')).toBe(false);
  });
});

describe('downloads (2.6)', () => {
  it('name their buttons by the file, as several stand together', async () => {
    browser.status = status({ downloadsFolder: 'C:\\Users\\<user>\\Downloads' });
    const of = (id: number, state: 'running' | 'done' | 'failed') => ({
      id,
      tab: 7,
      fileName: `trace-${id}.zip`,
      received: 1,
      total: 2,
      state,
    });
    for (const download of [of(1, 'running'), of(2, 'done'), of(3, 'failed')])
      show(DownloadStrip, { download });
    await settle();
    const named = all('[data-browser-download] button').map((b) => [
      b.getAttribute('aria-label'),
      b.dataset.tip ?? text(b),
    ]);
    // A cross that closes has no tooltip.
    expect(named).toEqual([
      ['Cancel: trace-1.zip', 'Cancel'],
      ['Show in folder: trace-2.zip', 'Show in folder'],
      ['Close: trace-2.zip', ''],
      ['Close: trace-3.zip', ''],
    ]);
  });
});

describe('the keys of the pane beside a chat (2.12)', () => {
  it('are the pane’s from the page or its own column only', () => {
    const view = document.body.appendChild(document.createElement('div'));
    view.dataset.browserView = 'browser:1';
    const own = view.appendChild(document.createElement('input'));
    const chat = document.body.appendChild(document.createElement('textarea'));
    chat.focus();
    expect(paneHasKeys(false, false)).toBe(true);
    expect(paneHasKeys(true, false)).toBe(false);
    expect(paneHasKeys(true, true)).toBe(true);
    own.focus();
    expect(paneHasKeys(true, false)).toBe(true);
  });

  it('stop a loading page with Esc only from its own view, or from nowhere', () => {
    const view = document.body.appendChild(document.createElement('div'));
    view.dataset.browserView = 'browser:1';
    const field = view.appendChild(document.createElement('input'));
    const other = document.body.appendChild(document.createElement('div'));
    other.dataset.browserView = 'browser:2';
    const there = other.appendChild(document.createElement('input'));
    const side = document.body.appendChild(document.createElement('button'));
    // After a go from the address nothing has the focus.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    expect(escInView('browser:1')).toBe(true);
    field.focus();
    expect(escInView('browser:1')).toBe(true);
    there.focus();
    expect(escInView('browser:1')).toBe(false);
    // A row of the side bar, a tab: the Esc is theirs.
    side.focus();
    expect(escInView('browser:1')).toBe(false);
  });
});
