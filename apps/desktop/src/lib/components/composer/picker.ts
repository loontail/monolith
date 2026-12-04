// Where a composer's pickers open (the model, the permission mode, the question about Bypass): at the
// composer, not at their plate inside it, so a picker never covers the composer's text and the
// composer's rim never runs into its sides.

/**
 * The box a picker opens beside: its plate's left and width, the composer card's top and foot. Over
 * it (6 px off), at the plate's left; under it where there is no room above. A plate outside a
 * composer is the box itself.
 */
export function pickerBox(plate: HTMLElement | null): DOMRect {
  const own = plate?.getBoundingClientRect() ?? new DOMRect();
  const card = plate?.closest('[data-composer-card]')?.getBoundingClientRect();
  return card ? new DOMRect(own.left, card.top, own.width, card.height) : own;
}
