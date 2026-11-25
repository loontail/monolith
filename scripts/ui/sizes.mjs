// What the interface must measure, in CSS px, by the `data-measure` names in the page
// (docs/design/redesign/design-system.md 2.6, 5.11). One pixel of tolerance: text is not laid out
// on whole pixels.
//
// An entry is `{ w?, h?, radius?, pad?, inner?, text?, lines?, at? }`: the element's border box, its
// top left corner and its padding, or with `inner` those of the first element inside it that
// matches. `text` marks a width that its words make and `lines` a height that they make, which hold
// at the normal text size only. `at` is a selector for what has no `data-measure`.

/**
 * Where the page differs from `sizes` by more than `tolerance`; also a name the page does not have.
 * `words`: compare the widths that words make, too.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function checkSizes(page, sizes, { tolerance = 1, words = true } = {}) {
  return page.evaluate(
    ([table, slack, withWords]) => {
      const problems = [];
      for (const [name, want] of Object.entries(table)) {
        const found = [...document.querySelectorAll(want.at ?? `[data-measure="${name}"]`)]
          .map((el) => (want.inner ? el.querySelector(want.inner) : el))
          .filter((el) => el && el.getClientRects().length > 0);
        if (found.length === 0) {
          problems.push(`${name}: not on the page`);
          continue;
        }
        for (const el of found) {
          // Not the bounding box: a spinner turns, and menus grow in.
          const style = getComputedStyle(el);
          const inline = style.display === 'inline';
          const box = el.getBoundingClientRect();
          const size = {
            w: inline ? box.width : parseFloat(style.width),
            h: inline ? box.height : parseFloat(style.height),
          };
          const off = (what, is, should) => {
            if (should !== undefined && Math.abs(is - should) > slack)
              problems.push(`${name}: ${what} ${is.toFixed(2)}, not ${should}`);
          };
          if (!want.text || withWords) off('width', size.w, want.w);
          if (!(want.lines || (want.text && want.inner)) || withWords) off('height', size.h, want.h);
          if (want.pad !== undefined && style.padding !== want.pad)
            problems.push(`${name}: padding ${style.padding}, not ${want.pad}`);
          off('radius', Math.min(parseFloat(style.borderTopLeftRadius), size.h / 2 + slack), want.radius);
        }
      }
      return [...new Set(problems)];
    },
    [sizes, tolerance, words],
  );
}
