// Window-level shortcuts (brief 8.7). Physical key codes keep them working in any
// keyboard layout (Ctrl+Shift+P is Ctrl+Shift+З on a Russian layout).
//
// While a terminal has focus every key belongs to the PTY except the reserved Ctrl+Shift
// chords and Ctrl+` (the terminal panel's toggle, W3-15): Ctrl+K, Ctrl+B and Ctrl+, belong
// to the program there (Claude Code's sign-in, the user's shell), so they only act elsewhere.

export type Shortcut = 'palette' | 'settings' | 'sidebar' | 'newChat' | 'terminal' | 'escape';

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>;

/** Key caps shown in tooltips, menus and the palette (R4: nowhere else). */
export const SHORTCUT_KEYS: Readonly<Record<Exclude<Shortcut, 'escape'>, readonly string[]>> = {
  palette: ['Ctrl', 'K'],
  settings: ['Ctrl', ','],
  sidebar: ['Ctrl', 'B'],
  newChat: ['Ctrl', 'Shift', 'N'],
  terminal: ['Ctrl', '`'],
};

export function shortcutFor(e: KeyLike, terminalFocused = false): Shortcut | null {
  if (e.altKey || e.metaKey) return null;
  if (e.ctrlKey && e.shiftKey) {
    if (e.code === 'KeyP') return 'palette';
    if (e.code === 'KeyN') return 'newChat';
    return null;
  }
  if (e.ctrlKey) {
    // The physical key left of 1 (` on US, ё on Russian layouts).
    if (e.code === 'Backquote') return 'terminal';
    if (terminalFocused) return null;
    if (e.code === 'KeyK') return 'palette';
    if (e.code === 'Comma') return 'settings';
    if (e.code === 'KeyB') return 'sidebar';
    return null;
  }
  if (!e.shiftKey && e.key === 'Escape') return 'escape';
  return null;
}
