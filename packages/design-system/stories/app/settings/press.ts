// A story's `play` that presses what a selector finds, as a pointer does (down, up, click), once it
// is there: a menu, a select or a dialog opens as the user opens it.
//
//   <Story name="Menu open" play={pressOn('[data-account-chip]')} />

/** Waits until `selector` finds something inside `root`, for at most `ms`. */
export async function found(root: ParentNode, selector: string, ms = 4000): Promise<HTMLElement | null> {
  const end = performance.now() + ms;
  for (;;) {
    const element = root.querySelector<HTMLElement>(selector);
    if (element || performance.now() > end) return element;
    await new Promise((done) => setTimeout(done, 50));
  }
}

/**
 * Waits until `done` holds, for at most `ms`: a story's `setup` that starts something the mocks
 * finish later (a sign-in in the browser) waits for the state it shows.
 */
export async function until(done: () => boolean, ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while (!done() && performance.now() < end) await new Promise((next) => setTimeout(next, 50));
}

/**
 * The click a store takes for a row's action (`{ isTrusted: true }`, as the app's tests hand it
 * one): a story's `setup` or `play` starts what the click would start. Over the dev mocks nothing
 * runs.
 */
export const CLICK = { isTrusted: true, detail: 1 } as const;

const frame = () => new Promise((done) => requestAnimationFrame(done));

/**
 * Presses an element as a pointer does: a menu's trigger opens on the press itself, a button on
 * the click that follows, which comes only where the press opened nothing.
 */
export async function press(element: HTMLElement): Promise<void> {
  const at = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
  element.dispatchEvent(new PointerEvent('pointerdown', at));
  element.dispatchEvent(new MouseEvent('mousedown', at));
  element.dispatchEvent(new PointerEvent('pointerup', at));
  element.dispatchEvent(new MouseEvent('mouseup', at));
  await frame();
  if (element.getAttribute('aria-expanded') !== 'true') element.click();
}

/** A `play` that presses each selector in turn, each once it is there (in the page: overlays too). */
export const pressOn =
  (...selectors: string[]) =>
  async (): Promise<void> => {
    for (const selector of selectors) {
      const element = await found(document, selector);
      if (!element) return;
      await press(element);
      await new Promise((done) => setTimeout(done, 150));
    }
  };
