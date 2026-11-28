// The page beside the chat: when both columns show
// and how wide the chat's is, at its own share or the one the user gave it. Pure; the layout store
// and the centre read the same numbers.

import type { TabKind } from '$lib/layout/strip';

/** The content column has to be this wide for both. */
export const MIN_BESIDE_WIDTH = 760;
export const MIN_CHAT_WIDTH = 360;
export const CHAT_SHARE = 0.42;
/** The page keeps this much beside the chat, whatever share the chat is given. */
export const MIN_PAGE_WIDTH = MIN_BESIDE_WIDTH - MIN_CHAT_WIDTH;

export interface BesideFacts {
  /** The active tab. */
  kind: TabKind;
  /** The user wants the chat beside the page. */
  split: boolean;
  chatOpen: boolean;
  /** The content column, in CSS pixels. */
  width: number;
}

/** `narrow` and `noChat` say why a page that is wanted beside the chat shows alone. */
export type BesideState = 'on' | 'off' | 'narrow' | 'noChat';

export function besideState({ kind, split, chatOpen, width }: BesideFacts): BesideState {
  if (kind !== 'browser') return 'off';
  if (!chatOpen) return 'noChat';
  if (width < MIN_BESIDE_WIDTH) return 'narrow';
  return split ? 'on' : 'off';
}

/** The chat's column in a content column `width` wide, at `share` of it where both have their room. */
export const chatWidth = (width: number, share = CHAT_SHARE): number =>
  Math.max(MIN_CHAT_WIDTH, Math.min(Math.round(width * share), width - MIN_PAGE_WIDTH));
