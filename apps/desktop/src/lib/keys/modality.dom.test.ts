// The ring of a focus comes with the keys that moved it and goes with the pointer.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AFTER_KEY_MS, followModality, KEYS_ATTRIBUTE } from './modality';

let stop: () => void = () => {};
const root = () => document.documentElement;
const keyed = () => root().hasAttribute(KEYS_ATTRIBUTE);

function key(at: Element, name: string, init: KeyboardEventInit = {}): void {
  at.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));
}

function pointer(at: Element): void {
  at.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
}

beforeEach(() => {
  document.body.innerHTML = `
    <button id="one">One</button>
    <button id="two">Two</button>
    <input id="field" />
    <div id="list" tabindex="0" role="listbox" aria-activedescendant="row"><div id="row" role="option"></div></div>
  `;
  stop = followModality();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const el = (id: string) => document.getElementById(id) as HTMLElement;

describe('the modality', () => {
  it('starts with the pointer: a focus a script gives shows no ring', () => {
    el('one').focus();
    expect(keyed()).toBe(false);
  });

  it('is the keys once Tab moves the focus, and the pointer again once it presses', () => {
    key(el('one'), 'Tab');
    el('two').focus();
    expect(keyed()).toBe(true);
    pointer(el('two'));
    expect(keyed()).toBe(false);
  });

  it('counts the arrows of a list that moves its focus, not those of a field', () => {
    key(el('one'), 'ArrowDown');
    el('two').focus();
    expect(keyed()).toBe(true);
    pointer(el('field'));
    el('field').focus();
    key(el('field'), 'ArrowDown');
    el('one').focus();
    expect(keyed()).toBe(false);
    key(el('field'), 'Tab');
    el('two').focus();
    expect(keyed()).toBe(true);
  });

  it('counts no shortcut and no other key: Ctrl+C, Esc and Enter move nothing', () => {
    for (const [name, init] of [
      ['c', { ctrlKey: true }],
      ['Tab', { ctrlKey: true }],
      ['Escape', {}],
      ['Enter', {}],
      ['a', {}],
    ] as const) {
      key(el('one'), name, init);
      el('two').focus();
      el('one').focus();
    }
    expect(keyed()).toBe(false);
  });

  it('a focus that comes long after the key is not its doing', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    key(el('one'), 'Tab');
    vi.advanceTimersByTime(AFTER_KEY_MS + 1);
    el('two').focus();
    expect(keyed()).toBe(false);
  });

  it('a list that keeps the focus and moves its cursor is the keys at once', () => {
    el('list').focus();
    key(el('list'), 'ArrowDown');
    expect(keyed()).toBe(true);
  });

  it('stops: the root is left without the mark', () => {
    key(el('one'), 'Tab');
    el('two').focus();
    stop();
    expect(keyed()).toBe(false);
    key(el('one'), 'Tab');
    el('one').focus();
    expect(keyed()).toBe(false);
  });
});
