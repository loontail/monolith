// Concentric corners (scripts/ui-snapshot.mjs checks them on every screen of the reference, and on any
// capture with --corners): what stands within reach of a rounded corner of the box it is in, its own
// corner nearer that corner's edges than the corner's radius, stands as far from both edges and takes
// the box's radius less that inset, never under the scale's least radius: one curve, the gap between
// the two as wide round the corner as along the edges. What shares a box's edge shares its radius;
// what stands further in keeps its own. Measured in the page (`readCorners`), judged here
// (`cornerProblems`), so the rule is tested without a browser.

/** The scale's least radius (`--radius-2xs`): an inner corner is never squarer. */
export const LEAST_RADIUS = 3;
/** What is off by this much or less, px, is on: a box is not laid out on whole pixels. */
export const TOLERANCE = 1;

/**
 * Every corner of a rounded element that stands within reach of a rounded corner of the nearest
 * box it is in that is rounded there: its insets from that corner's two edges (border box to border
 * box), its radii and the box's, each [x, y] after the browser scales radii that do not fit. Not
 * what pokes out of the box (a badge over a corner), nor what scrolled or is cut away by a scroller
 * between the two: only what stands still where it is drawn. `within`: what is read is inside what
 * matches it (an overlay), the whole page by default.
 * @param {import('playwright-core').Page} page
 * @param {string} [within]
 * @returns {Promise<{ el: string, corner: string, box: string, x: number, y: number, radius: number[],
 *   outer: number[] }[]>}
 */
export function readCorners(page, within = 'body') {
  return page.evaluate((within) => {
    /** Each corner: its name, its style, and which way its edges face. */
    const CORNERS = [
      ['top left', 'borderTopLeftRadius', 'left', 'top'],
      ['top right', 'borderTopRightRadius', 'right', 'top'],
      ['bottom right', 'borderBottomRightRadius', 'right', 'bottom'],
      ['bottom left', 'borderBottomLeftRadius', 'left', 'bottom'],
    ];
    /** A length of a radius: px, or a share of the box's side. */
    const length = (value, side) =>
      value.endsWith('%') ? (parseFloat(value) / 100) * side : parseFloat(value) || 0;
    const known = new Map();
    /** An element's style, border box and radii as drawn: [x, y] for each corner. */
    const read = (el) => {
      let have = known.get(el);
      if (have) return have;
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      let radii = CORNERS.map(([, property]) => {
        const [x, y = x] = style[property].split(' ');
        return [length(x, box.width), length(y, box.height)];
      });
      // Radii that do not fit their side are all scaled down by one factor (CSS Backgrounds 5.5).
      const [tl, tr, br, bl] = radii;
      const fit = Math.min(
        1,
        box.width / (tl[0] + tr[0]),
        box.width / (bl[0] + br[0]),
        box.height / (tl[1] + bl[1]),
        box.height / (tr[1] + br[1]),
      );
      if (fit < 1) radii = radii.map(([x, y]) => [x * fit, y * fit]);
      have = { style, box, radii };
      known.set(el, have);
      return have;
    };
    const round = (n) => Math.round(n * 10) / 10;
    /** Data attributes that say a state or a library's part, not what the element is. */
    const PASSING = /^data-(state|highlighted|orientation|side|align|tauri|frost|melt|bits|over|line|slot|tip)/;
    /** What names an element in a report: its tag, a data attribute or two, its role, its words. */
    const nameOf = (el) => {
      const data = [...el.attributes]
        .filter((a) => a.name.startsWith('data-') && !PASSING.test(a.name))
        .slice(0, 2)
        .map((a) => (a.value ? `[${a.name}=${a.value.slice(0, 24)}]` : `[${a.name}]`))
        .join('');
      const role = el.getAttribute('role');
      const said = el.getAttribute('aria-label') ?? el.textContent ?? '';
      const words = said.trim().replace(/\s+/g, ' ').slice(0, 28);
      return `${el.tagName.toLowerCase()}${data}${role ? `[role=${role}]` : ''}${words ? ` "${words}"` : ''}`;
    };
    const SHOWN = 2;
    /** What is pressed, and so may show a ground of its own under the pointer. */
    const ACTS =
      'button, a[href], input, select, textarea, summary, [tabindex], [data-press], [role=button], [role=tab], ' +
      '[role=option], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=treeitem], [role=row], ' +
      '[role=link], [role=checkbox], [role=radio], [role=switch], [role=combobox], [role=searchbox], [role=textbox]';
    /** A control whose mark stands inside it (a checkbox's box, a radio's, a switch's track) has no ground. */
    const MARKED = '[role=checkbox], [role=radio], [role=switch]';
    /** A colour of no share: `rgba(…, 0)`, `color(… / 0)`. */
    const clear = (colour) => colour === 'transparent' || /(?:,|\/)\s*0\)$/.test(colour);
    /** It draws something at rest: a ground, an edge, a shadow, a ring on a pseudo-element. */
    const paints = (el, style) => {
      if (!clear(style.backgroundColor) || style.backgroundImage !== 'none' || style.boxShadow !== 'none')
        return true;
      for (const side of ['Top', 'Right', 'Bottom', 'Left'])
        if (parseFloat(style[`border${side}Width`]) > 0 && !clear(style[`border${side}Color`])) return true;
      for (const pseudo of ['::before', '::after']) {
        const own = getComputedStyle(el, pseudo);
        if (own.content === 'none') continue;
        if (!clear(own.backgroundColor) || own.backgroundImage !== 'none' || own.boxShadow !== 'none') return true;
      }
      return false;
    };
    const found = [];
    const all = new Set([...document.querySelectorAll(within)].flatMap((root) => [...root.querySelectorAll('*')]));
    for (const el of all) {
      if (el.getClientRects().length === 0) continue;
      const { style, box, radii } = read(el);
      if (style.visibility === 'hidden' || box.width < SHOWN || box.height < SHOWN) continue;
      if (box.right <= 0 || box.bottom <= 0 || box.left >= innerWidth || box.top >= innerHeight) continue;
      if (radii.every(([x, y]) => x === 0 && y === 0)) continue;
      // Its corners are seen only where it draws something, at rest or under the pointer.
      const acts = el.matches(ACTS);
      if (!acts && !paints(el, style)) continue;
      // A round mark (a dot, a spinner, a picture of someone, a bar of progress, a count) is drawn
      // content, not a box: its ends are round whatever holds it.
      const half = Math.min(box.width, box.height) / 2 - 0.5;
      if (radii.every(([x, y]) => x >= half && y >= half) && !acts) continue;
      CORNERS.forEach(([corner, , across, down], k) => {
        const at = { x: across === 'left' ? box.left : box.right, y: down === 'top' ? box.top : box.bottom };
        // What scrolled, or is cut away at that corner, stands nowhere it stays.
        let moved = false;
        for (let up = el.parentElement; up && up !== document.documentElement; up = up.parentElement) {
          const outer = read(up);
          if (outer.style.display === 'contents') continue;
          const b = outer.box;
          const clips = outer.style.overflowX !== 'visible' || outer.style.overflowY !== 'visible';
          if (clips) {
            // What a scroller holds passes its box's corners as it scrolls: it stands nowhere.
            const scrolls = /auto|scroll/.test(`${outer.style.overflowX} ${outer.style.overflowY}`);
            const more = up.scrollHeight > up.clientHeight + 1 || up.scrollWidth > up.clientWidth + 1;
            if ((scrolls && more) || up.scrollTop > 0 || up.scrollLeft > 0) moved = true;
            if (at.x < b.left - 0.5 || at.x > b.right + 0.5 || at.y < b.top - 0.5 || at.y > b.bottom + 0.5)
              moved = true;
          }
          const [rx, ry] = outer.radii[k];
          if (rx === 0 || ry === 0 || up.matches(MARKED)) continue;
          const x = across === 'left' ? box.left - b.left : b.right - box.right;
          const y = down === 'top' ? box.top - b.top : b.bottom - box.bottom;
          // In the very corner of a box that cuts off what it holds: the box's curve is its.
          const cut = clips && x <= 0.5 && y <= 0.5;
          // Within reach of its corner, not out of the box.
          if (!moved && !cut && x > -0.5 && y > -0.5 && x < rx - 0.5 && y < ry - 0.5)
            found.push({
              el: nameOf(el),
              corner,
              box: nameOf(up),
              x: round(x),
              y: round(y),
              radius: radii[k].map(round),
              outer: [round(rx), round(ry)],
            });
          return;
        }
      });
    }
    return found;
  }, within);
}

/**
 * What is off of the corners `readCorners` found: insets that differ, or a radius other than the
 * box's less its inset (never under `least`), by more than `tolerance`. One line per element and box.
 * @param {{ el: string, corner: string, box: string, x: number, y: number, radius: number[],
 *   outer: number[] }[]} corners
 * @returns {string[]}
 */
export function cornerProblems(corners, { least = LEAST_RADIUS, tolerance = TOLERANCE } = {}) {
  const lines = new Map();
  /** One decimal, as the page's numbers are read. */
  const tenth = (n) => Math.round(n * 10) / 10;
  for (const c of corners) {
    // Insets that differ are said on their own; the radius is weighed against their mean.
    const inset = (c.x + c.y) / 2;
    const should = c.outer.map((r) => tenth(Math.max(least, r - inset)));
    const what = [];
    if (Math.abs(c.x - c.y) > tolerance) what.push(`${c.x} px from its side, ${c.y} from its top or foot`);
    const off = [0, 1].some((i) => Math.abs(c.radius[i] - should[i]) > tolerance);
    if (off) {
      const radius = c.radius[0] === c.radius[1] ? c.radius[0] : c.radius.join('/');
      const outer = c.outer[0] === c.outer[1] ? c.outer[0] : c.outer.join('/');
      const insets = c.x === c.y ? c.x : `${c.x}/${c.y}`;
      const wants = should[0] === should[1] ? should[0] : should.join('/');
      what.push(`${radius} round, ${insets} px into ${outer}: ${wants}`);
    }
    if (what.length === 0) continue;
    const key = `${c.el} in ${c.box}`;
    const line = lines.get(key);
    if (line) line.corners.push(c.corner);
    else lines.set(key, { corners: [c.corner], what: what.join('; ') });
  }
  return [...lines].map(([key, { corners, what }]) => `${key}, ${corners.join(', ')}: ${what}`);
}

/**
 * The corners of the page, or of what matches `within`, that are off (`cornerProblems` of
 * `readCorners`).
 * @param {import('playwright-core').Page} page
 * @param {string} [within]
 */
export async function offCorners(page, within) {
  return cornerProblems(await readCorners(page, within));
}
