import { describe, expect, it } from 'vitest';
import { HEADER_MENU_ITEMS } from '$lib/components/chat/header/slots';
import { duplicateIds } from './index';

describe('slots (W2-00b)', () => {
  it('have unique ids, and the built-in entries stay in their order', () => {
    expect(duplicateIds(HEADER_MENU_ITEMS)).toEqual([]);
    expect(duplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'a' }])).toEqual(['a']);
    expect(HEADER_MENU_ITEMS.map((e) => e.id)).toEqual([
      'rename',
      'stop',
      'worktreeOpenFolder',
      'worktreeRemove',
      // W3-12: Branch chat, through the menu item list.
      'branch',
      'terminal',
      // W3-08: the lifecycle part of the chat menu.
      'lifecycle',
    ]);
  });
});
