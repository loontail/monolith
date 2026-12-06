// The keys the Git tab names beside its tools and its commit button, as the system spells them.

import { afterEach, describe, expect, it } from 'vitest';
import { useOs } from '$lib/platform';
import { capsOfTool, keysOf, primaryCaps } from './toolbar';

describe('the keys the Git tab names', () => {
  afterEach(() => useOs(null));

  it('are Ctrl on Windows', () => {
    expect([keysOf('undo'), keysOf('redo'), primaryCaps('Enter')]).toEqual([
      'Ctrl Z',
      'Ctrl Shift Z',
      ['Ctrl', 'Enter'],
    ]);
    expect(capsOfTool('fetch')).toBeUndefined();
  });

  it('are ⌘ on macOS, in its order', () => {
    useOs('macos');
    expect([keysOf('undo'), keysOf('redo'), primaryCaps('KeyF')]).toEqual(['⌘ Z', '⇧ ⌘ Z', ['⌘', 'F']]);
  });
});
