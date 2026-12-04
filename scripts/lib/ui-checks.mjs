// What scripts/ui-snapshot.mjs checks on every capture, in the page itself: no text under 12 px, with
// --contrast no text under 4.5:1 on the ground it stands on, and with --focus no control whose focus
// cannot be seen. Text is what stands in the page, what `::before` and `::after` write, and what a field
// shows: its value, or its placeholder.

/** Text whose size or colour is not the app's: formulas, and documents drawn as their authors made them. */
const CONTENT = ['.katex', '[data-docx-page]', '[data-font-sample]', '[data-site-page]', 'svg.preview'].join(', ');

/**
 * Every kind of visible text: one entry per element kind and look, with its size and, where its
 * ground is a plain colour, its contrast.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<{ px: number, kind: string, tag: string, cls: string, text: string, count: number,
 *   contrast: { ratio: number, ink: string, ground: string } | null }[]>}
 */
function readTexts(page) {
  return page.evaluate((content) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const colours = new Map();
    /** A CSS colour as [r, g, b, a]. */
    const parse = (css) => {
      let value = colours.get(css);
      if (value) return value;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      value = a === 0 ? [0, 0, 0, 0] : [r, g, b, a / 255];
      colours.set(css, value);
      return value;
    };
    const over = (top, under) => {
      const a = top[3];
      return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
    };
    const lum = (c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratioOf = (a, b) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const hex = (c) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    /** The colour behind an element; null where a picture or a gradient is. Opacity counts. */
    const behind = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const style = getComputedStyle(e);
        if (style.backgroundImage !== 'none') return null;
        if (e.tagName === 'IFRAME' || e.tagName === 'IMG' || e.tagName === 'CANVAS') return null;
        const color = parse(style.backgroundColor);
        if (color[3] > 0) layers.push(color);
        if (color[3] === 1) break;
      }
      let out = parse(getComputedStyle(document.body).backgroundColor);
      for (const layer of layers.reverse()) out = over(layer, out);
      return out;
    };
    const opacityOf = (el) => {
      let o = 1;
      for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o;
    };
    // xterm.js keeps its own contrast; box drawings and dim text have their own rules there.
    const plain = `${content}, .xterm, [disabled], [aria-disabled="true"], [data-disabled], [inert], .shimmer, .sr-only`;

    /** The contrast of text drawn with `style` on `el`; null where it does not count. */
    const contrastOf = (el, style, pseudo) => {
      const box = el.getClientRects()[0];
      if (!box || box.width < 2 || box.height < 2 || el.closest(plain)) return null;
      let ground = behind(el);
      if (!ground) return null;
      const own = pseudo ? parse(style.backgroundColor) : null;
      if (own && own[3] > 0) ground = over(own, ground);
      const shownAs = opacityOf(el) * (pseudo ? Number(style.opacity) : 1);
      if (shownAs < 0.1) return null; // shown on hover only
      const ink = [...parse(style.color)];
      if (ink[3] < 0.1) return null; // the address field under its own drawing of the address
      ink[3] *= shownAs;
      const shown = over(ink, ground);
      return { ratio: ratioOf(shown, ground), ink: hex(shown), ground: hex(ground) };
    };

    const seen = new Map();
    const note = (el, style, text, pseudo = '') => {
      if (text.trim() === '' || el.closest(content)) return;
      if (style.visibility === 'hidden' || style.display === 'none') return;
      const px = parseFloat(style.fontSize);
      const contrast = contrastOf(el, style, pseudo.startsWith('::before') || pseudo.startsWith('::after'));
      const tag = `${el.tagName.toLowerCase()}${pseudo}`;
      const cls = [...el.classList].join('.');
      const key = `${px} ${tag}.${cls} ${contrast ? `${contrast.ink} ${contrast.ground}` : ''}`;
      const have = seen.get(key);
      if (have) have.count++;
      else seen.set(key, { px, kind: `${tag}.${cls}`, tag, cls, text: text.trim().slice(0, 40), count: 1, contrast });
    };

    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.nodeValue?.trim() || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      if (el.getClientRects().length > 0) note(el, getComputedStyle(el), n.nodeValue);
    }
    for (const el of document.body.querySelectorAll('*')) {
      if (el.getClientRects().length === 0) continue;
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(el, pseudo);
        if (style.content === 'none' || style.content === 'normal') continue;
        const written = [...style.content.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join('');
        note(el, style, written, pseudo);
      }
    }
    const shows = (el) => {
      if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.textContent ?? '';
      return /^(checkbox|radio|range|color|file|hidden|image)$/.test(el.type) ? '' : el.value;
    };
    for (const el of document.querySelectorAll('input, textarea, select')) {
      if (el.getClientRects().length === 0) continue;
      const value = shows(el);
      if (value) note(el, getComputedStyle(el), value);
      else if (el.placeholder) note(el, getComputedStyle(el, '::placeholder'), el.placeholder, '::placeholder');
    }
    return [...seen.values()];
  }, CONTENT);
}

/** `list` without its repeats of `key`; the counts add up. */
function grouped(list, key) {
  const out = new Map();
  for (const entry of list) {
    const have = out.get(key(entry));
    if (have) have.count += entry.count;
    else out.set(key(entry), { ...entry });
  }
  return [...out.values()];
}

/**
 * Visible text under 12 px, at most one line per kind of element.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export async function smallText(page) {
  const small = (await readTexts(page)).filter((t) => t.px < 12);
  return grouped(small, (t) => t.kind).map((t) => `${t.px}px "${t.text}" (${t.count}x ${t.kind.slice(0, 120)})`);
}

/**
 * Text under 4.5:1 against the colours painted behind it, at most one line per pair of colours
 * and kind of element. Disabled controls, text over pictures and gradients are left out.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export async function lowContrast(page) {
  const low = (await readTexts(page)).filter((t) => t.contrast && t.contrast.ratio < 4.495);
  return grouped(low, (t) => `${t.contrast.ink} on ${t.contrast.ground} ${t.tag}`).map(
    (t) =>
      `${t.contrast.ratio.toFixed(2)} ${t.contrast.ink} on ${t.contrast.ground} ${t.tag} "${t.text}" ` +
      `(${t.count}x ${t.cls.slice(0, 90)})`,
  );
}

/**
 * Controls whose keyboard focus cannot be seen: nothing changes, the change is too weak, or a
 * clipped container cuts the ring (2.8: `focus-inset` there). Every control takes the focus in
 * turn, so run it last.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function hiddenFocus(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const parse = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const lum = ([r, g, b]) => {
      const part = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
    };
    const contrast = (a, b) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const ground = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 255) break;
      }
      return layers.reverse().reduce((under, top) => under.map((v, i) => v + (top[i] - v) * (top[3] / 255)), [0, 0, 0, 255]);
    };
    /** What could say "focused" on an element and around it. */
    const look = (el) => {
      const out = [];
      for (let e = el, depth = 0; e && depth < 4; e = e.parentElement, depth++) {
        const s = getComputedStyle(e);
        out.push({
          e,
          outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? parse(s.outlineColor) : null,
          reach: parseFloat(s.outlineOffset),
          width: parseFloat(s.outlineWidth),
          // Each side: a field among controls says its focus with the line under it alone.
          border: ['Top', 'Right', 'Bottom', 'Left'].map((side) =>
            parseFloat(s[`border${side}Width`]) > 0 ? s[`border${side}Color`] : '',
          ),
          // A box whose content reaches its edge draws its ring on an `::after` over that content
          // (under glass a card of rows, a card that is a field): its focus is there.
          shadow:
            [s.boxShadow, getComputedStyle(e, '::after').boxShadow].filter((v) => v !== 'none').join(', ') ||
            'none',
          underline: s.textDecorationLine,
          ground: ground(e),
          // An outer ring stands on what is around the element.
          under: ground(parseFloat(s.outlineOffset) < 0 ? e : (e.parentElement ?? e)),
        });
      }
      return out;
    };
    /** The boxes that cut what `el` paints outside itself. */
    const clips = (el) => {
      const out = [{ left: 0, top: 0, right: innerWidth, bottom: innerHeight }];
      let position = getComputedStyle(el).position;
      for (let e = el.parentElement; e && position !== 'fixed'; e = e.parentElement) {
        const s = getComputedStyle(e);
        const holds = s.position !== 'static' || s.transform !== 'none' || s.contain.includes('paint');
        if (position === 'absolute' && !holds) continue;
        const box = e.getBoundingClientRect();
        const x = s.overflowX !== 'visible' || s.contain.includes('paint');
        const y = s.overflowY !== 'visible' || s.contain.includes('paint');
        if ((x || y) && s.display !== 'contents')
          out.push({
            left: x ? box.left + e.clientLeft : -Infinity,
            right: x ? box.left + e.clientLeft + e.clientWidth : Infinity,
            top: y ? box.top + e.clientTop : -Infinity,
            bottom: y ? box.top + e.clientTop + e.clientHeight : Infinity,
          });
        position = s.position;
      }
      return out;
    };
    /** The sides of a ring that are cut away. */
    const cut = ({ e, reach, width }) => {
      const b = e.getBoundingClientRect();
      const around = clips(e);
      // A page longer than its scroller scrolls: its far edges are off screen, not cut.
      const taller = around.some((c) => b.height > c.bottom - c.top);
      const wider = around.some((c) => b.width > c.right - c.left);
      const near = reach;
      const far = reach + width;
      const bands = {
        top: [b.left, b.top - far, b.right, b.top - near],
        bottom: [b.left, b.bottom + near, b.right, b.bottom + far],
        left: [b.left - far, b.top, b.left - near, b.bottom],
        right: [b.right + near, b.top, b.right + far, b.bottom],
      };
      return Object.entries(bands)
        .filter(([side, [l, t, r, btm]]) => {
          if (side === 'top' || side === 'bottom' ? taller : wider) return false;
          let box = { l, t, r, b: btm };
          for (const c of around)
            box = { l: Math.max(box.l, c.left), t: Math.max(box.t, c.top), r: Math.min(box.r, c.right), b: Math.min(box.b, c.bottom) };
          const flat = side === 'top' || side === 'bottom';
          const thick = flat ? box.b - box.t : box.r - box.l;
          const long = flat ? box.r - box.l : box.b - box.t;
          const whole = flat ? r - l : btm - t;
          return thick < 0.9 || long < whole * 0.4;
        })
        .map(([side]) => side);
    };

    const found = new Map();
    const report = (el, what) => {
      const name = el.getAttribute('aria-label') || el.textContent?.trim() || el.getAttribute('placeholder') || el.id;
      const key = `${what} ${el.tagName.toLowerCase()}.${[...el.classList].join('.').slice(0, 100)}`;
      const have = found.get(key);
      if (have) have.count++;
      else found.set(key, { name: (name ?? '').replace(/\s+/g, ' ').slice(0, 40), count: 1 });
    };
    // The look at the end of a transition is what counts.
    const still = new CSSStyleSheet();
    still.replaceSync('*, ::before, ::after { transition: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
    const controls = document.querySelectorAll(
      'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]',
    );
    // The ring shows only where the keys moved the focus (lib/keys/modality.ts): as if they had.
    const keyed = document.documentElement.hasAttribute('data-keys');
    document.documentElement.setAttribute('data-keys', '');
    for (const el of controls) {
      if (!el.isConnected || el.tabIndex < 0 || el.closest('[inert]') || el.getClientRects().length === 0) continue;
      // Editors, terminals and documents have focus of their own (a caret); a handle shows a line
      // (2.10). The text of an editor that cannot be edited has no caret: it needs a ring.
      const caret =
        (el.closest('.cm-editor') && el.getAttribute('contenteditable') !== 'false') || el.matches('[data-inline-input]');
      if (caret || el.closest('.xterm, iframe') || el.matches('.cursor-col-resize, .cursor-row-resize')) continue;
      // A menu's row is lit by its ground alone under the keys (components/ui/menu/look.ts); a menu's
      // rows are no tab stops, and a row drawn as one that is (`data-menu-row`) is lit the same.
      if (el.matches('[data-menu-row]')) continue;
      document.activeElement?.blur?.();
      const before = look(el);
      el.focus({ focusVisible: true });
      if (document.activeElement !== el) continue;
      const after = look(el);
      const ring = after.find((a, i) => a.outline && !before[i].outline);
      if (ring) {
        const seen = contrast(ring.outline, ring.under);
        const sides = cut(ring);
        if (seen < 3) report(el, `a ring of ${seen.toFixed(1)}:1`);
        else if (sides.length) report(el, sides.length === 4 ? 'no ring left' : `a ring cut ${sides.join(', ')}`);
        continue;
      }
      let best = 1;
      let other = false;
      /** A colour as it shows over `under` (a transparent border is its ground). */
      const over = (css, under) => {
        const [r, g, b, alpha] = parse(css);
        return [r, g, b].map((v, k) => under[k] + (v - under[k]) * (alpha / 255)).concat(255);
      };
      after.forEach((a, i) => {
        const was = before[i];
        a.border.forEach((side, k) => {
          const then = was.border[k];
          if (side !== then && side && then)
            best = Math.max(best, contrast(over(side, a.ground), over(then, was.ground)));
        });
        if (a.shadow !== was.shadow && a.shadow !== 'none') other = true;
        if (a.underline !== was.underline && a.underline.includes('underline')) other = true;
        best = Math.max(best, contrast(a.ground, was.ground));
      });
      // A text field has its caret: its border steps up from the edge to the focus colour, no more.
      const least = el.matches('input, textarea') ? 1.4 : 3;
      if (!other && best < least) report(el, best === 1 ? 'nothing changes' : `a change of ${best.toFixed(1)}:1`);
    }
    if (!keyed) document.documentElement.removeAttribute('data-keys');
    document.activeElement?.blur?.();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== still);
    return [...found].map(([key, v]) => `${key} "${v.name}" (${v.count}x)`);
  });
}

/**
 * What axe-core finds of serious or critical impact, with all of its
 * rules: one line per rule and element. Under forced colours the system paints text and ground, so
 * axe's colour contrast says nothing there and is left out. Its source is evaluated over CDP, which
 * the page's CSP does not hold; it changes nothing in the page but a global `axe`.
 * @param {import('playwright-core').Page} page
 * @param {string} source axe-core's `axe.min.js`
 * @returns {Promise<string[]>}
 */
export async function axeFindings(page, source) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(source);
  return page.evaluate(async () => {
    const forced = matchMedia('(forced-colors: active)').matches;
    const rules = forced ? { 'color-contrast': { enabled: false } } : {};
    const { violations } = await window.axe.run(document, { resultTypes: ['violations'], rules });
    return violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id}: ${n.target.join(' > ').slice(0, 140)} (${v.help})`));
  });
}

/**
 * What still moves where less motion is asked for: every animation and
 * transition that runs, one line per element and kind. Reduced motion ends them at once; a spinner
 * stands still.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function moving(page) {
  return page.evaluate(() => {
    const found = new Map();
    for (const a of document.getAnimations()) {
      if (a.playState !== 'running') continue;
      const el = a.effect?.target;
      const what = `${el?.tagName?.toLowerCase() ?? '?'}.${[...(el?.classList ?? [])].join('.').slice(0, 90)}: ${a.animationName ?? a.transitionProperty ?? 'animation'}`;
      found.set(what, (found.get(what) ?? 0) + 1);
    }
    return [...found].map(([what, count]) => `still moves: ${what} (${count}x)`);
  });
}
