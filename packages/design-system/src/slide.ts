// The plate of a segmented control's chosen segment, as one plate that slides along the groove from
// the segment chosen last to the one chosen now (theme.css `glass-groove`, `[data-slide]`): the groove
// draws it where this says the chosen segment stands, and the segment itself draws none then. Where
// the chosen one cannot be changed (it, or the control, is off or has a reason), or none is chosen,
// the segment keeps its own look and the groove draws no plate.

/** What marks a segment that cannot be chosen now. */
const OFF = ':disabled, [data-disabled], [aria-disabled="true"], [data-why]';

/** Follows the chosen segment of the groove `el`; returns the stop. */
export function slidingPlate(el: HTMLElement): () => void {
  const place = () => {
    const chosen = el.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!chosen || chosen.matches(OFF) || el.matches('[data-disabled]')) {
      delete el.dataset.slide;
      return;
    }
    const style = el.style;
    style.setProperty('--plate-x', `${chosen.offsetLeft}px`);
    style.setProperty('--plate-y', `${chosen.offsetTop}px`);
    style.setProperty('--plate-w', `${chosen.offsetWidth}px`);
    style.setProperty('--plate-h', `${chosen.offsetHeight}px`);
    style.setProperty('--plate-r', getComputedStyle(chosen).borderRadius);
    el.dataset.slide = '';
  };
  place();
  const choices = new MutationObserver(place);
  choices.observe(el, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-checked', 'data-disabled', 'aria-disabled', 'data-why', 'disabled'],
  });
  const sizes = new ResizeObserver(place);
  sizes.observe(el);
  for (const child of el.children) sizes.observe(child);
  return () => {
    choices.disconnect();
    sizes.disconnect();
  };
}
