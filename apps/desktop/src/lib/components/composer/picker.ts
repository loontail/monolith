// Where a composer's pickers open (where New chat starts, the model, the permission mode, the question
// about Bypass): at the composer, not at their plate on the rail under its card, so a picker never
// covers the composer's text and the card's rim never runs into its sides.

/**
 * The box a picker opens beside: its plate's left and width, the composer's top (its card's) and foot
 * (the rail's, where the plate stands). Over it (6 px off the card), at the plate's left; under the
 * rail where there is no room above. A plate outside a composer is the box itself.
 */
export function pickerBox(plate: HTMLElement | null): DOMRect {
  const own = plate?.getBoundingClientRect() ?? new DOMRect();
  const composer = plate?.closest('[data-composer-root]')?.getBoundingClientRect();
  return composer ? new DOMRect(own.left, composer.top, own.width, composer.height) : own;
}
