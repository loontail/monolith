// New chat's Send hands its card's place to the chat it started: the chat's composer comes down from
// there, its foot onto the card's, and the conversation fades in; for that chat only, a moment only,
// and not at all for a user who prefers less motion.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrive, fadeIn, handOver, MOVE_MS } from './arrival';

const preference = vi.hoisted(() => ({ current: false }));
vi.mock('svelte/motion', () => ({ prefersReducedMotion: preference }));

/** An element at a box, whose animations are kept. */
function box(left: number, top: number, width: number, height: number) {
  const animations: { keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancel: () => void }[] = [];
  const el = {
    isConnected: true,
    getBoundingClientRect: () => ({ left, top, width, height, bottom: top + height, right: left + width }),
    animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      const made = { keyframes, options, cancel: vi.fn() };
      animations.push(made);
      return made;
    },
  };
  return { el: el as unknown as HTMLElement, animations };
}

afterEach(() => {
  preference.current = false;
  vi.useRealTimers();
});

describe('the hand-over from New chat', () => {
  it('moves the chat’s composer down from the card’s place, its foot onto the card’s', () => {
    handOver('c1', box(290, 367, 700, 190).el);
    const composer = box(290, 718, 700, 82);
    const stop = arrive('c1')(composer.el);
    expect(composer.animations).toHaveLength(1);
    const [move] = composer.animations;
    expect(move?.keyframes).toEqual([
      { transform: 'translate(0px, -243px)' },
      { transform: 'translate(0, 0)' },
    ]);
    expect(move?.options.duration).toBe(MOVE_MS);
    // The view going cancels it.
    if (typeof stop === 'function') stop();
    expect(move?.cancel).toHaveBeenCalled();
    // The conversation fades in meanwhile.
    const talk = box(260, 90, 760, 600);
    fadeIn('c1')(talk.el);
    expect(talk.animations[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it('moves nothing for another chat, a moment later, or for less motion', () => {
    handOver('c2', box(290, 367, 700, 190).el);
    const other = box(290, 718, 700, 82);
    arrive('c3')(other.el);
    expect(other.animations).toHaveLength(0);

    preference.current = true;
    const calm = box(290, 718, 700, 82);
    arrive('c2')(calm.el);
    fadeIn('c2')(calm.el);
    expect(calm.animations).toHaveLength(0);
    preference.current = false;

    vi.useFakeTimers({ toFake: ['performance'] });
    handOver('c4', box(290, 367, 700, 190).el);
    vi.advanceTimersByTime(1500);
    const late = box(290, 718, 700, 82);
    arrive('c4')(late.el);
    expect(late.animations).toHaveLength(0);
  });

  it('keeps nothing of a card that is not on screen', () => {
    const gone = box(290, 367, 700, 190);
    (gone.el as unknown as { isConnected: boolean }).isConnected = false;
    handOver('c5', gone.el);
    const composer = box(290, 718, 700, 82);
    arrive('c5')(composer.el);
    expect(composer.animations).toHaveLength(0);
  });
});
