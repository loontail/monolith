import { describe, expect, it } from 'vitest';
import { shortcutFor, type KeyLike } from './keys';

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
    expect(shortcutFor(key({ key: 'p', code: 'KeyP', ctrlKey: true }))).toBeNull();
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
