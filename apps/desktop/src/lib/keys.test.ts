import { describe, expect, it } from 'vitest';
import { shortcutFor, tabNumber, type KeyLike } from './keys';
import { terminalKeyAction } from './terminal/keys';

const key = (init: Partial<KeyLike>): KeyLike => ({
  key: '',
  code: '',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init,
});

describe('shortcutFor', () => {
  it('maps the chords by physical key, in any layout', () => {
    expect(shortcutFor(key({ key: 'k', code: 'KeyK', ctrlKey: true }))).toBe('palette');
    // Russian layout: the same physical keys produce other letters.
    expect(shortcutFor(key({ key: 'л', code: 'KeyK', ctrlKey: true }))).toBe('palette');
    expect(shortcutFor(key({ key: 'З', code: 'KeyP', ctrlKey: true, shiftKey: true }))).toBe('palette');
    expect(shortcutFor(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }))).toBe('palette');
    expect(shortcutFor(key({ key: ',', code: 'Comma', ctrlKey: true }))).toBe('settings');
    expect(shortcutFor(key({ key: 'б', code: 'Comma', ctrlKey: true }))).toBe('settings');
    expect(shortcutFor(key({ key: 'b', code: 'KeyB', ctrlKey: true }))).toBe('sidebar');
    expect(shortcutFor(key({ key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true }))).toBe('newChat');
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape' }))).toBe('escape');
  });

  it('leaves Ctrl+K, Ctrl+B and Ctrl+, to a focused terminal (brief 8.7)', () => {
    expect(shortcutFor(key({ key: 'k', code: 'KeyK', ctrlKey: true }), true)).toBeNull();
    expect(shortcutFor(key({ key: 'b', code: 'KeyB', ctrlKey: true }), true)).toBeNull();
    expect(shortcutFor(key({ key: ',', code: 'Comma', ctrlKey: true }), true)).toBeNull();
    // The reserved Ctrl+Shift chords still work there.
    expect(shortcutFor(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }), true)).toBe('palette');
    expect(shortcutFor(key({ key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true }), true)).toBe('newChat');
  });

  it('ignores everything else', () => {
    expect(shortcutFor(key({ key: 'K', code: 'KeyK', ctrlKey: true, altKey: true }))).toBeNull();
    expect(
      shortcutFor(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true, altKey: true })),
    ).toBeNull();
    expect(shortcutFor(key({ key: ',', code: 'Comma', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'k', code: 'KeyK', metaKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'a', code: 'KeyA' }))).toBeNull();
  });
});

describe('the layout chords (W3-13 phase B, ide-layout.md §11)', () => {
  const ctrl = (code: string, more: Partial<KeyLike> = {}) => key({ code, ctrlKey: true, ...more });

  it('switches, closes and reopens tabs', () => {
    expect(shortcutFor(ctrl('Tab'))).toBe('nextRecent');
    expect(shortcutFor(ctrl('Tab', { shiftKey: true }))).toBe('prevRecent');
    expect(shortcutFor(ctrl('PageDown'))).toBe('nextTab');
    expect(shortcutFor(ctrl('PageUp'))).toBe('prevTab');
    expect(shortcutFor(ctrl('KeyW'))).toBe('closeTab');
    // W4-08b: the browser tab and back, also from a focused shell.
    expect(shortcutFor(ctrl('KeyB', { shiftKey: true }))).toBe('browser');
    expect(shortcutFor(ctrl('KeyB', { shiftKey: true }), true)).toBe('browser');
    // W3-14: Ctrl+S saves the file tab on screen; a focused shell keeps it.
    expect(shortcutFor(ctrl('KeyS'))).toBe('save');
    expect(shortcutFor(ctrl('KeyS'), true)).toBeNull();
    expect(shortcutFor(ctrl('F4'))).toBe('closeTab');
    expect(shortcutFor(ctrl('KeyT', { shiftKey: true }))).toBe('reopenTab');
    expect(shortcutFor(ctrl('Digit1'))).toBe('chatTab');
    expect(shortcutFor(ctrl('Digit4'))).toBe('tab4');
    expect(tabNumber('tab4')).toBe(4);
    expect(tabNumber('palette')).toBeNull();
  });

  it('opens the context panel and its project views', () => {
    expect(shortcutFor(ctrl('KeyB', { altKey: true }))).toBe('panel');
    expect(shortcutFor(ctrl('KeyE', { shiftKey: true }))).toBe('files');
    expect(shortcutFor(ctrl('KeyG', { shiftKey: true }))).toBe('git');
    expect(shortcutFor(ctrl('KeyF', { shiftKey: true }))).toBe('search');
  });

  it('opens quick open on Ctrl+P, in any layout, but not in a focused terminal (W4-05)', () => {
    expect(shortcutFor(ctrl('KeyP'))).toBe('quickOpen');
    expect(shortcutFor(key({ key: 'з', code: 'KeyP', ctrlKey: true }))).toBe('quickOpen');
    expect(shortcutFor(ctrl('KeyP'), true)).toBeNull();
    // Ctrl+Shift+P stays the palette; Ctrl+K too.
    expect(shortcutFor(ctrl('KeyP', { shiftKey: true }))).toBe('palette');
    expect(shortcutFor(ctrl('KeyK'))).toBe('palette');
    const typed = (init: Partial<KeyLike>) => ({ type: 'keydown', ...key(init) });
    expect(terminalKeyAction(typed({ code: 'KeyP', ctrlKey: true }), false)).toBe('pty');
    // Ctrl+Shift+F reaches the window from a shell now that Search exists.
    expect(terminalKeyAction(typed({ code: 'KeyF', ctrlKey: true, shiftKey: true }), false)).toBe('app');
  });

  it('never takes the composer keys (Enter, Shift+Enter, Ctrl+J, Shift+Tab) or editing keys', () => {
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }))).toBeNull();
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter', shiftKey: true }))).toBeNull();
    expect(shortcutFor(ctrl('KeyJ'))).toBeNull();
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab', shiftKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }))).toBeNull();
    for (const code of ['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyY', 'KeyF', 'KeyH', 'KeyD', 'Slash'])
      expect(shortcutFor(ctrl(code)), code).toBeNull();
    // Ctrl+Shift+M stays free for W6-02's mode menu.
    expect(shortcutFor(ctrl('KeyM', { shiftKey: true }))).toBeNull();
  });

  it('in a focused terminal: tab switchers and reserved Ctrl+Shift chords act, the shell keeps the rest', () => {
    expect(shortcutFor(ctrl('Tab'), true)).toBe('nextRecent');
    expect(shortcutFor(ctrl('PageDown'), true)).toBe('nextTab');
    expect(shortcutFor(ctrl('KeyE', { shiftKey: true }), true)).toBe('files');
    expect(shortcutFor(ctrl('KeyW'), true)).toBeNull();
    expect(shortcutFor(ctrl('Digit1'), true)).toBeNull();
    expect(shortcutFor(ctrl('KeyB', { altKey: true }), true)).toBeNull();
    // The shell terminal hands exactly those to the window.
    const typed = (init: Partial<KeyLike>) => ({ type: 'keydown', ...key(init) });
    expect(terminalKeyAction(typed({ code: 'Tab', ctrlKey: true }), false)).toBe('app');
    expect(terminalKeyAction(typed({ code: 'PageUp', ctrlKey: true }), false)).toBe('app');
    expect(terminalKeyAction(typed({ code: 'KeyE', ctrlKey: true, shiftKey: true }), false)).toBe('app');
    expect(terminalKeyAction(typed({ code: 'KeyB', ctrlKey: true, shiftKey: true }), false)).toBe('app');
    expect(terminalKeyAction(typed({ code: 'KeyW', ctrlKey: true }), false)).toBe('pty');
    expect(terminalKeyAction(typed({ code: 'KeyG', ctrlKey: true, shiftKey: true }), false)).toBe('pty');
  });
});
