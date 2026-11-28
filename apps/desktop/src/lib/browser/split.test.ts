import { describe, expect, it } from 'vitest';
import { PANES } from '$lib/stores/layout.svelte';
import {
  besideState,
  CHAT_SHARE,
  chatWidth,
  MIN_BESIDE_WIDTH,
  MIN_CHAT_WIDTH,
  MIN_PAGE_WIDTH,
  type BesideFacts,
} from './split';

const wide: BesideFacts = { kind: 'browser', split: true, chatOpen: true, width: 1168 };

describe('the page beside the chat', () => {
  it('shows with the chat on a browser tab only, when it is wanted', () => {
    expect(besideState(wide)).toBe('on');
    expect(besideState({ ...wide, split: false })).toBe('off');
    for (const kind of ['chat', 'file', 'git', 'new', 'inbox', 'doc'] as const)
      expect(besideState({ ...wide, kind }), kind).toBe('off');
  });

  it('says why it cannot, whether it is wanted or not', () => {
    for (const split of [true, false]) {
      expect(besideState({ ...wide, split, chatOpen: false })).toBe('noChat');
      expect(besideState({ ...wide, split, width: MIN_BESIDE_WIDTH - 1 })).toBe('narrow');
    }
    expect(besideState({ ...wide, width: MIN_BESIDE_WIDTH })).toBe('on');
  });

  it('gives the chat 42 % of the column, never less than it needs', () => {
    expect(chatWidth(1168)).toBe(491);
    expect(chatWidth(MIN_BESIDE_WIDTH)).toBe(360);
    expect(chatWidth(860)).toBe(361);
  });

  it('gives it the share the user moved its edge to, and leaves the page its room', () => {
    expect(chatWidth(1168, 0.6)).toBe(701);
    expect(chatWidth(1168, 0.75)).toBe(1168 - MIN_PAGE_WIDTH);
    expect(chatWidth(1168, 0.2)).toBe(MIN_CHAT_WIDTH);
    expect(chatWidth(MIN_BESIDE_WIDTH, 0.75)).toBe(MIN_CHAT_WIDTH);
    // The share the window keeps is per mille; never moved, it is the chat's own.
    expect(PANES.chatBeside.default).toBe(CHAT_SHARE * 1000);
  });
});
