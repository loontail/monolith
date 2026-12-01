import { afterEach, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { useOs } from '$lib/platform';
import { BINDABLE_ACTIONS, FIXED_ACTIONS, KEPT_CHORDS, keptChords, tabNumber } from './actions';
import {
  bindableKey,
  capsOf,
  chord,
  chordOf,
  codeOfVirtualKey,
  engineChord,
  formatChord,
  isTerminalChord,
  pageMayHand,
  parseChord,
  type KeyLike,
} from './chord';

const press = (init: Partial<KeyLike>): KeyLike => ({
  key: '',
  code: '',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init,
});

describe('chords', () => {
  it('are written one way and read back', () => {
    for (const text of [
      'Ctrl+KeyK',
      'Ctrl+Alt+KeyB',
      'Ctrl+Alt+Shift+F12',
      'Enter',
      'Shift+Enter',
      'Ctrl+Tab',
    ])
      expect(formatChord(chord(text)), text).toBe(text);
    expect(parseChord('Ctrl+Shift+KeyG')).toEqual({ ctrl: true, alt: false, shift: true, code: 'KeyG' });
    for (const text of [
      '',
      'Ctrl+',
      'Shift+Ctrl+KeyG',
      'Meta+KeyK',
      'Ctrl+K',
      'Ctrl+KeyÄ',
      'Ctrl+F13',
      'Ctrl+Digit10',
      'Escape',
      'Ctrl+Delete',
      'ctrl+KeyK',
      'Ctrl+KeyK ',
    ])
      expect(parseChord(text), text).toBeNull();
    expect(() => chord('nonsense')).toThrow(/not a chord/);
  });

  it('come from the physical key, in any layout', () => {
    expect(chordOf(press({ key: 'л', code: 'KeyK', ctrlKey: true }))).toEqual(chord('Ctrl+KeyK'));
    expect(chordOf(press({ key: 'ё', code: 'Backquote', ctrlKey: true }))).toEqual(chord('Ctrl+Backquote'));
    expect(chordOf(press({ key: 'Enter', code: 'NumpadEnter' }))).toEqual(chord('Enter'));
  });

  it('are never the system’s key, a modifier alone or AltGr', () => {
    expect(chordOf(press({ code: 'KeyK', metaKey: true, ctrlKey: true }))).toBeNull();
    for (const code of ['ControlLeft', 'ControlRight', 'ShiftLeft', 'AltRight', 'MetaLeft', ''])
      expect(chordOf(press({ code, ctrlKey: true })), code).toBeNull();
    const altGr = { getModifierState: (key: string) => key === 'AltGraph' };
    expect(chordOf(press({ code: 'KeyB', ctrlKey: true, altKey: true, ...altGr }))).toBeNull();
    const ctrlAlt = { getModifierState: () => false };
    expect(chordOf(press({ code: 'KeyB', ctrlKey: true, altKey: true, ...ctrlAlt }))).toEqual(
      chord('Ctrl+Alt+KeyB'),
    );
  });

  it('show as caps, with the letter the layout has on the key', () => {
    expect(capsOf(chord('Ctrl+KeyK'))).toEqual(['Ctrl', 'K']);
    expect(capsOf(chord('Ctrl+Alt+Shift+Digit4'))).toEqual(['Ctrl', 'Alt', 'Shift', '4']);
    expect(capsOf(chord('Ctrl+Backquote'))).toEqual(['Ctrl', '`']);
    expect(capsOf(chord('Ctrl+Period'))).toEqual(['Ctrl', '.']);
    expect(capsOf(chord('Alt+ArrowLeft'))).toEqual(['Alt', 'Left']);
    expect(capsOf(chord('F5'))).toEqual(['F5']);
    expect(capsOf(chord('Ctrl+Backspace'))).toEqual(['Ctrl', 'Backspace']);
    const azerty = new Map([
      ['KeyQ', 'a'],
      ['Backquote', '²'],
      ['Space', ' '],
    ]);
    expect(capsOf(chord('Ctrl+KeyQ'), azerty)).toEqual(['Ctrl', 'A']);
    expect(capsOf(chord('Ctrl+Backquote'), azerty)).toEqual(['Ctrl', '²']);
    expect(capsOf(chord('Ctrl+Space'), azerty)).toEqual(['Ctrl', 'Space']);
    expect(capsOf(chord('Ctrl+KeyW'), azerty)).toEqual(['Ctrl', 'W']);
  });

  it('that act in a terminal: Ctrl+Shift ones, Ctrl+Backquote and the tab switchers', () => {
    const acts = (text: string) => isTerminalChord(chord(text));
    for (const text of [
      'Ctrl+Shift+KeyG',
      'Ctrl+Backquote',
      'Ctrl+Tab',
      'Ctrl+Shift+Tab',
      'Ctrl+PageUp',
      'Ctrl+PageDown',
    ])
      expect(acts(text), text).toBe(true);
    for (const text of [
      'Ctrl+KeyK',
      'Ctrl+Alt+KeyB',
      'Ctrl+Alt+Shift+KeyB',
      'Alt+KeyB',
      'F5',
      'Enter',
      'Ctrl+Digit1',
      'Shift+KeyA',
    ])
      expect(acts(text), text).toBe(false);
  });
});

describe('chords on macOS', () => {
  afterEach(() => useOs(null));

  it('take ⌘ as the primary modifier, and Control only with Tab and `', () => {
    useOs('macos');
    expect(chordOf(press({ key: 'л', code: 'KeyK', metaKey: true }))).toEqual(chord('Ctrl+KeyK'));
    expect(chordOf(press({ code: 'KeyB', metaKey: true, altKey: true }))).toEqual(chord('Ctrl+Alt+KeyB'));
    expect(chordOf(press({ code: 'Backquote', ctrlKey: true }))).toEqual(chord('Ctrl+Backquote'));
    expect(chordOf(press({ code: 'Tab', ctrlKey: true, shiftKey: true }))).toEqual(chord('Ctrl+Shift+Tab'));
    expect(chordOf(press({ code: 'Enter' }))).toEqual(chord('Enter'));
    // Control with a key of its own is text editing's and the terminal's; ⌘Tab and ⌘` the system's.
    expect(chordOf(press({ code: 'KeyK', ctrlKey: true }))).toBeNull();
    expect(chordOf(press({ code: 'KeyK', ctrlKey: true, metaKey: true }))).toBeNull();
    expect(chordOf(press({ code: 'Tab', metaKey: true }))).toBeNull();
    expect(chordOf(press({ code: 'Backquote', metaKey: true }))).toBeNull();
  });

  it('show the system’s symbols in its order', () => {
    useOs('macos');
    expect(capsOf(chord('Ctrl+KeyK'))).toEqual(['⌘', 'K']);
    expect(capsOf(chord('Ctrl+Alt+Shift+KeyB'))).toEqual(['⌥', '⇧', '⌘', 'B']);
    expect(capsOf(chord('Ctrl+Backquote'))).toEqual(['⌃', '`']);
    expect(capsOf(chord('Ctrl+Shift+Tab'))).toEqual(['⌃', '⇧', 'Tab']);
    expect(capsOf(chord('Shift+Enter'))).toEqual(['⇧', 'Enter']);
  });

  it('act in a terminal with every ⌘ chord', () => {
    useOs('macos');
    expect(isTerminalChord(chord('Ctrl+KeyK'))).toBe(true);
    expect(isTerminalChord(chord('Ctrl+Backquote'))).toBe(true);
    expect(isTerminalChord(chord('Ctrl+Alt+KeyB'))).toBe(false);
    expect(isTerminalChord(chord('Shift+Enter'))).toBe(false);
  });

  it('keep Quit, Hide, Minimize and Redo besides the kept chords of Windows', () => {
    expect(keptChords()).toEqual(KEPT_CHORDS);
    useOs('macos');
    expect(keptChords()).toEqual([...KEPT_CHORDS, 'Ctrl+KeyQ', 'Ctrl+KeyH', 'Ctrl+KeyM', 'Ctrl+Shift+KeyZ']);
    const fixed = [...BINDABLE_ACTIONS, ...FIXED_ACTIONS].flatMap((a) => [a.chord, ...(a.aliases ?? [])]);
    for (const c of keptChords()) expect(fixed, c).not.toContain(c);
  });
});

describe('chords of the browser’s engine', () => {
  it('are virtual keys', () => {
    expect(engineChord(chord('Ctrl+Shift+KeyG'))).toEqual({ ctrl: true, shift: true, alt: false, key: 0x47 });
    expect(engineChord(chord('Ctrl+Digit9'))?.key).toBe(0x39);
    expect(engineChord(chord('F12'))?.key).toBe(0x7b);
    expect(engineChord(chord('Ctrl+Tab'))?.key).toBe(0x09);
    expect(engineChord(chord('Ctrl+PageDown'))?.key).toBe(0x22);
    expect(engineChord(chord('Ctrl+Comma'))?.key).toBe(0xbc);
    expect(engineChord(chord('Ctrl+Backquote'))?.key).toBe(0xc0);
    expect(engineChord(chord('Ctrl+Slash'))?.key).toBe(0xbf);
    expect(engineChord(chord('Alt+ArrowUp'))?.key).toBe(0x26);
  });

  it('are never the keys a page keeps, in no modifier, and never a bare key', () => {
    for (const code of ['Enter', 'Backspace', 'Space', 'Period'])
      for (const mods of ['', 'Shift+', 'Ctrl+', 'Alt+', 'Ctrl+Shift+', 'Ctrl+Alt+Shift+']) {
        expect(pageMayHand(chord(mods + code)), mods + code).toBe(false);
        expect(engineChord(chord(mods + code)), mods + code).toBeNull();
      }
    for (const text of ['KeyA', 'Shift+KeyA', 'Digit1', 'Comma', 'ArrowDown', 'Tab', 'PageUp'])
      expect(engineChord(chord(text)), text).toBeNull();
    expect(engineChord(chord('F3'))).not.toBeNull();
    expect(engineChord(chord('Shift+F3'))).not.toBeNull();
  });

  it('come back as the physical key', () => {
    for (const text of [
      'Ctrl+KeyA',
      'Ctrl+Digit0',
      'F1',
      'F12',
      'Ctrl+Tab',
      'Alt+ArrowRight',
      'Ctrl+Comma',
      'Ctrl+Slash',
    ]) {
      const c = chord(text);
      expect(codeOfVirtualKey(engineChord(c)?.key ?? 0), text).toBe(c.code);
    }
    // The browser pane's own, which nothing is bound to.
    for (const [key, code] of [
      [0x60, 'Numpad0'],
      [0x6b, 'NumpadAdd'],
      [0x6d, 'NumpadSubtract'],
      [0xbb, 'Equal'],
      [0xbd, 'Minus'],
    ] as const)
      expect([codeOfVirtualKey(key), parseChord(`Ctrl+${code}`)], code).toEqual([code, null]);
    // Nothing the page keeps comes back, and nothing unknown.
    for (const key of [0x08, 0x0d, 0x1b, 0x20, 0x2e, 0xbe, 0x7c, 0, 0xffff])
      expect(codeOfVirtualKey(key), String(key)).toBeNull();
  });
});

describe('actions', () => {
  it('are those of the Keyboard page, in its order, with its words', () => {
    const words = (group: string) =>
      BINDABLE_ACTIONS.filter((a) => a.group === group).map((a) => [en[a.label], ...capsOf(chord(a.chord))]);
    expect(words('everywhere')).toEqual([
      ['New chat', 'Ctrl', 'N'],
      ['Search', 'Ctrl', 'K'],
      ['Left side', 'Ctrl', 'B'],
      ['Right side', 'Ctrl', 'Alt', 'B'],
      ['Terminal', 'Ctrl', '`'],
      ['Git', 'Ctrl', 'Shift', 'G'],
      ['Browser', 'Ctrl', 'Shift', 'B'],
      ['Find a file', 'Ctrl', 'P'],
      ['Next chat that needs you', 'Ctrl', 'J'],
    ]);
    expect(words('chat')).toEqual([
      ['Send', 'Enter'],
      ['New line', 'Shift', 'Enter'],
      ['Allow once', 'Ctrl', 'Enter'],
      ['Deny', 'Ctrl', 'Backspace'],
      ['Stop', 'Ctrl', '.'],
    ]);
  });

  it('have one chord each, and every chord one action', () => {
    const all = [...BINDABLE_ACTIONS, ...FIXED_ACTIONS];
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
    const keys = [...all.flatMap((a) => [a.chord, ...(a.aliases ?? [])]), ...KEPT_CHORDS];
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of all)
      for (const key of [a.chord, ...(a.aliases ?? [])]) expect(formatChord(chord(key)), a.id).toBe(key);
    for (const a of BINDABLE_ACTIONS) expect(bindableKey(chord(a.chord).code), a.id).toBe(true);
  });

  it('act everywhere only with chords that reach them from a page too', () => {
    for (const a of BINDABLE_ACTIONS)
      expect(pageMayHand(chord(a.chord)), a.id).toBe(a.group === 'everywhere');
    for (const a of FIXED_ACTIONS) expect(pageMayHand(chord(a.chord)), a.id).toBe(true);
  });

  it('number the tabs', () => {
    expect(tabNumber('tab2')).toBe(2);
    expect(tabNumber('tab9')).toBe(9);
    expect(tabNumber('chatTab')).toBeNull();
    expect(tabNumber('newChat')).toBeNull();
  });
});
