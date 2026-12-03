// Where the static HTML view shows a prepared document: a nested frame with `sandbox=""` (no
// scripts, forms, popups, top navigation or same-origin access), the next one drawn unseen under the
// one that shows, which gives way to it once it is (a book's next chapter, a page read again).

/**
 * Shows `html` in a frame of its own in `stage`. With a document on screen the new frame is drawn
 * first (`.coming`, unseen) and takes its place once loaded; false, and gone, when `current` turned
 * false meanwhile (a newer document took over).
 */
export async function drawInto(
  stage: HTMLElement,
  html: string,
  title: string,
  current: () => boolean,
): Promise<boolean> {
  for (const old of stage.querySelectorAll('iframe.coming')) old.remove();
  const frame = stage.ownerDocument.createElement('iframe');
  frame.setAttribute('sandbox', '');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  frame.setAttribute('title', title);
  const shown = stage.querySelector('iframe') !== null;
  if (shown) frame.classList.add('coming');
  const drawn = new Promise<void>((done) => frame.addEventListener('load', () => done(), { once: true }));
  frame.srcdoc = html;
  stage.append(frame);
  if (shown) await drawn;
  if (!current()) {
    frame.remove();
    return false;
  }
  frame.classList.remove('coming');
  stage.replaceChildren(frame);
  return true;
}
