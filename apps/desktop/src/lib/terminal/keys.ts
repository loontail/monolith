// What a key does while a terminal has focus (docs/design/redesign/shell.md 2.14, brief 8.7).
// Every key belongs to the PTY except:
//   - Ctrl+C with a selection, Ctrl+Shift+C: copy (Ctrl+C without a selection sends ^C);
//   - Ctrl+V, Ctrl+Shift+V, Shift+Insert: paste (the browser's paste event, which xterm.js
//     turns into a bracketed paste when the program asked for it);
//   - the chords that act in a terminal (Ctrl+Shift ones, Ctrl+`, the tab switchers) while one
//     of the app's actions is bound to them: they go to the window.
// Paste is a user action like typing: the bytes reach the PTY only through onData.

import { chordOf, isTerminalChord } from '$lib/keys/chord';

export type TerminalKeyAction = 'pty' | 'copy' | 'paste' | 'app';

export type TerminalKeyLike = Pick<
  KeyboardEvent,
  'type' | 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'
> & { getModifierState?: (key: string) => boolean };

/** `bound`: one of the app's actions has this chord in a terminal (stores/keymap.svelte.ts). */
export function terminalKeyAction(
  e: TerminalKeyLike,
  hasSelection: boolean,
  bound: (e: TerminalKeyLike) => boolean,
): TerminalKeyAction {
  if (e.metaKey || e.altKey) return 'pty';
  if (e.ctrlKey && e.shiftKey) {
    if (e.code === 'KeyC') return 'copy';
    if (e.code === 'KeyV') return 'paste';
  }
  const pressed = chordOf(e);
  if (pressed && isTerminalChord(pressed)) return bound(e) ? 'app' : 'pty';
  if (e.ctrlKey && !e.shiftKey) {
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
