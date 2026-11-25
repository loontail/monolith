// A click that was meant (docs/design/redesign/design-system.md 2.10, `settleMs`).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clicked, Gate, READ_MS } from './gate.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const CLICK = { isTrusted: true, detail: 1 };

function timed(ms?: number) {
  let now = 1000;
  const gate = new Gate(ms, () => now);
  const pass = (by: number) => {
    now += by;
    vi.advanceTimersByTime(by);
  };
  return { gate, pass };
}

describe('a gate', () => {
  it('is closed until it was shown for its time', () => {
    const { gate, pass } = timed();
    expect(gate.armed).toBe(false);
    pass(10 * READ_MS);
    expect(gate.takes(CLICK)).toBe(false);
    gate.show();
    pass(READ_MS - 1);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([false, false]);
    pass(1);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([true, true]);
  });

  it('has a time of its own', () => {
    const { gate, pass } = timed(500);
    gate.show();
    pass(499);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([false, false]);
    pass(1);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([true, true]);
  });

  it('without a time is open as soon as it is shown, for a single click of the user', () => {
    const { gate } = timed(0);
    expect(gate.takes(CLICK)).toBe(false);
    gate.show();
    expect([gate.armed, gate.takes(CLICK)]).toEqual([true, true]);
    expect(gate.takes({ isTrusted: true, detail: 2 })).toBe(false);
  });

  it('starts again when what it guards changes', () => {
    const { gate, pass } = timed(500);
    gate.show();
    pass(400);
    gate.show();
    pass(400);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([false, false]);
    pass(100);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([true, true]);
  });

  it('closes when its button goes, whatever was running', () => {
    const { gate, pass } = timed(500);
    gate.show();
    pass(300);
    gate.hide();
    pass(1000);
    expect([gate.armed, gate.takes(CLICK)]).toEqual([false, false]);
  });

  it('takes neither a script nor the second half of a double-click, but the keyboard', () => {
    const { gate, pass } = timed();
    gate.show();
    pass(READ_MS);
    expect(gate.takes({ isTrusted: false, detail: 1 })).toBe(false);
    expect(gate.takes({ isTrusted: true, detail: 2 })).toBe(false);
    expect(gate.takes({ isTrusted: true, detail: 0 })).toBe(true);
    expect(gate.takes({ isTrusted: true })).toBe(true);
  });
});

describe('clicked', () => {
  it('is the user’s own event', () => {
    expect(clicked({ isTrusted: true })).toBe(true);
    expect(clicked({ isTrusted: false })).toBe(false);
    expect(clicked(null)).toBe(false);
    expect(clicked(undefined)).toBe(false);
  });
});
