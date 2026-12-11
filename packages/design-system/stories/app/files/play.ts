// What the `play` of a story of the app does to reach a state: the clicks and keys a user would give,
// on the page's elements by their selectors (menus and dialogs stand outside the story's root, so
// the whole page is searched). Each waits for its element first, as the app's answers come late.

import { userEvent } from 'storybook/test';

/** The element `selector` names, once it is there. */
export async function find<T extends Element = HTMLElement>(selector: string, timeout = 10_000): Promise<T> {
  const until = performance.now() + timeout;
  for (;;) {
    const found = document.querySelector<T & Element>(selector);
    if (found) return found;
    if (performance.now() > until) throw new Error(`nothing matches ${selector}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** Waits `ms`: what an animation or the mocks' pace takes. */
export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Clicks what `selector` names, or the element itself. */
export async function click(target: string | Element): Promise<void> {
  await userEvent.click(typeof target === 'string' ? await find(target) : target);
}

/** The `n`th element `selector` names (from 0), once there are that many. */
export async function nth(selector: string, n: number, timeout = 10_000): Promise<HTMLElement> {
  const until = performance.now() + timeout;
  for (;;) {
    const found = document.querySelectorAll<HTMLElement>(selector)[n];
    if (found) return found;
    if (performance.now() > until) throw new Error(`fewer than ${n + 1} match ${selector}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** The element `selector` names whose words are `text` (the keys it shows aside, as a menu row's). */
export async function withText(selector: string, text: string, timeout = 10_000): Promise<HTMLElement> {
  const until = performance.now() + timeout;
  for (;;) {
    const found = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => {
      const caps = [...el.querySelectorAll('kbd')].map((cap) => cap.textContent ?? '').join('');
      const words = (el.textContent ?? '').trim();
      return words === text || (caps !== '' && words.replace(caps, '').trim() === text);
    });
    if (found) return found;
    if (performance.now() > until) throw new Error(`no ${selector} reads "${text}"`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** Clicks what `selector` names with the right button: its context menu. */
export async function rightClick(selector: string): Promise<void> {
  const target = await find(selector);
  const box = target.getBoundingClientRect();
  const coords = { clientX: box.left + Math.min(40, box.width / 2), clientY: box.top + box.height / 2 };
  await userEvent.pointer({ keys: '[MouseRight]', target, coords });
}

/** Moves the pointer over what `selector` names, or over the element itself. */
export async function hover(target: string | Element): Promise<void> {
  await userEvent.hover(typeof target === 'string' ? await find(target) : target);
}

/** Types `text` into the field `selector` names (`{Enter}` presses Enter). */
export async function type(selector: string, text: string): Promise<void> {
  const field = await find(selector);
  await userEvent.click(field);
  await userEvent.type(field, text);
}

/** Presses `keys` where the focus is (`{Control>}h{/Control}`). */
export const keys = (text: string) => userEvent.keyboard(text);

/** Picks the item of the open menu whose words are `text`, as the keys do: its focus, then Enter. */
export async function choose(text: string): Promise<void> {
  const item = await withText('[role="menuitem"]', text);
  item.focus();
  await userEvent.keyboard('{Enter}');
}
