// Where some of a composer's pickers open (where New chat starts, the question about Bypass): at the
// composer, not at their plate on the rail under its card, so they never cover the composer's text
// and their left edge stands on the card's, as the `/` and `@` lists do. The model and the
// permission mode open at their plates, as dropdowns do.

/**
 * The box a picker opens beside: the composer's, from its card's top to its rail's foot (where the
 * plate stands). Over it (6 px off the card), at the card's left; under the rail where there is no
 * room above. A plate outside a composer is the box itself.
 */
export function pickerBox(plate: HTMLElement | null): DOMRect {
  const composer = plate?.closest('[data-composer-root]');
  return (composer ?? plate)?.getBoundingClientRect() ?? new DOMRect();
}
