// What a screen reader hears once that no element on the page says by itself as it happens: the
// reason a control that is off was used. One polite region for the page, placed inside the modal
// dialog the element stands in (such a dialog hides the rest of the page from a reader), else at the
// page's end. Its words come a moment after it is placed and emptied, so the same words said again
// are heard again.

/** From the region emptied and in place to its words: a reader hears them as new. */
const SAY_MS = 100;

let region: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Says `text` to a screen reader, from where `near` stands. */
export function say(text: string, near: Element): void {
  const host = near.closest<HTMLElement>('[aria-modal="true"]') ?? document.body;
  if (!region) {
    region = document.createElement('div');
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.dataset.said = '';
  }
  if (region.parentElement !== host) host.append(region);
  region.textContent = '';
  clearTimeout(timer);
  const into = region;
  timer = setTimeout(() => (into.textContent = text), SAY_MS);
}
