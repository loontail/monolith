// What scripts/ui-snapshot.mjs checks on every capture, in the page itself
// (docs/design/redesign/design-system.md 2.1 rule 8): no text under 12 px, and, with
// --contrast, no text under 4.5:1 on the ground it stands on.

/** Text whose size or colour is not the app's: formulas, and documents drawn as their authors made them. */
const CONTENT = ['.katex', '[data-docx-page]', '[data-font-sample]', '[data-site-page]', 'svg.preview'].join(', ');

/**
 * Visible text under 12 px, at most one line per kind of element.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function smallText(page) {
  return page.evaluate((content) => {
    const seen = new Map();
    const note = (el, text) => {
      if (el.closest(content)) return;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return;
      const px = parseFloat(style.fontSize);
      if (!(px < 12)) return;
      const key = `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`;
      const have = seen.get(key);
      if (have) have.count++;
      else seen.set(key, { px, text: text.trim().slice(0, 40), count: 1 });
    };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.nodeValue?.trim() || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      if (el.getClientRects().length === 0) continue;
      note(el, n.nodeValue);
    }
    for (const el of document.querySelectorAll('input, textarea, select'))
      if (el.getClientRects().length > 0) note(el, el.placeholder || el.value || '');
    return [...seen].map(([key, v]) => `${v.px}px "${v.text}" (${v.count}x ${key.slice(0, 120)})`);
  }, CONTENT);
}

/**
 * Text under 4.5:1 against the colours painted behind it, at most one line per pair of colours
 * and kind of element. Disabled controls, text over pictures and gradients are left out.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function lowContrast(page) {
  return page.evaluate((content) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    /** A CSS colour as [r, g, b, a]. */
    const parse = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return a === 0 ? [0, 0, 0, 0] : [r, g, b, a / 255];
    };
    const over = (top, under) => {
      const a = top[3];
      return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1);
    };
    const lum = (c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const hex = (c) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    /** The colour behind an element; null where a picture or a gradient is. Opacity counts. */
    const behind = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const style = getComputedStyle(e);
        const image = style.backgroundImage;
        if (image !== 'none') return null;
        if (e.tagName === 'IFRAME' || e.tagName === 'IMG' || e.tagName === 'CANVAS') return null;
        const color = parse(style.backgroundColor);
        if (color[3] > 0) layers.push(color);
        if (color[3] === 1) break;
      }
      let out = parse(getComputedStyle(document.body).backgroundColor);
      for (const layer of layers.reverse()) out = over(layer, out);
      return out;
    };
    const opacity = (el) => {
      let o = 1;
      for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o;
    };
    const seen = new Map();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.nodeValue?.trim() || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName)) continue;
      const box = el.getClientRects()[0];
      if (!box || box.width < 2 || box.height < 2) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      // xterm.js keeps its own contrast; box drawings and dim text have their own rules there.
      const skip = `${content}, .xterm, [disabled], [aria-disabled="true"], [data-disabled], [inert], .shimmer, .sr-only`;
      if (el.closest(skip)) continue;
      const ground = behind(el);
      if (!ground) continue;
      const shownAs = opacity(el);
      if (shownAs < 0.1) continue; // shown on hover only
      const ink = parse(style.color);
      ink[3] *= shownAs;
      const shown = over(ink, ground);
      const r = ratio(shown, ground);
      if (r >= 4.495) continue;
      const key = `${hex(shown)} on ${hex(ground)} ${el.tagName.toLowerCase()}`;
      const have = seen.get(key);
      if (have) have.count++;
      else
        seen.set(key, {
          r,
          text: n.nodeValue.trim().slice(0, 40),
          count: 1,
          cls: [...el.classList].join('.').slice(0, 90),
        });
    }
    return [...seen].map(([key, v]) => `${v.r.toFixed(2)} ${key} "${v.text}" (${v.count}x ${v.cls})`);
  }, CONTENT);
}
