import { describe, expect, it } from 'vitest';
import { filterCommands } from './commands';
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
  it('maps the palette and settings chords by physical key', () => {
    expect(shortcutFor(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }))).toBe('palette');
    // Russian layout: the same physical key produces "З".
    expect(shortcutFor(key({ key: 'З', code: 'KeyP', ctrlKey: true, shiftKey: true }))).toBe('palette');
    expect(shortcutFor(key({ key: ',', code: 'Comma', ctrlKey: true }))).toBe('settings');
    expect(shortcutFor(key({ key: 'б', code: 'Comma', ctrlKey: true }))).toBe('settings');
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape' }))).toBe('escape');
  });

  it('ignores everything else', () => {
    expect(shortcutFor(key({ key: 'p', code: 'KeyP', ctrlKey: true }))).toBeNull();
    expect(
      shortcutFor(key({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true, altKey: true })),
    ).toBeNull();
    expect(shortcutFor(key({ key: ',', code: 'Comma', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'a', code: 'KeyA' }))).toBeNull();
  });
});

describe('filterCommands', () => {
  const commands = [{ label: 'Open settings' }, { label: 'Theme: Dark' }, { label: 'Theme: Light' }];

  it('matches every word in any order, case-insensitively', () => {
    expect(filterCommands(commands, '')).toEqual(commands);
    expect(filterCommands(commands, 'theme')).toHaveLength(2);
    expect(filterCommands(commands, 'LIGHT theme')).toEqual([{ label: 'Theme: Light' }]);
    expect(filterCommands(commands, 'nothing')).toEqual([]);
  });
});
