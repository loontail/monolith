// A view kept behind another tab (the app's centre keeps them): unseen and skipped by the engine
// (`content-visibility: hidden`), its element marked `data-kept`. What is in it reads no layout and
// no style while it is kept: such a read makes the engine lay out what it skips (Chromium says so,
// "Rendering was performed in a subtree hidden by content-visibility"), for a picture nobody sees.
// What measures puts its reads off until the view shows again (`whenShown`), and does them then.

/** Marks the element of a view kept behind another tab. */
export const KEPT_MARK = 'data-kept';

/** `el` stands in a view kept behind another tab: a look at the DOM, no layout or style read. */
export function isKept(el: Element): boolean {
  return el.closest(`[${KEPT_MARK}]`) !== null;
}

/**
 * Runs `run` now where `el` shows, else once the view that keeps it shows again (its `data-kept`
 * gone), unless it is cancelled first. Returns the cancel.
 */
export function whenShown(el: Element, run: () => void): () => void {
  let watch: MutationObserver | null = null;
  const look = () => {
    watch?.disconnect();
    watch = null;
    // Kept by the view nearest to it, or by one further up once that one shows.
    const kept = el.closest(`[${KEPT_MARK}]`);
    if (!kept) {
      run();
      return;
    }
    if (typeof MutationObserver === 'undefined') return;
    watch = new MutationObserver(() => {
      if (!kept.hasAttribute(KEPT_MARK)) look();
    });
    watch.observe(kept, { attributes: true, attributeFilter: [KEPT_MARK] });
  };
  look();
  return () => {
    watch?.disconnect();
    watch = null;
  };
}
