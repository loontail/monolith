// The edge between two parts of the window (ResizeHandle): the keys move it by
// 16 px (or its own step) within its limits, Home and End go to the ends, a double click puts it back or asks its
// owner to; what it says to
// assistive technology; and that the end of a move is told once, only when something moved.

import { flushSync, mount, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResizeHandle } from '.';

let mounted: Record<string, unknown>[] = [];
afterEach(async () => {
  for (const component of mounted) await unmount(component);
  mounted = [];
  document.body.innerHTML = '';
});

function show(props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  mounted.push(mount(ResizeHandle as unknown as Component<Record<string, unknown>>, { target, props }));
  flushSync();
  const el = target.querySelector<HTMLElement>('[role="separator"]');
  if (!el) throw new Error('no separator');
  return el;
}

function key(el: HTMLElement, name: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  flushSync();
  return event;
}

/** A handle whose parent keeps the value, as the shell does. */
function handle(extra: Record<string, unknown> = {}) {
  const state = $state({ value: 300 });
  const onend = vi.fn();
  const el = show({
    axis: 'x',
    get value() {
      return state.value;
    },
    min: 200,
    max: 400,
    default: 272,
    label: 'Width of the side bar',
    onchange: (next: number) => (state.value = next),
    onend,
    ...extra,
  });
  return { el, state, onend };
}

describe('ResizeHandle', () => {
  it('is a separator that the keys reach, with its name, place and limits', () => {
    const { el } = handle();
    expect(el.tabIndex).toBe(0);
    expect(el.getAttribute('aria-label')).toBe('Width of the side bar');
    expect(el.getAttribute('aria-orientation')).toBe('vertical');
    expect([el.getAttribute('aria-valuemin'), el.getAttribute('aria-valuemax')]).toEqual(['200', '400']);
    expect(el.getAttribute('aria-valuenow')).toBe('300');
  });

  it('moves by 16 px with the arrows, and stops at its limits', () => {
    const { el, state, onend } = handle();
    expect(key(el, 'ArrowRight').defaultPrevented).toBe(true);
    expect(state.value).toBe(316);
    key(el, 'ArrowLeft');
    key(el, 'ArrowLeft');
    expect(state.value).toBe(284);
    for (let i = 0; i < 20; i++) key(el, 'ArrowRight');
    expect(state.value).toBe(400);
    expect(onend).toHaveBeenLastCalledWith(400);
    const told = onend.mock.calls.length;
    // At its limit a key moves nothing, and nothing is told.
    key(el, 'ArrowRight');
    expect(onend).toHaveBeenCalledTimes(told);
  });

  it('goes to the ends with Home and End; other keys are left to the page', () => {
    const { el, state } = handle();
    key(el, 'Home');
    expect(state.value).toBe(200);
    key(el, 'End');
    expect(state.value).toBe(400);
    expect(key(el, 'ArrowUp').defaultPrevented).toBe(false);
    expect(key(el, 'Enter').defaultPrevented).toBe(false);
    expect(state.value).toBe(400);
  });

  it('turns the arrows round where the part that grows stands before the edge', () => {
    const { el, state } = handle({ reverse: true });
    key(el, 'ArrowRight');
    expect(state.value).toBe(284);
  });

  it('moves by its own step where what it sizes goes in whole rows', () => {
    const { el, state } = handle({ axis: 'y', step: 38 });
    key(el, 'ArrowDown');
    expect(state.value).toBe(338);
    key(el, 'ArrowUp');
    key(el, 'ArrowUp');
    expect(state.value).toBe(262);
  });

  it('on a row edge, the arrows up and down move it', () => {
    const { el, state } = handle({ axis: 'y' });
    expect(el.getAttribute('aria-orientation')).toBe('horizontal');
    key(el, 'ArrowDown');
    expect(state.value).toBe(316);
    expect(key(el, 'ArrowRight').defaultPrevented).toBe(false);
  });

  it('is put back by a double click, which is told as the end of a move', () => {
    const { el, state, onend } = handle();
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(state.value).toBe(272);
    expect(onend).toHaveBeenCalledWith(272);
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(onend).toHaveBeenCalledTimes(1);
  });

  it('with its own reset, a double click asks for it and goes nowhere itself', () => {
    const onreset = vi.fn();
    const { el, state, onend } = handle({ onreset, max: 260 });
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(onreset).toHaveBeenCalledTimes(1);
    expect(state.value).toBe(300);
    expect(onend).not.toHaveBeenCalled();
  });

  it('shows the focus ring’s colour while the keys have it', () => {
    const { el } = handle();
    const line = el.querySelector('span');
    expect(line?.className).toContain('keys:group-focus-visible:bg-focus');
    expect(line?.className).toContain('keys:group-focus-visible:opacity-100');
  });
});
