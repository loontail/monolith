// The place of a name renamed in place (`InlineInput`). The field is only as wide as its text; its
// place is the line the name stands on. A press there beside the text keeps the edit and puts the
// caret at the near end of the text, where a field that filled the place would have taken it. A
// control in the place keeps its own press, and a press outside the place leaves the field.

const CONTROL = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  '[contenteditable="true"]',
  '[role="button"]',
  '[tabindex]',
].join(',');

/** For `{@attach}` on the element that is the place of an inline field. */
export function inlinePlace(place: HTMLElement): () => void {
  const down = (event: MouseEvent): void => {
    if (event.button !== 0) return;
    const field = place.querySelector<HTMLInputElement>('[data-inline-input]');
    const at = event.target instanceof Element ? event.target : null;
    if (!field || field.disabled || !at || field.contains(at)) return;
    const control = at.closest(CONTROL);
    if (control && control !== place && place.contains(control)) return;
    // Not the focus of the row or the bar under it, and no words selected by a double press.
    event.preventDefault();
    if (document.activeElement !== field) field.focus({ preventScroll: true });
    const before = event.clientX < field.getBoundingClientRect().left;
    const caret = before ? 0 : field.value.length;
    field.setSelectionRange(caret, caret);
  };
  place.addEventListener('mousedown', down);
  return () => place.removeEventListener('mousedown', down);
}
