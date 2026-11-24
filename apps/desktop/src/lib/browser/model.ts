// The browser pane's data model (W4-08b; docs/design/browser.md "UI"): what a tab shows of its
// page, as pure functions over the engine's reports. Everything a page says (titles, dialog
// texts, file names) is shown as the page's words, never as Dardanus's.

import type {
  BlockReason,
  BrowserStatus_Serialize,
  Chord,
  DownloadInfo_Serialize,
  EngineEvent_Serialize,
  Identity,
  Prompt_Serialize,
  Refused,
  SiteFeature,
  TabInfo_Serialize,
} from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/index.svelte';

export type BrowserStatus = BrowserStatus_Serialize;
export type EngineEvent = EngineEvent_Serialize;
export type TabInfo = TabInfo_Serialize;
export type Prompt = Prompt_Serialize;
export type DownloadInfo = DownloadInfo_Serialize;
export type { Identity };

/** The same identity means the same key. */
export function identityKey(identity: Identity): string {
  return 'id' in identity ? `${identity.kind}:${identity.id}` : identity.kind;
}

export const CLEAN: Identity = { kind: 'clean' };

/** A local page's identity: nothing to choose. */
export function isLocalIdentity(identity: Identity): boolean {
  return identity.kind === 'localPages' || identity.kind === 'localWeb';
}

/** How the connection to a site is, for the mark in front of the address. */
export type Connection = 'secure' | 'plain' | 'loopback' | 'file' | 'none';

export interface Site {
  /** As the engine spells it (punycode): what the user checks. */
  host: string;
  connection: Connection;
}

const LOOPBACK = /^(localhost|.*\.localhost|127(\.\d{1,3}){3}|\[::1\])$/u;

export function siteOf(url: string, local = false): Site {
  if (local) return { host: '', connection: 'file' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { host: '', connection: 'none' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { host: '', connection: 'none' };
  if (LOOPBACK.test(parsed.hostname)) return { host: parsed.host, connection: 'loopback' };
  return { host: parsed.host, connection: parsed.protocol === 'https:' ? 'secure' : 'plain' };
}

/** The address in three parts, so the site stands out from the rest. */
export function addressParts(url: string): { before: string; host: string; after: string } {
  try {
    const u = new URL(url);
    if (!u.host) return { before: '', host: '', after: url };
    const at = url.indexOf(u.host);
    if (at < 0) return { before: '', host: '', after: url };
    const before = u.protocol === 'https:' ? '' : url.slice(0, at);
    const after = url.slice(at + u.host.length);
    return { before, host: u.host, after: after === '/' ? '' : after };
  } catch {
    return { before: '', host: '', after: url };
  }
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'null';
  }
}

/** The address bar's text while it has the focus: the page's address, nothing for a blank one. */
export function editable(url: string | null | undefined): string {
  return !url || url === 'about:blank' ? '' : url;
}

export const isBlank = (url: string | null | undefined): boolean => editable(url) === '';

/** Something a page asked for and did not get, for the pane's "Blocked" list. */
export interface Blocked {
  what: Refused;
  reason: BlockReason | null;
  host: string | null;
  count: number;
}

/** Kinds of refusals kept per page. */
export const MAX_BLOCKED = 50;

export function addBlocked(
  list: readonly Blocked[],
  what: Refused,
  reason: BlockReason | null,
  host: string | null,
): Blocked[] {
  const at = list.findIndex((b) => b.what === what && b.reason === reason && b.host === host);
  if (at >= 0) return list.map((b, i) => (i === at ? { ...b, count: b.count + 1 } : b));
  if (list.length >= MAX_BLOCKED) return [...list];
  return [...list, { what, reason, host, count: 1 }];
}

/** Hosts a local page asked the web for and did not get ("Load from the web" names them). */
export function wantedHosts(blocked: readonly Blocked[], allowed: readonly string[]): string[] {
  const hosts = blocked
    .filter((b) => b.what === 'request' && b.reason === 'offline' && b.host !== null)
    .map((b) => b.host as string)
    .filter((h) => canBeNamed(h) && !allowed.includes(h));
  return [...new Set(hosts)].sort();
}

/** A host "Load from the web" may name (the core decides again). */
export function canBeNamed(host: string): boolean {
  if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/u.test(host)) return false;
  if (/^\d+(\.\d+){3}$/u.test(host)) return false;
  return (
    !/(^|\.)(localhost|local|internal|lan|localdomain|test)$/u.test(host) && !host.endsWith('.home.arpa')
  );
}

export const REFUSED_LABEL: Readonly<Record<Refused, MessageKey>> = {
  navigation: 'browser.blocked.navigation',
  frame: 'browser.blocked.frame',
  newWindow: 'browser.blocked.newWindow',
  request: 'browser.blocked.request',
  download: 'browser.blocked.download',
  permission: 'browser.blocked.permission',
  dialog: 'browser.blocked.dialog',
  certificate: 'browser.blocked.certificate',
  clientCertificate: 'browser.blocked.clientCertificate',
  signInPrompt: 'browser.blocked.signInPrompt',
  externalScheme: 'browser.blocked.externalScheme',
  notification: 'browser.blocked.notification',
  screenCapture: 'browser.blocked.screenCapture',
  saveAs: 'browser.blocked.saveAs',
};

export const REASON_LABEL: Readonly<Record<BlockReason, MessageKey>> = {
  invalid: 'browser.reason.invalid',
  scheme: 'browser.reason.scheme',
  credentials: 'browser.reason.credentials',
  vendor: 'browser.reason.vendor',
  appHost: 'browser.reason.appHost',
  appPort: 'browser.reason.appPort',
  localPage: 'browser.reason.localPage',
  offline: 'browser.reason.offline',
  managed: 'browser.reason.managed',
  newWindow: 'browser.reason.newWindow',
};

/** The message for a failed call: the code decides, the core's text is for the details. */
const ERRORS: Readonly<Record<string, MessageKey>> = {
  browserGuard: 'browser.error.guard',
  browserUnsupported: 'browser.error.unsupported',
  browserRuntimeMissing: 'browser.error.runtimeMissing',
  browserFolderInUse: 'browser.error.folderInUse',
  browserFolder: 'browser.error.folder',
  browserNotTied: 'browser.error.notTied',
  browserTampered: 'browser.error.tampered',
  browserTimeout: 'browser.error.timeout',
  browserStopped: 'browser.error.stopped',
  browserDownload: 'browser.error.download',
  browserNotCleared: 'browser.error.notCleared',
  searchAddress: 'browser.error.searchAddress',
  tabLimit: 'browser.error.tabLimit',
  noTab: 'browser.error.noTab',
  blockedInvalid: 'browser.reason.invalid',
  blockedScheme: 'browser.reason.scheme',
  blockedCredentials: 'browser.reason.credentials',
  blockedVendor: 'browser.reason.vendor',
  blockedAppHost: 'browser.reason.appHost',
  blockedAppPort: 'browser.reason.appPort',
  blockedLocalPage: 'browser.reason.localPage',
  blockedOffline: 'browser.reason.offline',
  blockedManaged: 'browser.reason.managed',
  blockedNewWindow: 'browser.reason.newWindow',
};

export function errorKey(code: string | null | undefined): MessageKey {
  return (code ? ERRORS[code] : undefined) ?? 'browser.error.failed';
}

/** Why a page did not load, in the pane's own view (the engine's error page is off). */
export const LOAD_ERROR: Readonly<Record<NonNullable<TabInfo['error']>, MessageKey>> = {
  certificate: 'browser.load.certificate',
  notFound: 'browser.load.notFound',
  refused: 'browser.load.refused',
  timeout: 'browser.load.timeout',
  disconnected: 'browser.load.disconnected',
  other: 'browser.load.other',
};

export const FEATURE_LABEL: Readonly<Record<SiteFeature, MessageKey>> = {
  camera: 'browser.feature.camera',
  microphone: 'browser.feature.microphone',
  location: 'browser.feature.location',
  clipboardRead: 'browser.feature.clipboardRead',
};

/** A chord pressed in a page, as the key event the app's own handlers know. */
export function chordEvent(chord: Chord): KeyboardEventInit | null {
  const base = { ctrlKey: chord.ctrl, shiftKey: chord.shift, altKey: chord.alt };
  const key = chord.key;
  const of = (code: string, name: string): KeyboardEventInit => ({ ...base, code, key: name });
  if (key >= 0x41 && key <= 0x5a) {
    const letter = String.fromCharCode(key);
    return of(`Key${letter}`, chord.shift ? letter : letter.toLowerCase());
  }
  if (key >= 0x30 && key <= 0x39) {
    const digit = String.fromCharCode(key);
    return of(`Digit${digit}`, digit);
  }
  const named: Readonly<Record<number, [string, string]>> = {
    0x09: ['Tab', 'Tab'],
    0x21: ['PageUp', 'PageUp'],
    0x22: ['PageDown', 'PageDown'],
    0x25: ['ArrowLeft', 'ArrowLeft'],
    0x27: ['ArrowRight', 'ArrowRight'],
    0x73: ['F4', 'F4'],
    0x74: ['F5', 'F5'],
    0x7b: ['F12', 'F12'],
    0xbc: ['Comma', ','],
    0xc0: ['Backquote', '`'],
  };
  const found = named[key];
  return found ? of(found[0], found[1]) : null;
}

/** What the pane itself does with a key (the browser tab is on screen). */
export type PaneKey = 'address' | 'newTab' | 'reload' | 'devTools' | 'back' | 'forward';

export function paneKey(
  e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>,
): PaneKey | null {
  if (e.metaKey || e.shiftKey) return null;
  if (e.altKey && !e.ctrlKey) {
    if (e.code === 'ArrowLeft') return 'back';
    return e.code === 'ArrowRight' ? 'forward' : null;
  }
  if (e.altKey) return null;
  if (e.ctrlKey) {
    if (e.code === 'KeyL') return 'address';
    if (e.code === 'KeyT') return 'newTab';
    return e.code === 'KeyR' ? 'reload' : null;
  }
  if (e.code === 'F5') return 'reload';
  return e.code === 'F12' ? 'devTools' : null;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const touches = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The pane's rectangle in its slot: whole, minus what stays over it (`cuts`: the floating
 * context panel on the right, notices at the bottom). Null when nothing sensible is left.
 */
export function paneRect(slot: Rect, cuts: readonly Rect[]): Rect | null {
  let { width, height } = slot;
  for (const cut of cuts) {
    const now = { x: slot.x, y: slot.y, width, height };
    if (cut.width <= 0 || cut.height <= 0 || !touches(now, cut)) continue;
    // A tall one takes a column on the right, a short one rows at the bottom.
    if (cut.height > slot.height / 2) width = Math.max(0, cut.x - slot.x);
    else height = Math.max(0, cut.y - slot.y);
  }
  return width < 40 || height < 40 ? null : { x: slot.x, y: slot.y, width, height };
}

/** Something of the app is over the pane: it is frozen until that closes. */
export function isCovered(slot: Rect, overlays: readonly Rect[]): boolean {
  return overlays.some((o) => o.width > 0 && o.height > 0 && touches(slot, o));
}

/** "1.2 MB of 4 MB" parts for a download. */
export function downloadShare(d: Pick<DownloadInfo, 'received' | 'total'>): number | null {
  const received = d.received ?? 0;
  if (!d.total || d.total <= 0) return null;
  return Math.min(1, Math.max(0, received / d.total));
}

/** The search engines offered by name; any other https address with %s is "Custom". */
export const SEARCH_ENGINES: readonly { id: string; label: string; url: string }[] = [
  { id: 'duckduckgo', label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  { id: 'bing', label: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  { id: 'google', label: 'Google', url: 'https://www.google.com/search?q=%s' },
];

export function searchChoice(url: string): string {
  if (!url) return 'none';
  return SEARCH_ENGINES.find((e) => e.url === url)?.id ?? 'custom';
}
