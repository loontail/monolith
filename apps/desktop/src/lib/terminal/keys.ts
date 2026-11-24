// What a key does while a terminal has focus (docs/design/ui-sessions.md 2, brief 8.7).
// Every key belongs to the PTY except:
//   - the reserved Ctrl+Shift chords of the app (palette, new chat; since W3-13 phase B also
//     Files, reopen a tab and the previous tab; since W4-05 Search; since W4-08b the browser
//     tab), which go to the window;
//   - Ctrl+` (the terminal panel's toggle, W3-15) and the tab switchers Ctrl+Tab,
//     Ctrl+PageUp and Ctrl+PageDown (W3-13), which go to the window;
//   - Ctrl+C with a selection, Ctrl+Shift+C: copy (Ctrl+C without a selection sends ^C);
//   - Ctrl+V, Ctrl+Shift+V, Shift+Insert: paste (the browser's paste event, which xterm.js
//     turns into a bracketed paste when the program asked for it).
// Paste is a user action like typing: the bytes reach the PTY only through onData.

export type TerminalKeyAction = 'pty' | 'copy' | 'paste' | 'app';

export type TerminalKeyLike = Pick<
  KeyboardEvent,
  'type' | 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'
>;

/** Ctrl+Shift chords the window keeps while a terminal has focus (brief 8.7). */
const RESERVED_CTRL_SHIFT = new Set(['KeyP', 'KeyN', 'KeyE', 'KeyT', 'Tab', 'KeyF', 'KeyB']);
/** Ctrl chords the window keeps there: the panel's toggle and the tab switchers. */
const RESERVED_CTRL = new Set(['Backquote', 'Tab', 'PageUp', 'PageDown']);

export function terminalKeyAction(e: TerminalKeyLike, hasSelection: boolean): TerminalKeyAction {
  if (e.metaKey || e.altKey) return 'pty';
  if (e.ctrlKey && !e.shiftKey && RESERVED_CTRL.has(e.code)) return 'app';
  if (e.ctrlKey && e.shiftKey) {
    if (RESERVED_CTRL_SHIFT.has(e.code)) return 'app';
    if (e.code === 'KeyC') return 'copy';
    if (e.code === 'KeyV') return 'paste';
    return 'pty';
  }
  if (e.ctrlKey) {
    if (e.code === 'KeyC') return hasSelection ? 'copy' : 'pty';
    if (e.code === 'KeyV') return 'paste';
    return 'pty';
  }
  if (e.shiftKey && e.code === 'Insert') return 'paste';
  return 'pty';
}

/**
 * The xterm.js custom key handler's answer: true lets xterm.js turn the key into PTY input,
 * false leaves it to the browser (paste event) or the window (shortcuts, copy).
 */
export function xtermHandlesKey(action: TerminalKeyAction): boolean {
  return action === 'pty';
}

/** Right-click: copy a selection (and clear it), otherwise paste, as in Windows Terminal. */
export function contextMenuAction(hasSelection: boolean): 'copy' | 'paste' {
  return hasSelection ? 'copy' : 'paste';
}
