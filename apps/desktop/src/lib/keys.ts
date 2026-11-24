// Window-level shortcuts (brief 8.7; the key table of docs/design/ide-layout.md §11).
// Physical key codes keep them working in any keyboard layout (Ctrl+Shift+P is Ctrl+Shift+З
// on a Russian layout).
//
// While a terminal has focus every key belongs to the PTY except the reserved Ctrl+Shift
// chords, Ctrl+` (the terminal panel's toggle, W3-15) and the tab switchers (Ctrl+Tab,
// Ctrl+PageUp, Ctrl+PageDown, which shells do not use): Ctrl+K, Ctrl+B, Ctrl+W and Ctrl+,
// belong to the program there (Claude Code's sign-in, the user's shell), so they only act
// elsewhere. Ctrl+J stays the composer's newline; Ctrl+Shift+M is left for W6-02's mode menu.
// Ctrl+P (quick open, W4-05) acts only outside a terminal: a shell's history keeps it.

type TabDigit = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type Shortcut =
  | 'palette'
  | 'settings'
  | 'sidebar'
  | 'newChat'
  | 'terminal'
  | 'panel'
  | 'files'
  | 'git'
  | 'search'
  | 'quickOpen'
  | 'browser'
  | 'closeTab'
  | 'save'
  | 'reopenTab'
  | 'nextRecent'
  | 'prevRecent'
  | 'nextTab'
  | 'prevTab'
  | 'chatTab'
  | `tab${TabDigit}`
  | 'escape';

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

/** Key caps shown in tooltips, menus and the palette (R4: nowhere else). */
export const SHORTCUT_KEYS: Readonly<
  Record<Exclude<Shortcut, 'escape' | `tab${TabDigit}`>, readonly string[]>
> = {
  palette: ['Ctrl', 'K'],
  settings: ['Ctrl', ','],
  sidebar: ['Ctrl', 'B'],
  newChat: ['Ctrl', 'Shift', 'N'],
  terminal: ['Ctrl', '`'],
  panel: ['Ctrl', 'Alt', 'B'],
  files: ['Ctrl', 'Shift', 'E'],
  git: ['Ctrl', 'Shift', 'G'],
  search: ['Ctrl', 'Shift', 'F'],
  quickOpen: ['Ctrl', 'P'],
  browser: ['Ctrl', 'Shift', 'B'],
  closeTab: ['Ctrl', 'W'],
  save: ['Ctrl', 'S'],
  reopenTab: ['Ctrl', 'Shift', 'T'],
  nextRecent: ['Ctrl', 'Tab'],
  prevRecent: ['Ctrl', 'Shift', 'Tab'],
  nextTab: ['Ctrl', 'PageDown'],
  prevTab: ['Ctrl', 'PageUp'],
  chatTab: ['Ctrl', '1'],
};

/** The Ctrl+Shift chords: they act everywhere, a focused terminal included. */
const CTRL_SHIFT: Readonly<Record<string, Shortcut>> = {
  KeyP: 'palette',
  KeyN: 'newChat',
  KeyE: 'files',
  KeyG: 'git',
  KeyF: 'search',
  KeyT: 'reopenTab',
  // W4-08b: the browser tab and back.
  KeyB: 'browser',
  Tab: 'prevRecent',
};

export function shortcutFor(e: KeyLike, terminalFocused = false): Shortcut | null {
  if (e.metaKey) return null;
  if (e.altKey) {
    // Ctrl+Alt+B: the context panel (VS Code's secondary side bar), the one Alt chord.
    if (e.ctrlKey && !e.shiftKey && e.code === 'KeyB' && !terminalFocused) return 'panel';
    return null;
  }
  if (e.ctrlKey && e.shiftKey) return CTRL_SHIFT[e.code] ?? null;
  if (e.ctrlKey) {
    // The physical key left of 1 (` on US, ё on Russian layouts).
    if (e.code === 'Backquote') return 'terminal';
    if (e.code === 'Tab') return 'nextRecent';
    if (e.code === 'PageDown') return 'nextTab';
    if (e.code === 'PageUp') return 'prevTab';
    if (terminalFocused) return null;
    if (e.code === 'KeyK') return 'palette';
    // W4-05: quick open (the browser's print dialog never opens).
    if (e.code === 'KeyP') return 'quickOpen';
    if (e.code === 'Comma') return 'settings';
    if (e.code === 'KeyB') return 'sidebar';
    if (e.code === 'KeyW' || e.code === 'F4') return 'closeTab';
    // W3-14: the file tab on screen saves (nothing happens in a chat tab).
    if (e.code === 'KeyS') return 'save';
    if (e.code === 'Digit1') return 'chatTab';
    const digit = /^Digit([2-9])$/u.exec(e.code)?.[1];
    if (digit) return `tab${Number(digit) as TabDigit}`;
    return null;
  }
  if (!e.shiftKey && e.key === 'Escape') return 'escape';
  return null;
}

/** The tab a `tabN` shortcut means, 1-based. */
export function tabNumber(shortcut: Shortcut): number | null {
  const m = /^tab(\d)$/u.exec(shortcut);
  return m ? Number(m[1]) : null;
}
