// The list of browser profiles in a DOM (docs/design/browser.md "Profiles"): what a row says, how it
// is edited, moved and removed, and what a click does not do.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  notConnectedBrowser,
  useBrowserPort,
  type BrowserPort,
  type BrowserProfile,
  type BrowserResult,
  type SiteRule,
} from '$lib/browser/port';
import { RING_COLORS } from '$lib/identity';
import { browser } from '$lib/stores';
import BrowserProfiles from './BrowserProfiles.svelte';
import SiteAnswers from './SiteAnswers.svelte';

const ok = <T>(data: T): BrowserResult<T> => ({ status: 'ok', data });
const refused = (code: string): BrowserResult<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: 'x' },
});
const PERSONAL: BrowserProfile = { id: 'p', label: 'Personal', color: '#8457c9', keepData: false };
const WORK: BrowserProfile = { id: 'w', label: 'Work', color: '#2f6fd0', keepData: true };

let profiles: BrowserProfile[] | null;
let sites: Record<string, SiteRule[] | null>;
let calls: string[];
/** What the core says to a name. */
let wrong: string | null;

const CAPABILITIES = {
  ...{ tabs: true, identities: true, inPrivate: true, localPages: true, capture: true, endsWithApp: true },
  ...{ prompts: true, downloads: true, localWeb: true, devTools: true, smartScreen: true },
  ...{ runtimeServices: true, trustedInput: false, axTree: false, networkLog: false },
  ...{ responseBodies: false, isolatedWorld: false },
  ...{ find: true, zoom: true, cutouts: true, contextMenu: true, localServers: true },
};

const port: BrowserPort = {
  ...notConnectedBrowser,
  available: true,
  status: async () =>
    ok({
      capabilities: CAPABILITIES,
      refusals: [],
      profiles: profiles && [...profiles],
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
  createProfile: async (label, color) => {
    calls.push(`create ${label} ${color}`);
    if (wrong) return refused(wrong);
    const made = { id: 'n', label, color, keepData: false };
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
    profiles = [...(profiles ?? [])].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return ok(null);
  },
  removeProfile: async (id) => {
    calls.push(`remove ${id}`);
    profiles = (profiles ?? []).filter((p) => p.id !== id);
    return ok(null);
  },
  clearData: async (identity) => {
    calls.push(`clear ${'id' in identity ? identity.id : identity.kind}`);
    return ok(null);
  },
  sites: async (identity) => {
    const list = sites['id' in identity ? String(identity.id) : identity.kind];
    return list === null ? refused('browserFailed') : ok(list ?? []);
  },
  forgetSite: async (identity, origin) => {
    const id = 'id' in identity ? String(identity.id) : identity.kind;
    calls.push(`forget ${id} ${origin}`);
    sites[id] = (sites[id] ?? []).filter((rule) => rule.origin !== origin);
    return ok(null);
  },
};

let mounted: Record<string, unknown>[] = [];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) {
    await new Promise((done) => setTimeout(done));
    flushSync();
  }
};
async function show(component: Component): Promise<void> {
  await browser.refresh();
  mounted.push(mount(component, { target: document.body }));
  await settle();
}

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
function one(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
}
const text = (selector: string) => all(selector).map((el) => el.textContent?.replace(/\s+/g, ' ').trim());
async function click(selector: string): Promise<void> {
  one(selector).click();
  await settle();
}
async function key(el: HTMLElement, name: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  await settle();
  return event;
}
/** A row's menu, and one of its items. */
async function pick(id: string, item: string): Promise<void> {
  one(`[data-profile-menu="${id}"]`).dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }),
  );
  await settle();
  one(`[data-profile-${item}]`).click();
  await settle();
}
async function type(value: string): Promise<void> {
  const field = one('[data-profile-form] input') as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}
async function submit(): Promise<void> {
  one('[data-profile-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}

beforeEach(() => {
  profiles = [PERSONAL, WORK];
  sites = {};
  calls = [];
  wrong = null;
  useBrowserPort(port);
});
afterEach(async () => {
  for (const component of mounted) await unmount(component);
  mounted = [];
  useBrowserPort(notConnectedBrowser);
  document.body.innerHTML = '';
});

describe('the list of browser profiles', () => {
  it('shows them in their order; the first is the default, and says so unless that is its name', async () => {
    await show(BrowserProfiles);
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p', 'w']);
    expect(text('[data-profile-row]')).toEqual(['Personal Default Stay signed in', 'Work Stay signed in']);
    expect(all('[data-profile-row] [data-identity]').map((mark) => mark.dataset.letters)).toEqual(['P', 'W']);
    expect(
      all('[role="switch"]').map((s) => [s.getAttribute('aria-label'), s.getAttribute('aria-checked')]),
    ).toEqual([
      ['Stay signed in: Personal', 'false'],
      ['Stay signed in: Work', 'true'],
    ]);
    const hint = 'Other programs of this Windows account can read kept sign-ins';
    expect(all('[role="switch"]').map((s) => s.dataset.tip)).toEqual([hint, hint]);
    profiles = [{ ...PERSONAL, label: 'default' }];
    await browser.refreshProfiles();
    await settle();
    expect(text('[data-profile-row]')).toEqual(['default Stay signed in']);
    // Alone there is nothing to move it among.
    expect(all('[data-profile-handle]')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('keeps sign-ins by a click on the switch', async () => {
    await show(BrowserProfiles);
    await click('[data-profile-keep="p"]');
    expect(calls).toEqual(['update p {"keepData":true}']);
    expect(all('[role="switch"]').map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true']);
    // Refused: it stays as it is.
    wrong = 'profileGone';
    await click('[data-profile-keep="w"]');
    expect(all('[role="switch"]').map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true']);
  });

  it('edits a row in its place; Escape is the form’s alone', async () => {
    await show(BrowserProfiles);
    let heard = 0;
    const listen = (event: KeyboardEvent) => (heard += event.key === 'Escape' ? 1 : 0);
    document.addEventListener('keydown', listen);
    await pick('w', 'edit');
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p']);
    const field = one('[data-profile-form] input') as HTMLInputElement;
    expect([field.value, field.getAttribute('aria-label')]).toEqual(['Work', 'Name']);
    const colors = all('[data-profile-form] [role="radio"]');
    expect(colors.map((c) => c.getAttribute('aria-label'))).toEqual([
      ...['Violet', 'Blue', 'Teal', 'Magenta'],
      ...['Indigo', 'Steel', 'Rust', 'Olive'],
    ]);
    expect(colors.findIndex((c) => c.getAttribute('aria-checked') === 'true')).toBe(
      RING_COLORS.indexOf(WORK.color),
    );
    await type('Other');
    await key(field, 'Escape');
    document.removeEventListener('keydown', listen);
    expect([all('[data-profile-form]').length, heard, calls]).toEqual([0, 0, []]);
    expect(text('[data-profile-row]')[1]).toBe('Work Stay signed in');

    await pick('w', 'edit');
    await type('Job');
    all('[data-profile-form] [role="radio"]')[3]?.click();
    await settle();
    await submit();
    expect(calls).toEqual([`update w {"label":"Job","color":"${RING_COLORS[3]}"}`]);
    expect(text('[data-profile-row]')[1]).toBe('Job Stay signed in');
  });

  it('makes one at the foot, in the first free colour, and says what is wrong with its name', async () => {
    await show(BrowserProfiles);
    await click('[data-profile-add]');
    expect(all('[data-profile-add]')).toEqual([]);
    // Without a name there is nothing to save.
    expect((one('[data-profile-form] [type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await type('  ');
    await submit();
    expect(calls).toEqual([]);
    wrong = 'profileLabelTaken';
    await type('work');
    await submit();
    expect(calls).toEqual([`create work ${RING_COLORS[2]}`]);
    expect(text('[data-profile-form] [role="alert"]')).toEqual(['Another profile has this name.']);
    expect(one('[data-profile-form] input').getAttribute('aria-invalid')).toBe('true');
    wrong = null;
    await type('Open source');
    expect(all('[data-profile-form] [role="alert"]')).toEqual([]);
    await submit();
    expect(text('[data-profile-row]')[2]).toBe('Open source Stay signed in');
    expect(all('[data-profile-form]')).toEqual([]);
    expect(all('[data-profile-add]')).toHaveLength(1);
  });

  it('closes a form whose profile went in another window', async () => {
    await show(BrowserProfiles);
    await pick('w', 'edit');
    profiles = [PERSONAL];
    await browser.refreshProfiles();
    await settle();
    expect(all('[data-profile-form]')).toEqual([]);
    expect(all('[data-profile-row]')).toHaveLength(1);
  });

  it('moves a row with the arrows, and the focus with it', async () => {
    await show(BrowserProfiles);
    one('[data-profile-handle="p"]').focus();
    expect((await key(one('[data-profile-handle="p"]'), 'ArrowUp')).defaultPrevented).toBe(true);
    expect(calls).toEqual([]);
    await key(one('[data-profile-handle="p"]'), 'ArrowDown');
    expect(calls).toEqual(['order w,p']);
    expect(text('[data-profile-row]')).toEqual(['Work Default Stay signed in', 'Personal Stay signed in']);
    expect((document.activeElement as HTMLElement).dataset.profileHandle).toBe('p');
  });

  it('asks before anything is deleted, and the last one stays', async () => {
    await show(BrowserProfiles);
    for (const [item, title, yes] of [
      ['clear', 'Clear Work’s data?', 'Clear data'],
      ['remove', 'Remove Work?', 'Remove'],
    ] as const) {
      await pick('w', item);
      expect(text('[role="alertdialog"] [data-slot="alert-dialog-title"]')).toEqual([title]);
      expect(text('[role="alertdialog"]')[0]).toContain(
        'Its pages close. Sign-ins, storage and site answers are deleted.',
      );
      await click('[data-slot="alert-dialog-cancel"]');
      expect(calls).toEqual([]);
      await pick('w', item);
      expect(text(`[data-browser-confirm="${item}"]`)).toEqual([yes]);
      await click(`[data-browser-confirm="${item}"]`);
      expect(calls.splice(0)).toEqual([`${item} w`]);
    }
    expect(all('[data-profile-row]').map((row) => row.dataset.profileRow)).toEqual(['p']);
    await pick('p', 'remove');
    expect(all('[role="alertdialog"]')).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('says that they cannot be read, and reads them again', async () => {
    profiles = null;
    await show(BrowserProfiles);
    expect(text('[data-browser-unread]')).toEqual(['Could not be read. Try again']);
    expect(all('[data-profile-add]')).toEqual([]);
    profiles = [WORK];
    await click('[data-browser-unread] button');
    expect(all('[data-profile-row]')).toHaveLength(1);
  });
});

describe('what sites were given', () => {
  const rule = (origin: string, more: Partial<SiteRule> = {}): SiteRule => ({
    origin,
    feature: 'camera',
    allow: true,
    ...more,
  });

  it('is one list over all profiles; whose it is, is said where there are several', async () => {
    sites = {
      w: [
        rule('https://meet.example.org'),
        rule('http://plain.example', { feature: 'location', allow: false }),
      ],
    };
    await show(SiteAnswers);
    expect(text('[data-browser-site]')).toEqual([
      'meet.example.org Camera',
      'http://plain.example Location, blocked',
    ]);
    expect(all('[data-browser-site] [data-identity]')).toEqual([]);
    const forget = all('[data-browser-site] button').map((b) => b.getAttribute('aria-label'));
    expect(forget).toEqual(['Forget: Camera, meet.example.org', 'Forget: Location, http://plain.example']);
    await click('[data-browser-site="https://meet.example.org"] button');
    expect(calls).toEqual(['forget w https://meet.example.org']);
    expect(text('[data-browser-site]')).toEqual(['http://plain.example Location, blocked']);

    sites = { p: [rule('http://localhost:3000')], w: [rule('https://meet.example.org')] };
    profiles = [WORK, PERSONAL];
    await browser.refreshProfiles();
    await settle();
    // Another order of the profiles: read again, in that order.
    expect(text('[data-browser-site]')).toEqual(['meet.example.org Camera', 'localhost:3000 Camera']);
    expect(all('[data-browser-site] [data-identity]').map((mark) => mark.getAttribute('aria-label'))).toEqual(
      ['Work', 'Personal'],
    );
  });

  it('is none only when all of it was read', async () => {
    await show(SiteAnswers);
    expect(text('[data-browser-sites]')).toEqual(['None']);
    await unmount(mounted.pop() as Record<string, unknown>);
    sites = { w: null };
    await show(SiteAnswers);
    expect(text('[data-browser-unread]')).toEqual(['Could not be read. Try again']);
    sites = {};
    await click('[data-browser-unread] button');
    expect(text('[data-browser-sites]')).toEqual(['None']);
    // Nor while it is not known whose there are.
    profiles = null;
    await browser.refreshProfiles();
    await settle();
    expect(text('[data-browser-unread]')).toEqual(['Could not be read. Try again']);
    profiles = [WORK];
    await click('[data-browser-unread] button');
    expect(text('[data-browser-sites]')).toEqual(['None']);
  });
});
