// What keys do (docs/design/redesign/shell.md 2.14, 5.4): every action with its default chord.
// The two groups are the Keyboard page's, in its order, and can be bound to other chords
// (stores/keymap.svelte.ts). The rest are fixed and not listed there.

import type { MessageKey } from '$lib/i18n/index.svelte';

/** The actions the Keyboard page lists; the core knows the same ids (settings.rs `ui.keymap`). */
export type BindableId =
  | 'newChat'
  | 'search'
  | 'leftSide'
  | 'rightSide'
  | 'terminal'
  | 'git'
  | 'browser'
  | 'findFile'
  | 'nextNeedsYou'
  | 'chat.send'
  | 'chat.newLine'
  | 'card.allow'
  | 'card.deny'
  | 'chat.stop';

type TabDigit = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type FixedId =
  | 'commands'
  | 'settings'
  | 'findInFiles'
  | 'filesPanel'
  | 'closeTab'
  | 'reopenTab'
  | 'nextRecent'
  | 'prevRecent'
  | 'nextTab'
  | 'prevTab'
  | 'chatTab'
  | `tab${TabDigit}`
  | 'save';

export type ActionId = BindableId | FixedId;

/**
 * `everywhere`: the whole window. `chat`: only in the chat on screen, while the focus is in its
 * column; the chat area handles them.
 */
export type ActionGroup = 'everywhere' | 'chat';

export interface BindableAction {
  readonly id: BindableId;
  readonly label: MessageKey;
  readonly group: ActionGroup;
  /** The default chord (keys/chord.ts `parseChord`). */
  readonly chord: string;
  /** Chords that always do the same, whatever the action is bound to. */
  readonly aliases?: readonly string[];
}

export interface FixedAction {
  readonly id: FixedId;
  readonly group: null;
  readonly chord: string;
  readonly aliases?: readonly string[];
  /** A page in the browser keeps the chord: the action has nothing to do while one shows. */
  readonly pageKeeps?: boolean;
}

export const BINDABLE_ACTIONS: readonly BindableAction[] = [
  {
    id: 'newChat',
    label: 'shell.key.newChat',
    group: 'everywhere',
    chord: 'Ctrl+KeyN',
    aliases: ['Ctrl+Shift+KeyN'],
  },
  { id: 'search', label: 'shell.key.search', group: 'everywhere', chord: 'Ctrl+KeyK' },
  { id: 'leftSide', label: 'shell.key.leftSide', group: 'everywhere', chord: 'Ctrl+KeyB' },
  { id: 'rightSide', label: 'shell.key.rightSide', group: 'everywhere', chord: 'Ctrl+Alt+KeyB' },
  { id: 'terminal', label: 'shell.key.terminal', group: 'everywhere', chord: 'Ctrl+Backquote' },
  { id: 'git', label: 'shell.key.git', group: 'everywhere', chord: 'Ctrl+Shift+KeyG' },
  { id: 'browser', label: 'shell.key.browser', group: 'everywhere', chord: 'Ctrl+Shift+KeyB' },
  { id: 'findFile', label: 'shell.key.findFile', group: 'everywhere', chord: 'Ctrl+KeyP' },
  { id: 'nextNeedsYou', label: 'shell.key.nextNeedsYou', group: 'everywhere', chord: 'Ctrl+KeyJ' },
  { id: 'chat.send', label: 'shell.key.send', group: 'chat', chord: 'Enter' },
  { id: 'chat.newLine', label: 'shell.key.newLine', group: 'chat', chord: 'Shift+Enter' },
  { id: 'card.allow', label: 'shell.key.allow', group: 'chat', chord: 'Ctrl+Enter' },
  { id: 'card.deny', label: 'shell.key.deny', group: 'chat', chord: 'Ctrl+Backspace' },
  { id: 'chat.stop', label: 'shell.key.stop', group: 'chat', chord: 'Ctrl+Period' },
];

const DIGITS: readonly TabDigit[] = [2, 3, 4, 5, 6, 7, 8, 9];

export const FIXED_ACTIONS: readonly FixedAction[] = [
  // Search with `>`: the commands.
  { id: 'commands', group: null, chord: 'Ctrl+Shift+KeyP' },
  { id: 'settings', group: null, chord: 'Ctrl+Comma' },
  { id: 'findInFiles', group: null, chord: 'Ctrl+Shift+KeyF' },
  { id: 'filesPanel', group: null, chord: 'Ctrl+Shift+KeyE' },
  { id: 'closeTab', group: null, chord: 'Ctrl+KeyW', aliases: ['Ctrl+F4'] },
  { id: 'reopenTab', group: null, chord: 'Ctrl+Shift+KeyT' },
  { id: 'nextRecent', group: null, chord: 'Ctrl+Tab' },
  { id: 'prevRecent', group: null, chord: 'Ctrl+Shift+Tab' },
  { id: 'nextTab', group: null, chord: 'Ctrl+PageDown' },
  { id: 'prevTab', group: null, chord: 'Ctrl+PageUp' },
  { id: 'chatTab', group: null, chord: 'Ctrl+Digit1' },
  ...DIGITS.map((n): FixedAction => ({ id: `tab${n}`, group: null, chord: `Ctrl+Digit${n}` })),
  // The editor's; a page may save with it.
  { id: 'save', group: null, chord: 'Ctrl+KeyS', pageKeeps: true },
];

/**
 * Chords nothing may be bound to besides the fixed ones: the system's, text editing's, and Copy
 * and Paste of a terminal, where Ctrl+Shift chords act.
 */
export const KEPT_CHORDS: readonly string[] = [
  'Alt+F4',
  'Shift+F10',
  ...['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyY', 'KeyZ'].map((code) => `Ctrl+${code}`),
  ...['KeyC', 'KeyV'].map((code) => `Ctrl+Shift+${code}`),
];

/** The tab a `tabN` action means, 1-based; null for every other action. */
export function tabNumber(id: string): number | null {
  const m = /^tab(\d)$/u.exec(id);
  return m ? Number(m[1]) : null;
}
