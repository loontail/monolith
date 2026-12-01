// Key chords: parsing, writing, matching and showing
// them. A chord names the physical key (`KeyG`), so it works in any keyboard layout (Ctrl+K is
// Ctrl+Л on a Russian one); the caps show the letter the user's own layout has on that key.
//
// `ctrl` is the primary modifier: Ctrl on Windows and Linux, ⌘ on macOS, so a chord is
// written, stored and bound the same on every OS. On macOS, Tab and ` keep the Control key
// (⌘Tab and ⌘` belong to the system), and Control with any other key is never a chord: it is
// the terminal's control key and text editing's (⌃A, ⌃E, ⌃K).

import type { Chord as EngineChord } from '$lib/ipc/bindings';
import { isMac } from '$lib/platform';

export interface Chord {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  /** The physical key (`KeyboardEvent.code`). */
  readonly code: string;
}

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'> & {
  getModifierState?: (key: string) => boolean;
};

/** Keys an action may be bound to (the core checks the same list, settings.rs `ui.keymap`). */
const BINDABLE =
  /^(?:Key[A-Z]|Digit\d|F(?:[1-9]|1[0-2])|Backquote|Comma|Period|Slash|Backspace|Enter|Space|Arrow(?:Up|Down|Left|Right))$/u;
/** Keys of the fixed chords besides those. */
const FIXED = new Set(['Tab', 'PageUp', 'PageDown']);

export const bindableKey = (code: string): boolean => BINDABLE.test(code);
export const isFunctionKey = (code: string): boolean => /^F(?:[1-9]|1[0-2])$/u.test(code);

/** Reads `Ctrl+Alt+Shift+KeyG`; null for anything else. */
export function parseChord(text: string): Chord | null {
  const m = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Za-z0-9]+)$/u.exec(text);
  const code = m?.[4] ?? '';
  if (!m || !(BINDABLE.test(code) || FIXED.has(code))) return null;
  return { ctrl: !!m[1], alt: !!m[2], shift: !!m[3], code };
}

/** A chord the source of this app writes: wrong text is a programming error. */
export function chord(text: string): Chord {
  const parsed = parseChord(text);
  if (!parsed) throw new Error(`not a chord: ${text}`);
  return parsed;
}

/** The one spelling of a chord: what is stored and compared. */
export function formatChord(c: Chord): string {
  return `${c.ctrl ? 'Ctrl+' : ''}${c.alt ? 'Alt+' : ''}${c.shift ? 'Shift+' : ''}${c.code}`;
}

/**
 * AltGr is held: the key types a character. Windows reports it as Ctrl+Alt, and it never counts
 * as that.
 */
export function isAltGraph(e: KeyLike): boolean {
  return e.getModifierState?.('AltGraph') === true;
}

/** The keys whose primary modifier is the Control key on macOS too. */
const CONTROL_ON_MAC = new Set(['Tab', 'Backquote']);

/** The primary modifier of a chord on `code` is the Control key, not ⌘. */
export function primaryIsControl(code: string): boolean {
  return !isMac() || CONTROL_ON_MAC.has(code);
}

/**
 * The chord a key press is, or null: the system's key (Windows; on macOS ⌘ is the primary
 * modifier), AltGr, Control with a key of its own on macOS, or no key of its own.
 */
export function chordOf(e: KeyLike): Chord | null {
  if (isAltGraph(e) || e.code === '') return null;
  // The numeric pad's Enter is Enter.
  const code = e.code === 'NumpadEnter' ? 'Enter' : e.code;
  if (/^(?:Control|Shift|Alt|Meta|OS)(?:Left|Right)$/u.test(code)) return null;
  const [primary, other] = primaryIsControl(code) ? [e.ctrlKey, e.metaKey] : [e.metaKey, e.ctrlKey];
  if (other) return null;
  return { ctrl: primary, alt: e.altKey, shift: e.shiftKey, code };
}

/**
 * The chords that act while a terminal has the focus, whatever they are bound to. On Windows:
 * Ctrl+Shift chords, Ctrl+` and the tab switchers; every other key belongs to the program in
 * it. On macOS every ⌘ chord (the program never gets ⌘) and ⌃` and the tab switchers.
 */
export function isTerminalChord(c: Chord): boolean {
  if (!c.ctrl || c.alt) return false;
  if (isMac()) return true;
  return c.shift || c.code === 'Backquote' || FIXED.has(c.code);
}

/** What a key is called on a US keyboard, where its code is not the name. */
const NAMES: Readonly<Record<string, string>> = {
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

/** The name of a key; `labels` are the user's own (the Keyboard Map of the layout). */
function keyCap(code: string, labels?: ReadonlyMap<string, string>): string {
  const label = labels?.get(code);
  // A layout without a name for the key (a dead key) falls back to the physical one.
  if (label && label.trim() !== '' && label.length <= 2) return label.toLocaleUpperCase();
  return NAMES[code] ?? /^(?:Key|Digit)(.)$/u.exec(code)?.[1] ?? code;
}

/**
 * The caps of a chord, as drawn: `Ctrl`, `Alt`, `Shift`, then the key; on macOS the system's
 * symbols in its order, `⌃`, `⌥`, `⇧`, `⌘`.
 */
export function capsOf(c: Chord, labels?: ReadonlyMap<string, string>): string[] {
  const key = keyCap(c.code, labels);
  if (isMac()) {
    const control = c.ctrl && primaryIsControl(c.code);
    return [
      ...(control ? ['⌃'] : []),
      ...(c.alt ? ['⌥'] : []),
      ...(c.shift ? ['⇧'] : []),
      ...(c.ctrl && !control ? ['⌘'] : []),
      key,
    ];
  }
  return [...(c.ctrl ? ['Ctrl'] : []), ...(c.alt ? ['Alt'] : []), ...(c.shift ? ['Shift'] : []), key];
}

// ---- The browser engine ----

/** Windows virtual-key codes of the named keys a chord can have. */
const VIRTUAL: Readonly<Record<string, number>> = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0d,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Comma: 0xbc,
  Period: 0xbe,
  Slash: 0xbf,
  Backquote: 0xc0,
  // Keys of the browser pane only.
  Numpad0: 0x60,
  NumpadAdd: 0x6b,
  NumpadSubtract: 0x6d,
  Equal: 0xbb,
  Minus: 0xbd,
  // Back and forward on macOS (⌘[ and ⌘]).
  BracketLeft: 0xdb,
  BracketRight: 0xdd,
};

function virtualKey(code: string): number | null {
  const letter = /^(?:Key|Digit)(.)$/u.exec(code)?.[1];
  if (letter) return letter.charCodeAt(0);
  const f = /^F(\d+)$/u.exec(code)?.[1];
  if (f) return 0x6f + Number(f);
  return VIRTUAL[code] ?? null;
}

/**
 * Keys a page always keeps: in the chat they send, stop or answer a card, and
 * a key pressed in a page must never do that beside it. The core refuses them too.
 */
const PAGE_KEYS = new Set(['Enter', 'Backspace', 'Escape', 'Delete', 'Space', 'Period']);

/** Whether a page may hand this chord to the app: never a key the page keeps, never a bare one. */
export function pageMayHand(c: Chord): boolean {
  return !PAGE_KEYS.has(c.code) && (c.ctrl || c.alt || isFunctionKey(c.code));
}

/** The chord as the engine knows it; null for one a page keeps. */
export function engineChord(c: Chord): EngineChord | null {
  const key = virtualKey(c.code);
  return key === null || !pageMayHand(c) ? null : { ctrl: c.ctrl, shift: c.shift, alt: c.alt, key };
}

/** The physical key behind a virtual-key code the engine reports; null for one it never hands over. */
export function codeOfVirtualKey(key: number): string | null {
  if (key >= 0x41 && key <= 0x5a) return `Key${String.fromCharCode(key)}`;
  if (key >= 0x30 && key <= 0x39) return `Digit${String.fromCharCode(key)}`;
  if (key >= 0x70 && key <= 0x7b) return `F${key - 0x6f}`;
  const named = Object.entries(VIRTUAL).find(([, value]) => value === key)?.[0] ?? null;
  return named !== null && PAGE_KEYS.has(named) ? null : named;
}
