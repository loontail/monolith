// The browser pane's data model (W4-08b; docs/design/browser.md "UI"): what a tab shows of its
// page, as pure functions over the engine's reports. Everything a page says (titles, dialog
// texts, file names) is shown as the page's words, never as Monolith's.

import type {
  BlockReason,
  BrowserStatus_Serialize,
  Chord,
  ColorScheme,
  DownloadInfo_Serialize,
  EngineEvent_Serialize,
  Identity,
  Prompt_Serialize,
  Refused,
  SearchEngine,
  SiteFeature,
  TabInfo_Serialize,
} from '$lib/ipc/bindings';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { codeOfVirtualKey } from '$lib/keys/chord';
import type { ThemeSetting } from '$lib/theme.svelte';

export type BrowserStatus = BrowserStatus_Serialize;
export type EngineEvent = EngineEvent_Serialize;
export type TabInfo = TabInfo_Serialize;
export type Prompt = Prompt_Serialize;
export type DownloadInfo = DownloadInfo_Serialize;
export type { Identity, SearchEngine };

/** The same identity means the same key. */
export function identityKey(identity: Identity): string {
  return 'id' in identity ? `${identity.kind}:${identity.id}` : identity.kind;
}

export const PRIVATE: Identity = { kind: 'private' };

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

/** The site an address names, also of one as it was typed (without a scheme); none for words. */
export function hostOf(address: string): string {
  const { host } = siteOf(address);
  if (host || hasScheme(address) || inputKind(address) !== 'address') return host;
  return siteOf(`https://${address.trim()}`).host;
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

/** The address bar's text while it has the focus: the page's address, nothing for a blank one. */
export function editable(url: string | null | undefined): string {
  return !url || url === 'about:blank' ? '' : url;
}

export const isBlank = (url: string | null | undefined): boolean => editable(url) === '';

/** What a text in the address bar is. */
export type InputKind = 'empty' | 'address' | 'search' | 'invalid';

/** The longest address the user may type, in bytes. */
const MAX_ADDRESS = 8 * 1024;
const SPACE = /^\p{White_Space}$/u;
/** Control characters, bidi overrides, zero-width characters and soft hyphens. */
const NOT_TYPED =
  /[\p{Cc}\u{ad}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2064}\u{2066}-\u{2069}\u{feff}]/u;

/**
 * What a text in the address bar is: the twin of the core's `policy::input_kind`, which decides
 * (both run the table fixtures/browser/input-kinds.json). It is here so that nothing is sent
 * before the user has picked a search engine.
 */
export function inputKind(typed: string): InputKind {
  const text = trimmed(typed);
  if (!text) return 'empty';
  // The bytes are counted of what could be short enough only.
  if (text.length > MAX_ADDRESS || new TextEncoder().encode(text).length > MAX_ADDRESS) return 'invalid';
  if (NOT_TYPED.test(text)) return 'invalid';
  if (!looksLikeAddress(text)) return 'search';
  try {
    const url = new URL(hasScheme(text) ? text : `https://${text}`);
    return hasScheme(text) || url.hostname ? 'address' : 'invalid';
  } catch {
    return 'invalid';
  }
}

/** Without the white space around it, as the core sees it (`trim` knows other characters). */
function trimmed(text: string): string {
  let [start, end] = [0, text.length];
  // None of them is more than one unit long. An expression that ends in `$` would go through a
  // long run of spaces once for each of them.
  while (start < end && SPACE.test(text.charAt(start))) start += 1;
  while (end > start && SPACE.test(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** One word with a scheme, a port, a path or a dot, or a name of this machine. */
function looksLikeAddress(text: string): boolean {
  if (/\p{White_Space}/u.test(text)) return false;
  if (hasScheme(text) || text.startsWith('[')) return true;
  const host = text.split(/[/?#]/u)[0] ?? '';
  const name = host.split(':')[0] ?? '';
  return (
    (text.includes('/') && host !== '') ||
    host.includes(':') ||
    (name.includes('.') && !name.startsWith('.') && !name.endsWith('.')) ||
    /^(?:.*\.)?localhost$/u.test(asciiLower(name))
  );
}

/** As the core compares: other letters stay what they are (the Kelvin sign is no k). */
const asciiLower = (text: string) => text.replace(/[A-Z]/gu, (c) => c.toLowerCase());

/** `scheme:` at the start, and not `host:port`. */
function hasScheme(text: string): boolean {
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/u.exec(text)?.[0];
  return scheme !== undefined && !/^\d+(?:[/?#]|$)/u.test(text.slice(scheme.length));
}

/** The search engines that are offered; nothing is searched for before one is picked. */
export const ENGINES: readonly { id: Exclude<SearchEngine, 'ask'>; label: string }[] = [
  { id: 'duckduckgo', label: 'DuckDuckGo' },
  { id: 'google', label: 'Google' },
  { id: 'bing', label: 'Bing' },
];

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
  sensors: 'browser.blocked.sensors',
  fileAccess: 'browser.blocked.fileAccess',
  localFonts: 'browser.blocked.localFonts',
  midi: 'browser.blocked.midi',
  windowPlacement: 'browser.blocked.windowPlacement',
  autoplay: 'browser.blocked.autoplay',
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
  browserNotStored: 'browser.error.notStored',
  profileGone: 'browser.error.profileGone',
  profileLast: 'browser.error.profileLast',
  profileLabel: 'browser.error.profileLabel',
  profileLabelHidden: 'browser.error.profileLabelHidden',
  profileLabelTaken: 'browser.error.profileLabelTaken',
  tabLimit: 'browser.error.tabLimit',
  noTab: 'browser.error.noTab',
  fileGone: 'browser.error.fileGone',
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

/** The `key` of a physical key on a US keyboard, where the code does not say it. */
const KEY_NAMES: Readonly<Record<string, string>> = {
  Comma: ',',
  Slash: '/',
  Backquote: '`',
  Equal: '=',
  Minus: '-',
  Numpad0: '0',
  NumpadAdd: '+',
  NumpadSubtract: '-',
};

/** A chord pressed in a page, as the key event the app's own handlers know. */
export function chordEvent(chord: Chord): KeyboardEventInit | null {
  const code = codeOfVirtualKey(chord.key);
  if (code === null) return null;
  const letter = /^(?:Key|Digit)(.)$/u.exec(code)?.[1];
  const key = letter ? (chord.shift ? letter : letter.toLowerCase()) : (KEY_NAMES[code] ?? code);
  return { ctrlKey: chord.ctrl, shiftKey: chord.shift, altKey: chord.alt, code, key };
}

/** What the pane itself does with a key (the browser tab is on screen). */
export type PaneKey =
  | 'address'
  | 'newTab'
  | 'reload'
  | 'devTools'
  | 'back'
  | 'forward'
  | 'find'
  | 'findNext'
  | 'findPrevious'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomReset';

type PaneKeyEvent = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'> & {
  key?: string;
};

/** Plain keys with Ctrl. */
const WITH_CTRL: Readonly<Record<string, PaneKey>> = {
  KeyL: 'address',
  KeyT: 'newTab',
  KeyR: 'reload',
  KeyF: 'find',
  NumpadAdd: 'zoomIn',
  NumpadSubtract: 'zoomOut',
  Digit0: 'zoomReset',
  Numpad0: 'zoomReset',
};

/**
 * The sign a key types, wherever the layout has it, as the engine's keys go by it too: plus and
 * minus are keys of their own on some keyboards and shifted ones on others. Never a letter's or a
 * digit's key, which stays the app's (Ctrl+1 on a layout that types a plus there).
 */
const signOf = (e: PaneKeyEvent): string | undefined => (/^(?:Key|Digit)/u.test(e.code) ? undefined : e.key);

export function paneKey(e: PaneKeyEvent): PaneKey | null {
  if (e.metaKey) return null;
  if (e.altKey) {
    if (e.ctrlKey || e.shiftKey) return null;
    if (e.code === 'ArrowLeft') return 'back';
    return e.code === 'ArrowRight' ? 'forward' : null;
  }
  if (e.ctrlKey) {
    const sign = signOf(e);
    if (sign === '+' || sign === '=') return 'zoomIn';
    if (sign === '-') return e.shiftKey ? null : 'zoomOut';
    return e.shiftKey ? null : (WITH_CTRL[e.code] ?? null);
  }
  if (e.code === 'F3') return e.shiftKey ? 'findPrevious' : 'findNext';
  if (e.shiftKey) return null;
  if (e.code === 'F5') return 'reload';
  return e.code === 'F12' ? 'devTools' : null;
}

/** Whether a pane's key pressed in a page leaves the focus there. */
export function staysInPage(key: PaneKey | null): boolean {
  return key !== null && !['address', 'newTab', 'find'].includes(key);
}

/** The longest text a page is searched for (the engine's `MAX_FIND`). */
export const MAX_FIND = 256;

/** The sizes a page is shown in, in percent, one step apart. */
export const ZOOM_STEPS = [
  25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500,
] as const;

/** The next size (the wheel leaves one between two steps). */
export function zoomStep(percent: number, step: 'in' | 'out' | 'reset'): number {
  if (step === 'reset') return 100;
  if (step === 'in') return ZOOM_STEPS.find((s) => s > percent) ?? 500;
  return ZOOM_STEPS.findLast((s) => s < percent) ?? 25;
}

/** The colours pages are asked for: the app's theme, or the system's. */
export function colorScheme(theme: ThemeSetting): ColorScheme {
  return theme === 'system' ? 'auto' : theme;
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
