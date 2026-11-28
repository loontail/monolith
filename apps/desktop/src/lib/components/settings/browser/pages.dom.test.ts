// Settings › Browser and Settings › Browser profiles in a DOM:
// what each row says, what a click changes and what it does not, what could not be done said
// under its row, and every state of a card.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  notConnectedBrowser,
  useBrowserPort,
  type BrowserPort,
  type BrowserProfile,
  type BrowserResult,
  type BrowserSettings,
  type SiteRule,
} from '$lib/browser/port';
import { $, all, cleanup, click, press, settle, show, trusted } from '$lib/components/ui/dom';
import { MARK_GLYPHS, RING_COLORS } from '$lib/identity';
import { browser, notices } from '$lib/stores';
import { light } from '../focus';
import BrowserPage from './BrowserPage.svelte';
import ProfilesPage from './ProfilesPage.svelte';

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
  keepData: false,
};
const WORK: BrowserProfile = { id: 'w', label: 'Work', color: '#2f6fd0', glyph: 'initial', keepData: true };

let profiles: BrowserProfile[] | null;
let sites: Record<string, SiteRule[] | null>;
let settings: BrowserSettings;
let stale: boolean;
let calls: string[];
/** What the core answers to a change. */
let wrong: string | null;
/** The status cannot be read. */
let unread: boolean;
/** The core removes a profile, but another program holds a file of its folder. */
let held: boolean;
/** Answers to the status that wait for the test, while it holds them. */
let waiting: (() => void)[] | null;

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
  status: async () => {
    if (waiting) await new Promise<void>((done) => waiting?.push(done));
    return unread
      ? refused('browserFailed')
      : ok({
          capabilities: CAPABILITIES,
          refusals: [],
          profiles: profiles && [...profiles],
          tabs: [],
          prompts: [],
          downloads: [],
          downloadsFolder: null,
          settings: { ...settings },
          stale,
          managed: { blockExternal: false, externalToolsOff: false },
          managedUnknown: false,
        });
  },
  projectProfiles: async () => ok([]),
  setSettings: async (next) => {
    calls.push(`settings ${JSON.stringify(next)}`);
    if (wrong) return refused(wrong);
    settings = { ...next };
    return ok(null);
  },
  createProfile: async (label, color, glyph) => {
    calls.push(`create ${label} ${color} ${glyph}`);
    if (wrong) return refused(wrong);
    const made = { id: 'n', label, color, glyph, keepData: false };
    profiles = [...(profiles ?? []), made];
    return ok(made);
  },
  updateProfile: async (id, change) => {
    calls.push(`update ${id} ${JSON.stringify(change)}`);
    if (wrong) return refused(wrong);
    profiles = (profiles ?? []).map((p) => (p.id === id ? { ...p, ...(change as Partial<typeof p>) } : p));
    return ok(null);
  },
  reorderProfiles: async (ids) => {
    calls.push(`order ${ids.join()}`);
    if (wrong) return refused(wrong);
    profiles = [...(profiles ?? [])].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return ok(null);
  },
  removeProfile: async (id) => {
    calls.push(`remove ${id}`);
    if (wrong) return refused(wrong);
    profiles = (profiles ?? []).filter((p) => p.id !== id);
    return held ? refused('browserNotCleared') : ok(null);
  },
  clearData: async (identity) => {
    calls.push(`clear ${'id' in identity ? identity.id : identity.kind}`);
    return wrong ? refused(wrong) : ok(null);
  },
  sites: async (identity) => {
    if (waiting) await new Promise<void>((done) => waiting?.push(done));
    const list = sites['id' in identity ? String(identity.id) : identity.kind];
    return list === null ? refused('browserFailed') : ok(list ?? []);
  },
  forgetSite: async (identity, origin) => {
    const id = 'id' in identity ? String(identity.id) : identity.kind;
    calls.push(`forget ${id} ${origin}`);
    if (wrong) return refused(wrong);
    sites[id] = (sites[id] ?? []).filter((rule) => rule.origin !== origin);
    return ok(null);
  },
};

async function page(component: typeof BrowserPage | typeof ProfilesPage): Promise<void> {
  show(component, {});
  await settle();
  await settle();
}

const text = (selector: string) => all(selector).map((el) => el.textContent?.replace(/\s+/gu, ' ').trim());
const checked = () => all('[role="switch"]').map((s) => s.getAttribute('aria-checked'));
/** Lets the answers that wait come; `hold`: the next ones wait again. */
async function answer(hold = false): Promise<void> {
  const now = waiting ?? [];
  waiting = hold ? [] : null;
  for (const done of now) done();
  await settle();
}
/** A while longer than a spinner or a skeleton waits before it shows. */
const late = () => new Promise((done) => setTimeout(done, 200));
/** A row's menu, and one of its items. */
async function pick(id: string, item: string): Promise<void> {
  await click(`[data-profile-menu="${id}"]`);
  const row = all('[role="menuitem"]').find((el) => el.textContent?.trim().startsWith(item));
  if (!row) throw new Error(`no ${item} in the menu`);
  row.click();
  await settle();
}
async function type(value: string): Promise<void> {
  const field = $('[data-profile-form] input') as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
async function submit(): Promise<void> {
  $('[data-profile-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}
const dialogButton = (name: string) =>
  all('[role="alertdialog"] button').find((b) => b.textContent?.trim() === name) as HTMLElement;

beforeEach(async () => {
  profiles = [PERSONAL, WORK];
  sites = {};
  settings = { smartScreen: false, componentUpdates: true, search: 'ask' };
  stale = false;
  calls = [];
  wrong = null;
  unread = false;
  held = false;
  waiting = null;
  useBrowserPort(port);
  browser.status = null;
  browser.lastChoice = null;
  await browser.refresh();
});
afterEach(async () => {
  await answer();
  waiting = null;
  await cleanup();
  for (const notice of notices.items) notices.dismiss(notice.id);
  useBrowserPort(notConnectedBrowser);
});

describe('Settings › Browser profiles', () => {
  it('lists them in their order; the first is the default, and says so unless that is its name', async () => {
    await page(ProfilesPage);
    expect($('[data-settings-page] h3').textContent).toBe('Browser profiles');
    expect(text('[data-settings-group="browserProfiles"] > div > span')).toEqual(['Stay signed in']);
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p', 'w']);
    expect(text('[data-profile-row]')).toEqual(['Personal Default', 'Work']);
    expect(all('[data-profile-row] [data-identity]').map((mark) => mark.style.width)).toEqual([
      '24px',
      '24px',
    ]);
    expect(all('[role="switch"]').map((s) => [s.getAttribute('aria-label'), s.dataset.tip])).toEqual([
      ['Stay signed in: Personal', 'Other programs of this Windows account can read kept sign-ins'],
      ['Stay signed in: Work', 'Other programs of this Windows account can read kept sign-ins'],
    ]);
    expect(checked()).toEqual(['false', 'true']);
    expect(text('[data-profile-add]')).toEqual(['Add profile']);
    profiles = [{ ...PERSONAL, label: 'default' }];
    await browser.refreshProfiles();
    await settle();
    expect(text('[data-profile-row]')).toEqual(['default']);
    // Alone there is nothing to move it among.
    expect(all('[data-profile-handle]')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('keeps sign-ins by a click on the switch, and says under the row why it could not', async () => {
    await page(ProfilesPage);
    await click('[data-profile-keep="p"]');
    expect(calls.splice(0)).toEqual(['update p {"keepData":true}']);
    expect(checked()).toEqual(['true', 'true']);
    wrong = 'browserFolderInUse';
    await click('[data-profile-keep="w"]');
    expect(checked()).toEqual(['true', 'true']);
    expect(text('[data-profile-row="w"] [role="alert"]')).toEqual([
      'Another program holds the folder of this profile',
    ]);
    // Said there, not in the corner; the next change takes it away.
    expect(all('[data-overlay="notice"]')).toEqual([]);
    wrong = null;
    await click('[data-profile-keep="w"]');
    expect(all('[data-profile-row="w"] [role="alert"]')).toEqual([]);
  });

  it('edits a row in its place; Escape is the form’s alone', async () => {
    await page(ProfilesPage);
    let heard = 0;
    const listen = (event: KeyboardEvent) => (heard += event.key === 'Escape' ? 1 : 0);
    document.addEventListener('keydown', listen);
    await pick('w', 'Edit');
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p']);
    const field = $('[data-profile-form] input') as HTMLInputElement;
    expect([field.value, field.getAttribute('aria-label'), document.activeElement]).toEqual([
      'Work',
      'Name',
      field,
    ]);
    const colors = all('[data-profile-form] [data-profile-colors] [role="radio"]');
    expect(colors.map((c) => c.getAttribute('aria-label'))).toEqual([
      ...['Violet', 'Blue', 'Teal', 'Magenta'],
      ...['Indigo', 'Steel', 'Rust', 'Olive'],
    ]);
    expect(colors.findIndex((c) => c.getAttribute('aria-checked') === 'true')).toBe(
      RING_COLORS.indexOf(WORK.color),
    );
    // Its icon: the letter first, each drawn as the profile would show it.
    const signs = all('[data-profile-form] [data-glyph-tiles] [role="radio"]');
    expect(signs.map((s) => s.dataset.glyphTile)).toEqual([...MARK_GLYPHS]);
    expect(signs.slice(0, 3).map((s) => s.getAttribute('aria-label'))).toEqual([
      'First letter',
      'Person',
      'Home',
    ]);
    expect(
      signs.filter((s) => s.getAttribute('aria-checked') === 'true').map((s) => s.dataset.glyphTile),
    ).toEqual(['initial']);
    expect(signs[0]?.querySelector('[data-identity]')?.getAttribute('data-letters')).toBe('W');
    expect(signs[8]?.querySelector('[data-identity]')?.getAttribute('data-glyph')).toBe('rocket');
    await type('Other');
    await press('Escape');
    document.removeEventListener('keydown', listen);
    expect([all('[data-profile-form]').length, heard, calls]).toEqual([0, 0, []]);
    expect(text('[data-profile-row]')[1]).toBe('Work');
    expect(document.activeElement).toBe($('[data-profile-menu="w"]'));

    await pick('w', 'Edit');
    await type('Job');
    all('[data-profile-form] [data-profile-colors] [role="radio"]')[3]?.click();
    await click('[data-profile-form] [data-glyph-tile="briefcase"]');
    expect($('[data-profile-form] > div:first-child [data-identity]').getAttribute('data-glyph')).toBe(
      'briefcase',
    );
    await submit();
    expect(calls).toEqual([`update w {"label":"Job","color":"${RING_COLORS[3]}","glyph":"briefcase"}`]);
    expect(text('[data-profile-row]')[1]).toBe('Job');
    expect($('[data-profile-row="w"] [data-identity]').getAttribute('data-glyph')).toBe('briefcase');
  });

  it('makes one at the foot, in the first free colour, and says what is wrong with its name', async () => {
    await page(ProfilesPage);
    await click('[data-profile-add]');
    expect(all('[data-profile-add]')).toEqual([]);
    // Without a name there is nothing to save.
    expect(($('[data-profile-form] [type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await type('  ');
    await submit();
    expect(calls).toEqual([]);
    wrong = 'profileLabelTaken';
    await type('work');
    await submit();
    expect(calls).toEqual([`create work ${RING_COLORS[2]} initial`]);
    expect(text('[data-profile-form] [role="alert"]')).toEqual(['Another profile has this name']);
    expect($('[data-profile-form] input').getAttribute('aria-invalid')).toBe('true');
    wrong = null;
    await type('Open source');
    expect(all('[data-profile-form] [role="alert"]')).toEqual([]);
    await submit();
    expect(text('[data-profile-row]')[2]).toBe('Open source');
    expect(all('[data-profile-form]')).toEqual([]);
    expect(document.activeElement).toBe($('[data-profile-menu="n"]'));
  });

  it('closes a form whose profile went in another window', async () => {
    await page(ProfilesPage);
    await pick('w', 'Edit');
    profiles = [PERSONAL];
    await browser.refreshProfiles();
    await settle();
    expect(all('[data-profile-form]')).toEqual([]);
    expect(all('[data-profile-row]')).toHaveLength(1);
  });

  it('moves a row with the arrows, and the focus with it', async () => {
    await page(ProfilesPage);
    $('[data-profile-handle="p"]').focus();
    expect((await press('ArrowUp')).defaultPrevented).toBe(true);
    expect(calls).toEqual([]);
    await press('ArrowDown');
    expect(calls).toEqual(['order w,p']);
    expect(text('[data-profile-row]')).toEqual(['Work Default', 'Personal']);
    expect((document.activeElement as HTMLElement).dataset.profileHandle).toBe('p');
    // Refused: back where it was, and why under the row; the focus came back with it.
    wrong = 'profileGone';
    await press('ArrowUp');
    expect(text('[data-profile-row]')).toEqual(['Work Default', 'Personal This profile was removed']);
    expect((document.activeElement as HTMLElement).dataset.profileHandle).toBe('p');
  });

  it('asks before anything is deleted, and the last one stays', async () => {
    await page(ProfilesPage);
    for (const [item, title, yes] of [
      ['Clear data…', 'Clear Work’s data?', 'Clear data'],
      ['Remove…', 'Remove Work?', 'Remove'],
    ] as const) {
      await pick('w', item);
      expect(text('[role="alertdialog"] [role="heading"]')).toEqual([title]);
      expect(text('[role="alertdialog"] p')).toEqual([
        'Its pages close. Sign-ins, storage and site answers are deleted.',
      ]);
      // Cancel has the focus: a key alone deletes nothing.
      expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
      await click(dialogButton('Cancel'));
      expect(calls).toEqual([]);
      await pick('w', item);
      await trusted(dialogButton(yes));
      expect(calls.splice(0)).toEqual([`${item === 'Remove…' ? 'remove' : 'clear'} w`]);
    }
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p']);
    await pick('p', 'Remove…');
    expect(all('[role="alertdialog"]')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('says under the row that its data could not all go', async () => {
    await page(ProfilesPage);
    wrong = 'browserNotCleared';
    await pick('w', 'Clear data…');
    await trusted(dialogButton('Clear data'));
    expect(text('[data-profile-row="w"] [role="alert"]')).toEqual([
      'Some files are still held. They go when Monolith starts again.',
    ]);
    expect(notices.items).toEqual([]);
  });

  it('says in the corner what a profile that went left behind: it has no row to say it under', async () => {
    await page(ProfilesPage);
    held = true;
    await pick('w', 'Remove…');
    await trusted(dialogButton('Remove'));
    await settle();
    expect(calls).toEqual(['remove w']);
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p']);
    expect(all('[data-browser-profiles] [role="alert"]')).toEqual([]);
    // An error notice: it stays until it is closed, and is not drawn as a success.
    expect(notices.items.map((n) => [n.kind, n.text])).toEqual([
      ['error', 'Some files are still held. They go when Monolith starts again.'],
    ]);
  });

  it('shows bars while they are read', async () => {
    waiting = [];
    browser.status = null;
    show(ProfilesPage, {});
    await late();
    expect(all('[data-browser-profiles] [data-browser-loading] [role="status"]')).toHaveLength(1);
    expect(all('[data-browser-profiles] [data-row-state], [data-profile-add]')).toEqual([]);
    await answer();
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p', 'w']);
    expect(all('[data-browser-loading]')).toEqual([]);
  });

  it('says that they cannot be read, and reads them again with the focus where it was', async () => {
    unread = true;
    browser.status = null;
    await page(ProfilesPage);
    const said = ['Browser profiles could not be read The browser did not answer Try again'];
    expect(text('[data-row-state="failed"]')).toEqual(said);
    expect(all('[data-profile-add]')).toEqual([]);
    // Asked again, it says so until the answer comes, and "Try again" keeps the focus.
    waiting = [];
    const retry = $('[data-row-state="failed"] button');
    await click(retry);
    expect(text('[data-row-state="failed"]')).toEqual(said);
    expect([retry.getAttribute('aria-busy'), document.activeElement]).toEqual(['true', retry]);
    await answer(true);
    expect([retry.isConnected, retry.getAttribute('aria-busy'), document.activeElement]).toEqual([
      true,
      null,
      retry,
    ]);
    unread = false;
    profiles = [WORK, PERSONAL];
    await click(retry);
    await answer();
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['w', 'p']);
    // Its rows came in its place: the first control of the list has the focus.
    expect(document.activeElement).toBe($('[data-profile-handle="w"]'));
  });

  it('are not known without the database, and nothing offers to read them again', async () => {
    profiles = null;
    await browser.refresh();
    await page(ProfilesPage);
    expect(text('[data-browser-unknown]')).toEqual(['Not available without the database']);
    expect(all('[data-settings-page] button')).toEqual([]);
  });

  it('hands the focus of a row that goes to the next one, and to "Add profile" at last', async () => {
    profiles = [PERSONAL, WORK, { ...WORK, id: 'o', label: 'Open source' }];
    await browser.refresh();
    await page(ProfilesPage);
    await pick('w', 'Remove…');
    await trusted(dialogButton('Remove'));
    await settle();
    expect(calls).toEqual(['remove w']);
    expect((document.activeElement as HTMLElement).dataset.profileMenu).toBe('o');
    // Gone in another window while its menu button has the focus: the one before takes it.
    profiles = [PERSONAL];
    await browser.refreshProfiles();
    await settle();
    expect((document.activeElement as HTMLElement).dataset.profileMenu).toBe('p');
    profiles = [];
    await browser.refreshProfiles();
    await settle();
    expect(document.activeElement).toBe($('[data-profile-add]'));
  });

  it('breaks a long name in the question rather than push its buttons out', async () => {
    profiles = [PERSONAL, { ...WORK, label: 'W'.repeat(40) }];
    await browser.refresh();
    await page(ProfilesPage);
    await pick('w', 'Remove…');
    expect(text('[role="alertdialog"] [role="heading"]')).toEqual([`Remove ${'W'.repeat(40)}?`]);
    expect($('[role="alertdialog"]').classList).toContain('wrap-anywhere');
  });
});

describe('Settings › Browser', () => {
  const rule = (origin: string, more: Partial<SiteRule> = {}): SiteRule => ({
    origin,
    feature: 'camera',
    allow: true,
    ...more,
  });
  const groups = () => text('[data-settings-group] > div:first-child > span:first-child');

  it('has the search, what sites were allowed and what goes to Microsoft; the profiles are elsewhere', async () => {
    await page(BrowserPage);
    expect($('[data-settings-page] h3').textContent).toBe('Browser');
    expect(groups()).toEqual(['Search', 'Allowed to sites', 'Sends data to Microsoft']);
    expect(text('[data-setting-row]')).toEqual([
      'Search with Ask',
      'SmartScreen Checks the addresses you open',
      'Protection lists',
    ]);
    expect(text('[data-browser-sites-none]')).toEqual(['None']);
    expect(checked()).toEqual(['false', 'true']);
    expect(all('[data-profile-row], [data-browser-profiles]')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('stores the search engine that is picked, and says under its row why it could not', async () => {
    await page(BrowserPage);
    await click('[data-browser-search]');
    const rows = all('[role="option"], [role="menuitemradio"]');
    expect(rows.map((r) => r.textContent?.trim())).toEqual(['Ask', 'DuckDuckGo', 'Google', 'Bing']);
    rows[2]?.click();
    await settle();
    expect(calls.splice(0)).toEqual([
      'settings {"smartScreen":false,"componentUpdates":true,"search":"google"}',
    ]);
    expect($('[data-browser-search]').textContent?.trim()).toBe('Google');
    wrong = 'invalidValue';
    await click('[data-browser-search]');
    all('[role="option"], [role="menuitemradio"]')[1]?.click();
    await settle();
    // Not stored: it shows what is.
    expect($('[data-browser-search]').textContent?.trim()).toBe('Google');
    expect(text('[data-setting-row="browser-search"] [role="alert"]')).toEqual([
      'The browser could not do that',
    ]);
  });

  it('switches what goes to Microsoft; the one changed says when open pages keep the old one', async () => {
    await page(BrowserPage);
    stale = true;
    await click('[data-browser-choice="componentUpdates"]');
    expect(calls).toEqual(['settings {"smartScreen":false,"componentUpdates":false,"search":"ask"}']);
    expect(checked()).toEqual(['false', 'false']);
    expect(text('[data-setting-row]').slice(1)).toEqual([
      'SmartScreen Checks the addresses you open',
      'Protection lists Open pages keep the old setting until they are closed',
    ]);
    stale = false;
    await click('[data-browser-choice="smartScreen"]');
    expect(text('[data-setting-row]').slice(1)).toEqual([
      'SmartScreen Checks the addresses you open',
      'Protection lists',
    ]);
    wrong = 'browserFailed';
    await click('[data-browser-choice="smartScreen"]');
    expect(checked()).toEqual(['true', 'false']);
    expect(text('[data-setting-row="browser-smartScreen"] [role="alert"]')).toEqual([
      'The browser could not do that',
    ]);
  });

  it('lists what sites were given over all profiles; whose it is, is said where there are several', async () => {
    sites = {
      w: [
        rule('https://meet.example.org'),
        rule('http://plain.example', { feature: 'location', allow: false }),
      ],
    };
    await page(BrowserPage);
    expect(text('[data-browser-site]')).toEqual([
      'meet.example.org Camera',
      'http://plain.example Location, blocked',
    ]);
    expect(all('[data-browser-site] [data-identity]')).toEqual([]);
    const forget = all('[data-browser-site] button').map((b) => b.getAttribute('aria-label'));
    expect(forget).toEqual(['Forget: Camera, meet.example.org', 'Forget: Location, http://plain.example']);
    await click('[data-browser-site="https://meet.example.org"] button');
    expect(calls.splice(0)).toEqual(['forget w https://meet.example.org']);
    expect(text('[data-browser-site]')).toEqual(['http://plain.example Location, blocked']);

    sites = { p: [rule('http://localhost:3000')], w: [rule('https://meet.example.org')] };
    profiles = [WORK, PERSONAL];
    await browser.refreshProfiles();
    await settle();
    // Another order of the profiles: read again, in that order, each with its mark.
    expect(text('[data-browser-site]')).toEqual(['meet.example.org Camera', 'localhost:3000 Camera']);
    expect(all('[data-browser-site] [data-identity]').map((mark) => mark.getAttribute('aria-label'))).toEqual(
      ['Work', 'Personal'],
    );
    wrong = 'browserFailed';
    await click('[data-browser-site="http://localhost:3000"] button');
    expect(text('[data-browser-site="http://localhost:3000"] [role="alert"]')).toEqual([
      'The browser could not do that',
    ]);
  });

  it('says none only when all of it was read', async () => {
    sites = { w: null };
    await page(BrowserPage);
    const said = ['Allowed to sites could not be read The browser could not do that Try again'];
    expect(text('[data-settings-group="sites"] [data-row-state="failed"]')).toEqual(said);
    // Read again: it says so until the answer comes, and "Try again" keeps the focus.
    waiting = [];
    const retry = $('[data-settings-group="sites"] [data-row-state="failed"] button');
    await click(retry);
    expect(text('[data-settings-group="sites"] [data-row-state="failed"]')).toEqual(said);
    expect([retry.getAttribute('aria-busy'), document.activeElement]).toEqual(['true', retry]);
    sites = {};
    await answer();
    expect(text('[data-browser-sites-none]')).toEqual(['None']);
    // Nor while it is not known whose there are: without the database nothing reads it.
    profiles = null;
    await browser.refreshProfiles();
    await settle();
    expect(text('[data-settings-group="sites"] [data-browser-unknown]')).toEqual([
      'Not available without the database',
    ]);
    expect(all('[data-settings-group="sites"] button')).toEqual([]);
  });

  it('hands the focus of a Forget that goes to the next row, and to the search when none is left', async () => {
    sites = { w: [rule('https://a.example'), rule('https://b.example')] };
    await page(BrowserPage);
    const forget = (origin: string) => $(`[data-browser-site="${origin}"] button`);
    forget('https://a.example').focus();
    await click(forget('https://a.example'));
    await settle();
    expect(document.activeElement).toBe(forget('https://b.example'));
    await click(forget('https://b.example'));
    await settle();
    expect(text('[data-browser-sites-none]')).toEqual(['None']);
    expect(document.activeElement).toBe($('[data-browser-search]'));
  });

  it('waits for the status with a spinner in each row and bars for the sites', async () => {
    waiting = [];
    browser.status = null;
    show(BrowserPage, {});
    await late();
    expect(all('[data-row-state]').map((row) => [row.dataset.settingRow, row.dataset.rowState])).toEqual([
      ['browser-search', 'busy'],
      ['browser-smartScreen', 'busy'],
    ]);
    expect(all('[data-settings-group="sites"] [data-browser-loading] [role="status"]')).toHaveLength(1);
    await answer();
    expect(text('[data-setting-row]')).toEqual([
      'Search with Ask',
      'SmartScreen Checks the addresses you open',
      'Protection lists',
    ]);
    expect(text('[data-browser-sites-none]')).toEqual(['None']);
  });

  it('asks again where the status did not come, with the focus where it was', async () => {
    unread = true;
    browser.status = null;
    await page(BrowserPage);
    expect(all('[data-row-state="failed"]').map((row) => row.dataset.settingRow)).toEqual([
      'browser-search',
      undefined,
      'browser-smartScreen',
    ]);
    waiting = [];
    const retry = $('[data-setting-row="browser-search"] button');
    await click(retry);
    // Each card says it still while it is asked, and "Try again" keeps the focus.
    expect(all('[data-row-state="failed"]')).toHaveLength(3);
    expect([retry.getAttribute('aria-busy'), document.activeElement]).toEqual(['true', retry]);
    await answer(true);
    expect([retry.isConnected, retry.getAttribute('aria-busy'), document.activeElement]).toEqual([
      true,
      null,
      retry,
    ]);
    unread = false;
    await click(retry);
    await answer();
    expect(groups()).toEqual(['Search', 'Allowed to sites', 'Sends data to Microsoft']);
    expect(all('[data-row-state="failed"]')).toEqual([]);
    // The row was read in its place: its control has the focus.
    expect(document.activeElement).toBe($('[data-browser-search]'));
  });

  it('lights a row Search found before the status came, and gives its control the focus', async () => {
    for (const [row, control] of [
      ['browser-smartScreen', '[data-browser-choice="smartScreen"]'],
      ['browser-search', '[data-browser-search]'],
    ] as const) {
      waiting = [];
      browser.status = null;
      show(BrowserPage, {});
      await settle();
      const lit = $(`[data-setting-row="${row}"]`);
      light(lit);
      expect(lit.dataset.lit).toBe('');
      await answer();
      // The same row: it keeps its light, and its control came into it.
      expect([lit.isConnected, lit.dataset.lit]).toEqual([true, '']);
      expect(document.activeElement).toBe($(control));
      await cleanup();
    }
  });
});
