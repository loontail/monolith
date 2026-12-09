// Variants of a design still being chosen, compared live in a debug build: the variant lab (a panel
// laid over a development build, outside the app) sets `data-lab-<axis>` on <html>; a component asks
// `labVariant(axis)`, a stylesheet reads the attribute (`:root[data-lab-<axis>='b'] ...`). Variant
// 'a' is the one the app ships with: a release build always answers it, and the attribute is never
// set there. Each axis goes away once its variant is chosen.

import { SvelteMap } from 'svelte/reactivity';

const values = new SvelteMap<string, string>();
let watching = false;

function read(root: HTMLElement): void {
  for (const attribute of Array.from(root.attributes)) {
    if (!attribute.name.startsWith('data-lab-')) continue;
    const axis = attribute.name.slice('data-lab-'.length);
    if (values.get(axis) !== attribute.value) values.set(axis, attribute.value);
  }
  for (const axis of [...values.keys()]) {
    if (!root.hasAttribute(`data-lab-${axis}`)) values.delete(axis);
  }
}

function watch(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  const root = document.documentElement;
  // Read once whatever asked is over: a component or a derived value may ask, and they change no state.
  queueMicrotask(() => read(root));
  new MutationObserver(() => read(root)).observe(root, { attributes: true });
}

/** The variant of `axis` on screen: 'a' (the shipped one) unless the lab chose another. */
export function labVariant(axis: string): string {
  if (!import.meta.env.DEV) return 'a';
  watch();
  // Before the first read, the attribute itself (reading it changes nothing).
  if (typeof document === 'undefined') return 'a';
  return values.get(axis) ?? document.documentElement.getAttribute(`data-lab-${axis}`) ?? 'a';
}
