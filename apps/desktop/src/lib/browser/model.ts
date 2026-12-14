// The browser pane's data model: what a tab shows of its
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
import { codeOfVirtualKey, primaryIsControl } from '$lib/keys/chord';
import { isMac } from '$lib/platform';
import type { ThemeSetting } from '@monolith/design-system/theme';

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

/** The site a rule of the sites is for, by name: its host, an unencrypted one with its scheme. */
export function ruleSite(origin: string): string {
  const site = siteOf(origin);
  return site.connection === 'plain' ? origin : site.host || origin;
}

/** The site an address names, also of one as it was typed (without a scheme); none for words. */
export function hostOf(address: string): string {
  const { host } = siteOf(address);
  if (host || hasScheme(address) || inputKind(address) !== 'address') return host;
  return siteOf(`https://${address.trim()}`).host;
}

/**
 * The address as the bar shows it at rest: the site (with its port) stands out, the
 * rest is faint. `https://` and, for this computer, `http://` are not shown; another site without
 * encryption keeps its `http://`, which the bar marks.
 */
export function displayAddress(url: string): { scheme: string; host: string; rest: string } {
  try {
    const u = new URL(url);
    if (!u.host) return { scheme: '', host: '', rest: url };
    const at = url.indexOf(u.host);
    if (at < 0) return { scheme: '', host: '', rest: url };
    const plain = u.protocol === 'http:' && !LOOPBACK.test(u.hostname);
    const shown = u.protocol === 'https:' || u.protocol === 'http:';
    const rest = url.slice(at + u.host.length);
    return {
      scheme: plain || !shown ? url.slice(0, at) : '',
      host: u.host,
      rest: rest === '/' ? '' : rest,
    };
  } catch {
    return { scheme: '', host: '', rest: url };
  }
}

/** A file of a project as the bar shows it: its folder, faint, and its name. */
export function fileParts(path: string): { dir: string; name: string } {
  const slashes = path.replace(/\\/gu, '/');
  const at = slashes.lastIndexOf('/');
  return { dir: slashes.slice(0, at + 1), name: slashes.slice(at + 1) };
}

/** What the mark before the address says of the page that is there. */
export type SiteState = 'https' | 'http' | 'certificate' | 'loopback' | 'file' | 'none';

/**
 * The state of the page that is there: a file of the project, a certificate that is not valid, or
 * how it is connected. Nothing while nothing has arrived: an address that is being opened says
 * nothing about a connection.
 */
export function siteState(page: { local: boolean; url: string | null; certificate: boolean }): SiteState {
  if (page.local) return 'file';
  if (page.certificate) return 'certificate';
  const { connection } = siteOf(editable(page.url));
  if (connection === 'secure') return 'https';
  if (connection === 'plain') return 'http';
  return connection === 'loopback' ? 'loopback' : 'none';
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

/** What a page was refused, by its kind (the site popover's Blocked list). */
export const REFUSED_LABEL: Readonly<Record<Refused, MessageKey>> = {
  navigation: 'browser.kind.navigation',
  frame: 'browser.kind.frame',
  newWindow: 'browser.kind.newWindow',
  request: 'browser.kind.request',
  download: 'browser.kind.download',
  permission: 'browser.kind.permission',
  dialog: 'browser.kind.dialog',
  certificate: 'browser.kind.certificate',
  clientCertificate: 'browser.kind.clientCertificate',
  signInPrompt: 'browser.kind.signInPrompt',
  externalScheme: 'browser.kind.externalScheme',
  notification: 'browser.kind.notification',
  screenCapture: 'browser.kind.screenCapture',
  saveAs: 'browser.kind.saveAs',
  sensors: 'browser.kind.sensors',
  fileAccess: 'browser.kind.fileAccess',
  localFonts: 'browser.kind.localFonts',
  midi: 'browser.kind.midi',
  windowPlacement: 'browser.kind.windowPlacement',
  autoplay: 'browser.kind.autoplay',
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

/** Why a page did not load, in the pane's own words (the engine's error page is off): `{host}` fills. */
export const LOAD_ERROR: Readonly<Record<NonNullable<TabInfo['error']>, MessageKey>> = {
  certificate: 'browser.page.certificate',
  notFound: 'browser.page.notFound',
  refused: 'browser.page.refused',
  timeout: 'browser.page.timeout',
  disconnected: 'browser.page.disconnected',
  other: 'browser.page.other',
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

/**
 * A chord pressed in a page, as the key event the app's own handlers know. On macOS a chord's
 * primary modifier is ⌘, but the Control key's where it is that one's (Tab, `), as the engine read it.
 */
export function chordEvent(chord: Chord): KeyboardEventInit | null {
  const code = codeOfVirtualKey(chord.key);
  if (code === null) return null;
  const letter = /^(?:Key|Digit)(.)$/u.exec(code)?.[1];
  const key = letter ? (chord.shift ? letter : letter.toLowerCase()) : (KEY_NAMES[code] ?? code);
  const command = chord.ctrl && !primaryIsControl(code);
  return {
    ctrlKey: chord.ctrl && !command,
    metaKey: command,
    shiftKey: chord.shift,
    altKey: chord.alt,
    code,
    key,
  };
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

/**
 * The page's inspector besides F12, as the system's browser has it: Ctrl+Shift+I on Windows, ⌥⌘I on
 * macOS. It is always the page's own: the app's webview never gets these keys.
 */
function inspectorKey(e: PaneKeyEvent): boolean {
  if (e.code !== 'KeyI') return false;
  return isMac()
    ? e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
    : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
}

/**
 * The pane's key a press is, or null. On macOS ⌘ stands for Ctrl, back and forward are ⌘[ and ⌘]
 * (Option+arrow moves by word in a field), and Control is the page's.
 */
export function paneKey(e: PaneKeyEvent): PaneKey | null {
  if (inspectorKey(e)) return 'devTools';
  if (!isMac()) return windowsPaneKey(e);
  if (e.ctrlKey || e.altKey) return null;
  // The keys that type [ and ] (a layout that types a plus there zooms, as on Windows).
  const bracket = (sign: string) => e.key === undefined || e.key === sign;
  if (e.metaKey && !e.shiftKey && e.code === 'BracketLeft' && bracket('[')) return 'back';
  if (e.metaKey && !e.shiftKey && e.code === 'BracketRight' && bracket(']')) return 'forward';
  return windowsPaneKey({
    code: e.code,
    key: e.key,
    ctrlKey: e.metaKey,
    metaKey: false,
    altKey: false,
    shiftKey: e.shiftKey,
  });
}

function windowsPaneKey(e: PaneKeyEvent): PaneKey | null {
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

/** A point (client pixels) is where the page shows. */
export function overPage(
  slot: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>,
  x: number,
  y: number,
): boolean {
  return x >= slot.left && x < slot.right && y >= slot.top && y < slot.bottom;
}

/**
 * Whether the app's webview may show its own menu at `target` in the browser's view: only a text
 * field's editing menu, and only in a build whose webview has no inspector of its own (in a
 * development build that menu has the app's Inspect).
 */
export function appMenuShown(target: EventTarget | null, devBuild: boolean): boolean {
  if (devBuild || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type);
}

/** The kinds of `<input>` the engine's editing menu is for. */
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);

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

/** Two rectangles share some of their area; one without an area touches nothing. */
export const touches = (a: Rect, b: Rect): boolean =>
  a.width > 0 &&
  a.height > 0 &&
  b.width > 0 &&
  b.height > 0 &&
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/**
 * The pane's rectangle in its slot for an engine that cuts no holes: whole, minus what stays over it
 * (`cuts`: notices at the bottom). Null when nothing sensible is left.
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

/** How much of a download has arrived, 0 to 1; null while its size is not known. */
export function downloadShare(d: Pick<DownloadInfo, 'received' | 'total'>): number | null {
  const received = d.received ?? 0;
  if (!d.total || d.total <= 0) return null;
  return Math.min(1, Math.max(0, received / d.total));
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** In `unit`s with one decimal, without a decimal that says nothing: "2.4", "18". */
const inUnit = (bytes: number, unit: number) => (bytes / unit).toFixed(1).replace(/\.0$/u, '');

/** A size as the strips say it: "4.4 GB", "2.4 MB", "18 MB", "88 KB", "512 B". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < GB) return `${inUnit(bytes, MB)} MB`;
  return `${inUnit(bytes, GB)} GB`;
}

/** What has arrived of a download, in the unit of its whole size: "1.2" of "2.4 MB". */
export function sizeDone(received: number, total: number): string {
  if (total >= GB) return inUnit(received, GB);
  if (total >= MB) return inUnit(received, MB);
  if (total >= 1024) return String(Math.round(received / 1024));
  return String(received);
}

/**
 * Whether the pane's own keys act on an event: one that came from a page, or one
 * typed in the browser's view, or any while the page stands alone. Beside a chat the chat's column
 * keeps its keys.
 */
export function paneHasKeys(beside: boolean, fromPage: boolean): boolean {
  if (fromPage || !beside) return true;
  const at = typeof document === 'undefined' ? null : document.activeElement;
  return at instanceof Element && at.closest('[data-browser-view]') !== null;
}

/**
 * Whether an Esc of the app's own stops the loading page of the view `id`: the
 * focus is in that view, or nowhere, as after going from the address. An Esc on a control elsewhere,
 * the side bar's or the tabs', is that control's.
 */
export function escInView(id: string): boolean {
  const at = typeof document === 'undefined' ? null : document.activeElement;
  if (!at || at === at.ownerDocument.body) return true;
  return at.closest<HTMLElement>('[data-browser-view]')?.dataset.browserView === id;
}
