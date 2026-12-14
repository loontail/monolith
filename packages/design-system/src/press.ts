// Controls that cannot be used for now but keep their place, their focus and their name: they are
// busy, or there is a reason (`why`). `aria-disabled` instead of `disabled`, so the tooltip and a
// screen reader can still say the reason; what would use the control is taken off it.

import type { HTMLButtonAttributes } from 'svelte/elements';

/** A key that uses a control; on one that opens something the arrows open it too. */
function uses(event: KeyboardEvent): boolean {
  if (event.key === 'Enter' || event.key === ' ') return true;
  const opens = event.currentTarget instanceof Element && event.currentTarget.hasAttribute('aria-haspopup');
  return opens && (event.key === 'ArrowDown' || event.key === 'ArrowUp');
}

/**
 * A repeat of the key that uses a control. A key that is held down uses it once, and does not use
 * what the press moved the focus to.
 */
export function isHeld(event: KeyboardEvent): boolean {
  return event.repeat && (event.key === 'Enter' || event.key === ' ');
}

const USES: ReadonlySet<string> = new Set([
  'onclick',
  'ondblclick',
  'onmousedown',
  'onmouseup',
  'onpointerdown',
  'onpointerup',
  'ontouchstart',
  'ontouchend',
  'onkeyup',
]);

/** Attributes and listeners of a control without those that would use it; other keys still act. */
export function withoutUse(props: HTMLButtonAttributes): HTMLButtonAttributes {
  const out: Record<string | symbol, unknown> = {};
  // Not `Object.entries`: attachments are symbols.
  for (const key of Reflect.ownKeys(props))
    if (typeof key === 'symbol' || !USES.has(key)) out[key] = Reflect.get(props, key);
  const keydown = out.onkeydown;
  out.onkeydown = (event: KeyboardEvent) => {
    if (uses(event)) event.preventDefault();
    else if (typeof keydown === 'function') keydown.call(event.currentTarget, event);
  };
  // A submit button must not submit either.
  out.onclick = (event: MouseEvent) => event.preventDefault();
  return out as HTMLButtonAttributes;
}

const ARIA_KEYS: Readonly<Record<string, string>> = {
  Ctrl: 'Control',
  Cmd: 'Meta',
  Win: 'Meta',
  Esc: 'Escape',
};

/** Key caps as `aria-keyshortcuts` wants them: "Control+Shift+G". */
export function ariaKeys(keys: readonly string[] | undefined): string | undefined {
  if (!keys || keys.length === 0) return undefined;
  return keys.map((key) => ARIA_KEYS[key] ?? key).join('+');
}
