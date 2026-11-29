// While a box scrolls, and for a second after, it carries `data-scrolling`: theme.css shows its scroll
// bar then, as it does while the pointer is over the box. Then the thumb fades out in four steps of
// 50 ms (the attribute's value says how much of it is left; at once with less motion). An attribute,
// not a property on the box: it restyles the box alone, never what is inside it. One listener on the
// document, in the capture phase (a scroll does not bubble), passive, and it reads no layout: a
// scroll costs a timer. The viewer frames follow their own documents with it too.

/** The attribute on a box while it scrolls and its thumb shows. */
export const SCROLLING_ATTRIBUTE = 'data-scrolling';
/** How long after the last scroll the thumb starts to go. */
export const QUIET_MS = 1000;
/** The values the attribute takes while the thumb fades: the quarters of it that are left. */
export const FADE_STEPS = ['3', '2', '1'] as const;
/** How long each step of the fade shows. */
export const STEP_MS = 50;

/** Marks every box of `doc` while it scrolls, as above. Returns the stop, which unmarks them all. */
export function followScrolling(doc: Document = document): () => void {
  const timers = new Map<Element, ReturnType<typeof setTimeout>>();
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  const end = (box: Element): void => {
    clearTimeout(timers.get(box));
    timers.delete(box);
    box.removeAttribute(SCROLLING_ATTRIBUTE);
  };
  const fade = (box: Element, step: number): void => {
    const value = still?.matches ? undefined : FADE_STEPS[step];
    if (value === undefined) return end(box);
    box.setAttribute(SCROLLING_ATTRIBUTE, value);
    timers.set(
      box,
      setTimeout(() => fade(box, step + 1), STEP_MS),
    );
  };

  const onscroll = (event: Event): void => {
    const target = event.target as Node | null;
    const box = target?.nodeType === Node.ELEMENT_NODE ? (target as Element) : doc.scrollingElement;
    if (!box) return;
    clearTimeout(timers.get(box));
    if (box.getAttribute(SCROLLING_ATTRIBUTE) !== '') box.setAttribute(SCROLLING_ATTRIBUTE, '');
    timers.set(
      box,
      setTimeout(() => fade(box, 0), QUIET_MS),
    );
  };

  doc.addEventListener('scroll', onscroll, { capture: true, passive: true });
  return () => {
    doc.removeEventListener('scroll', onscroll, { capture: true });
    for (const box of [...timers.keys()]) end(box);
  };
}
