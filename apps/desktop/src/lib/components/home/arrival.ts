// New chat's Send hands its chat over: where its composer stood is kept for a moment, and the chat
// that comes in its place moves its composer down from there to its own place at the foot (a short
// move, the foot of the one onto the foot of the other, so its card, plates and Send seem to slide
// into place), while the conversation over it fades in. Nothing moves for a user who prefers less motion, nor when the
// chat comes later than a moment after (another view was on screen meanwhile).

import type { Attachment } from 'svelte/attachments';
import { untrack } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import type { SessionId } from '$lib/runtime/types';

/** How long the move takes, ms. */
export const MOVE_MS = 260;
const FADE_MS = 200;
/** How long the card's place is kept for the chat to come, ms. */
const KEEP_MS = 1000;
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';

let card: { chat: SessionId; bottom: number; centre: number; at: number } | null = null;

/** Send started `chat` from New chat whose composer is `el`: its place is kept for the chat's view. */
export function handOver(chat: SessionId, el: Element | null): void {
  if (!el?.isConnected) return;
  const box = el.getBoundingClientRect();
  if (box.height <= 0) return;
  card = { chat, bottom: box.bottom, centre: box.left + box.width / 2, at: performance.now() };
}

/** The card's place, while it is kept for `chat` and motion is welcome. */
function cardFor(chat: SessionId): { bottom: number; centre: number } | null {
  const kept = card;
  if (!kept || kept.chat !== chat || performance.now() - kept.at > KEEP_MS) return null;
  if (untrack(() => prefersReducedMotion.current)) return null;
  return kept;
}

/** `{@attach arrive(id)}` on the chat's composer: it comes down from the card's place. */
export function arrive(chat: SessionId): Attachment<HTMLElement> {
  return (el) => {
    const from = cardFor(chat);
    if (!from || typeof el.animate !== 'function') return;
    const to = el.getBoundingClientRect();
    const [dx, dy] = [from.centre - (to.left + to.width / 2), from.bottom - to.bottom];
    if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return;
    const move = el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: MOVE_MS, easing: EASE },
    );
    return () => move.cancel();
  };
}

/** `{@attach fadeIn(id)}` on the chat's conversation: it fades in as the composer comes down. */
export function fadeIn(chat: SessionId): Attachment<HTMLElement> {
  return (el) => {
    if (!cardFor(chat) || typeof el.animate !== 'function') return;
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: FADE_MS,
      delay: MOVE_MS - FADE_MS,
      easing: 'ease-out',
      fill: 'backwards',
    });
    return () => fade.cancel();
  };
}
