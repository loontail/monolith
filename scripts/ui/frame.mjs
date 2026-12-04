// Scenes of the window's frame: the app's own drawing (lib/frame.ts), its tone with a fine grain and
// a faint glow of the colour of the project in view from the top left, in Dusk and in Fog. Each
// project of the reference's world is picked in the switcher in turn: the glow follows it, its words
// keep their contrast on the drawing's lightest spot in Dusk and its darkest in Fog as the page
// paints it, and nothing of it changes as the window loses the focus.

import { checked, pause, pickProject, same } from './lib.mjs';

/** The reference's projects, in the switcher's order of the world's folders. */
const PROJECTS = ['atlas', 'loontail-launcher', 'billing-api', 'web-admin'];

/** The colours the page paints in `clip` (CSS px), as [r, g, b] each, read back through a canvas. */
async function pixels(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const bytes = context.getImageData(0, 0, image.width, image.height).data;
    const out = [];
    for (let i = 0; i < bytes.length; i += 4) out.push([bytes[i], bytes[i + 1], bytes[i + 2]]);
    return out;
  }, png);
}

const linear = (v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const hex = (value) => {
  const v = value.trim();
  return [1, 3, 5].map((i) => Number.parseInt(v.slice(i, i + 2), 16));
};

/** The window's top left corner, where the glow is strongest and nothing stands on the frame. */
const CORNER = { x: 0, y: 0, width: 8, height: 8 };

/**
 * The frame's corner as the page paints it: the mean tone of each 4 x 4 px piece of it, the grain in
 * it as a glyph's stroke meets it; and the words' tones on the frame (`data-on-frame` makes its rows
 * `--fg`).
 */
async function corner(page) {
  const all = await pixels(page, CORNER);
  const pieces = [];
  for (let y = 0; y < CORNER.height; y += 4)
    for (let x = 0; x < CORNER.width; x += 4) {
      const sum = [0, 0, 0];
      for (let dy = 0; dy < 4; dy++)
        for (let dx = 0; dx < 4; dx++) {
          const p = all[(y + dy) * CORNER.width + x + dx];
          for (let c = 0; c < 3; c++) sum[c] += p[c];
        }
      pieces.push(sum.map((v) => v / 16));
    }
  const words = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('[data-side-bar]') ?? document.documentElement);
    return { fg: style.getPropertyValue('--fg'), muted: style.getPropertyValue('--fg-muted') };
  });
  return { pieces, fg: hex(words.fg), muted: hex(words.muted) };
}

/** What the root says of the glow: the project's tones by theme, empty for the stone's own. */
const glow = (page) =>
  page.evaluate(() => {
    const style = document.documentElement.style;
    return [style.getPropertyValue('--project-dark'), style.getPropertyValue('--project-light')];
  });

const walk = (name, dark) =>
  checked(name, dark ? 'ref,open:done' : 'ref,open:done,theme:light', async (page, { shot }) => {
    await page.locator('[data-side-bar] [data-side-row="project"]').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    same('the glass is drawn', await page.evaluate(() => document.documentElement.hasAttribute('data-glass')), true);
    const seen = new Map();
    for (const id of PROJECTS) {
      await pickProject(page, id);
      await page.mouse.move(700, 450);
      await pause(page, 400);
      same('the side bar lists it', await page.locator('[data-project-head]').getAttribute('data-project-head'), id);
      const tones = await glow(page);
      if (!tones[0] || !tones[1]) throw new Error(`${id}: no glow of its colour on the root (${tones})`);
      seen.set(id, tones.join(' '));
      const { pieces, fg, muted } = await corner(page);
      // Dusk's words are light: the lightest piece is the worst ground for them; Fog's the darkest.
      const worst = pieces.reduce((a, b) => ((luminance(b) > luminance(a)) === dark ? b : a));
      const [body, quiet] = [contrast(fg, worst), contrast(muted, worst)];
      console.log(`    ${name} ${id}: glow ${tones.join(' / ')}, words ${body.toFixed(2)}, quiet ${quiet.toFixed(2)}`);
      if (body < 7 || quiet < 4.5)
        throw new Error(`${id}: the words read ${body.toFixed(2)} and ${quiet.toFixed(2)} on the frame's corner`);
      await shot(`${name}-${id}`);
    }
    if (new Set(seen.values()).size < 2) throw new Error(`every project's frame glows alike: ${[...seen.values()]}`);
    // Another window takes the focus and gives it back: the frame stays as it is.
    const before = await pixels(page, CORNER);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true });
      window.dispatchEvent(new Event('blur'));
    });
    await pause(page, 300);
    same('the frame of an inactive window', await pixels(page, CORNER), before);
    await page.evaluate(() => {
      delete document.hasFocus;
      window.dispatchEvent(new Event('focus'));
    });
    await pause(page, 300);
    same('the frame of the active one again', await pixels(page, CORNER), before);
  });

export const scenes = {
  'frame-projects': walk('frame-projects', true),
  'frame-projects-light': walk('frame-projects-light', false),
};
