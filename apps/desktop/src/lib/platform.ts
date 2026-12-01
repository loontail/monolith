// The OS the window runs on, and what differs with it in the page.
//
// It is read from the webview's own user agent: WebView2 on Windows says `Windows NT`,
// WKWebView on macOS `Macintosh`, WebKitGTK on Linux `X11`/`Linux`. Anything else, and the test
// DOMs (jsdom, happy-dom), which name the machine they run on, counts as Windows, the platform the
// app was built on, so tests answer the same on every machine; a test of the other platforms sets
// one with `useOs` and puts it back with `useOs(null)`.

export type Os = 'windows' | 'macos' | 'linux';

/** The OS a user agent names; Windows when it names none of the three. */
export function osOf(userAgent: string): Os {
  if (/\b(?:HappyDOM|jsdom)\b/u.test(userAgent)) return 'windows';
  if (/\bMacintosh\b|\bMac OS X\b/u.test(userAgent)) return 'macos';
  if (/\bWindows NT\b/u.test(userAgent)) return 'windows';
  if (/\bX11\b|\bLinux\b/u.test(userAgent) && !/\bAndroid\b/u.test(userAgent)) return 'linux';
  return 'windows';
}

const detected: Os = osOf(typeof navigator === 'undefined' ? '' : navigator.userAgent);
let chosen: Os | null = null;

/** The OS this window runs on. */
export function currentOs(): Os {
  return chosen ?? detected;
}

/** macOS: ⌘ is the app's modifier, the window has the system's traffic lights. */
export function isMac(): boolean {
  return currentOs() === 'macos';
}

/** Tests only: answer as `os` until `useOs(null)`. */
export function useOs(os: Os | null): void {
  chosen = os;
}

/**
 * The origin of one of the app's own protocols. Tauri serves a custom scheme as
 * `http://<scheme>.localhost` on Windows (WebView2 cannot register a scheme of its own for
 * fetches) and as `<scheme>://localhost` on macOS and Linux.
 */
export function schemeOrigin(scheme: string, os: Os = currentOs()): string {
  return os === 'windows' ? `http://${scheme}.localhost` : `${scheme}://localhost`;
}

/** The other of Ctrl and ⌘ is held: ⌘ (the Windows key) on Windows and Linux, Control on macOS. */
export function otherKey(e: Pick<MouseEvent | KeyboardEvent, 'ctrlKey' | 'metaKey'>): boolean {
  return isMac() ? e.ctrlKey : e.metaKey;
}

/**
 * The primary modifier is held: Ctrl on Windows and Linux, ⌘ on macOS. For a click (open
 * beside, add to a selection) and for the few keys that are not chords of the keymap.
 */
export function primaryKey(e: Pick<MouseEvent | KeyboardEvent, 'ctrlKey' | 'metaKey'>): boolean {
  return isMac() ? e.metaKey : e.ctrlKey;
}
