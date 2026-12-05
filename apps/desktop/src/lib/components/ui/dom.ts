// For the DOM tests (`*.dom.test.ts`): components in happy-dom, keys and clicks.

import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { vi } from 'vitest';
import { measureWith } from './cut';

const mounted: Record<string, unknown>[] = [];
const undo: (() => void)[] = [];

/** Each ResizeObserver's elements are told their room together, a microtask after they are watched. */
class Rooms {
  static room: (el: HTMLElement) => number = () => 0;
  static all = new Set<Rooms>();
  readonly #told: ResizeObserverCallback;
  readonly seen = new Set<Element>();
  #due = new Set<Element>();
  constructor(told: ResizeObserverCallback) {
    this.#told = told;
    Rooms.all.add(this);
  }
  observe(el: Element): void {
    if (this.#due.size === 0) queueMicrotask(() => this.tell(this.#due));
    this.#due.add(el);
    this.seen.add(el);
  }
  unobserve(el: Element): void {
    this.#due.delete(el);
    this.seen.delete(el);
  }
  disconnect(): void {
    this.#due.clear();
    this.seen.clear();
    Rooms.all.delete(this);
  }
  tell(targets: Set<Element>): void {
    const entries = [...targets].map((target) => {
      const inlineSize = Rooms.room(target as HTMLElement);
      return { target, contentRect: { width: inlineSize }, contentBoxSize: [{ inlineSize, blockSize: 20 }] };
    });
    targets.clear();
    if (entries.length > 0)
      this.#told(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

/**
 * Cut texts (`CutText`) measured where nothing is laid out: each `room(el)` px wide, every character
 * (code point) `px` wide, the ellipsis too. Before `show`; `cleanup` ends it.
 */
export function measureCuts(room: (el: HTMLElement) => number, px = 7): void {
  Rooms.room = room;
  vi.stubGlobal('ResizeObserver', Rooms);
  measureWith(() => (text) => [...text].length * px);
  undo.push(() => {
    measureWith(null);
    vi.unstubAllGlobals();
  });
}

/** The rooms of `measureCuts` changed to `room`: every cut text is told, as a resize does. */
export async function resizeCuts(room: (el: HTMLElement) => number): Promise<void> {
  Rooms.room = room;
  for (const rooms of Rooms.all) rooms.tell(new Set(rooms.seen));
  await settle();
}

/** Mounts a component into the page; `cleanup` takes it out again. */
export function show<P extends Record<string, unknown>>(
  component: Component<P, Record<string, unknown>, (keyof P & string) | ''>,
  props: NoInfer<P>,
): void {
  mounted.push(mount(component, { target: document.body, props }));
  flushSync();
}

export async function cleanup(): Promise<void> {
  for (const c of mounted.splice(0)) await unmount(c);
  document.body.replaceChildren();
  for (const step of undo.splice(0)) step();
  await settle();
}

/** Lets effects, microtasks and the next frames run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await tick();
    await new Promise((done) => setTimeout(done, 12));
  }
  flushSync();
}

export function $(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
}

export const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)];

/** A key on what has the focus. */
export async function press(key: string, more: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more });
  (document.activeElement ?? document.body).dispatchEvent(event);
  await settle();
  return event;
}

/** A click of the mouse, as a user makes it: pointer events, the focus, the click. */
export async function click(target: string | HTMLElement, more: MouseEventInit = {}): Promise<MouseEvent> {
  const el = typeof target === 'string' ? $(target) : target;
  // Nothing has a place in happy-dom: a click at 5, 5 is outside of everything but its target.
  const init = { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 5, clientY: 5, ...more };
  const pointer = (type: string) =>
    el.dispatchEvent(new PointerEvent(type, { ...init, pointerType: 'mouse', pointerId: 1 }));
  if (pointer('pointerdown')) el.focus();
  pointer('pointerup');
  const event = new MouseEvent('click', init);
  el.dispatchEvent(event);
  await settle();
  return event;
}

/** A click the browser would call the user's own. */
export async function trusted(target: string | HTMLElement, detail = 1): Promise<void> {
  const el = typeof target === 'string' ? $(target) : target;
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  Object.defineProperty(event, 'isTrusted', { value: true });
  el.dispatchEvent(event);
  await settle();
}

/** What has the focus: its own id, else its name or its words. */
export const focused = (): string => {
  const el = document.activeElement;
  if (!el) return '';
  const id = el.id.startsWith('bits-') ? '' : el.id;
  return id || el.getAttribute('aria-label') || el.textContent?.trim() || el.tagName;
};

/**
 * The sections of rows (`group-section`) that styles/theme.css parts from the one before them by a
 * line: its selectors, so a test sees which of them draw it.
 */
export const AFTER_SECTION =
  '[data-group-section] ~ [data-group-section], [data-group-section] ~ .contents > [data-group-section]:first-child';
