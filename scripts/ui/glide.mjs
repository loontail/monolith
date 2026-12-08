// Scenes of a chat's column as the right panel opens and closes beside it (chat/columnGlide.ts): the
// transcript's rows, the composer and the head's row glide to their new place together over the
// panel's time rather than jump half the panel's width in one frame. Their places are read at every
// frame of the screen from before the click to after the glide; what paints the frost under them
// (the dock, the head) never moves by a translate, so its frost stays on the frame's drawing.

import { checked, pause, same } from './lib.mjs';

const PARTS = {
  rows: '[role="log"][aria-label="Conversation"] [data-key]',
  composer: '[data-dock] .glass-composer',
  head: '[data-chat-head-row]',
};
/** What paints the frost round the parts: the dock under the composer, the head over the rows. */
const FROST = ['[data-dock-float] > [data-dock]', '[data-chat-head]'];

/**
 * Reads the parts' left edges after every frame for `ms`, while `act` runs (as each frame was drawn:
 * read in the frame's own callback, a layout that came since would show before what the frame does
 * with it), and what paints the frost that was drawn moved; the samples, per frame.
 */
async function sampled(page, ms, act) {
  await page.evaluate(
    ([parts, frost, ms]) => {
      window.__glide = [];
      const end = performance.now() + ms;
      const look = (now) => {
        setTimeout(() => {
          const at = {};
          for (const [name, selector] of Object.entries(parts))
            at[name] = document.querySelector(selector)?.getBoundingClientRect().left ?? null;
          at.frostMoved = frost.filter((selector) => {
            const el = document.querySelector(selector);
            return el !== null && (el.getAnimations().length > 0 || getComputedStyle(el).translate !== 'none');
          });
          window.__glide.push(at);
        }, 0);
        if (now < end) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    [PARTS, FROST, ms],
  );
  await act();
  await pause(page, ms + 200);
  return page.evaluate(() => window.__glide);
}

/**
 * How `name` went: its whole move, px; whether every frame took it on toward its new place (never
 * there before a frame between, never back); and the frames drawn between its two places.
 */
function moves(samples, name) {
  const xs = samples.map((s) => s[name]).filter((x) => x !== null);
  const [from, to] = [xs[0], xs.at(-1)];
  const sign = Math.sign(to - from);
  let onward = true;
  for (let i = 1; i < xs.length; i++) if ((xs[i] - xs[i - 1]) * sign < -0.5) onward = false;
  const between = xs.filter((x) => Math.abs(x - from) > 2 && Math.abs(x - to) > 2).length;
  return { whole: Math.round(to - from), onward, between };
}

export const scenes = {
  'chat-column-glide': checked('chat-column-glide', 'ref,open:done', async (page) => {
    await page.locator(PARTS.rows).first().waitFor({ timeout: 20_000 });
    await page.mouse.move(2, 600);
    await pause(page, 400);
    for (const [what, sign] of [
      ['opens', -1],
      ['closes', 1],
    ]) {
      const samples = await sampled(page, 400, () => page.locator('[data-panel-button="files"]').click());
      const all = Object.keys(PARTS).map((name) => [name, moves(samples, name)]);
      console.log(`ui-snapshot: chat-column-glide: as the panel ${what}: ${JSON.stringify(Object.fromEntries(all))}`);
      for (const [name, { whole, onward, between }] of all) {
        // Up to half the panel's width and the frame before it: the column's whole move.
        if (Math.sign(whole) !== sign || Math.abs(whole) < 100)
          throw new Error(`as the panel ${what}, ${name} moved ${whole} px`);
        // It glides: drawn between its two places, never at the new one before that, never back.
        if (!onward || between === 0)
          throw new Error(`as the panel ${what}, ${name} jumped (${between} frames between, onward ${onward})`);
      }
      same(
        `as the panel ${what}, the rows, the composer and the head's row move as one`,
        new Set(all.map(([, { whole }]) => whole)).size,
        1,
      );
      const frost = [...new Set(samples.flatMap((s) => s.frostMoved))];
      same(`as the panel ${what}, what paints the frost drawn moved`, frost, []);
      await page.mouse.move(2, 600);
      await pause(page, 300);
    }
  }),
};
