// Scenes of a chat's column as the right panel opens and closes beside it (chat/columnGlide.ts): the
// transcript's rows, the composer and the head's row glide to their new place together, from the
// same frame, over the panel's time rather than jump half the panel's width in one frame: in the
// reference's window, where the head's row keeps its parent's width as the island narrows, and in a
// narrower one, where the column narrows with it. Their places are read at every frame of the screen
// from before the click to after the glide; what paints the frost under them (the dock, the head)
// never moves by a translate, so its frost stays on the frame's drawing.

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

/** The most the parts were apart, in any one frame, from where they stood together before, px. */
function apart(samples) {
  const names = Object.keys(PARTS);
  const whole = samples.filter((s) => names.every((name) => s[name] !== null));
  let most = 0;
  for (const s of whole) {
    const moved = names.map((name) => s[name] - whole[0][name]);
    most = Math.max(most, Math.max(...moved) - Math.min(...moved));
  }
  return Math.round(most);
}

export const scenes = {
  'chat-column-glide': checked('chat-column-glide', 'ref,open:done', async (page, { resize }) => {
    await page.locator(PARTS.rows).first().waitFor({ timeout: 20_000 });
    for (const [width, height] of [
      [1440, 900],
      [1280, 820],
    ]) {
      await resize(width, height);
      await page.mouse.move(2, height - 220);
      await pause(page, 600);
      for (const [what, sign] of [
        ['opens', -1],
        ['closes', 1],
      ]) {
        const at = `at ${width} x ${height}, as the panel ${what}`;
        const samples = await sampled(page, 400, () => page.locator('[data-panel-button="files"]').click());
        const all = Object.keys(PARTS).map((name) => [name, moves(samples, name)]);
        console.log(`ui-snapshot: chat-column-glide: ${at}: ${JSON.stringify(Object.fromEntries(all))}`);
        for (const [name, { whole, onward, between }] of all) {
          // Up to half the panel's width and the frame before it: the column's whole move.
          if (Math.sign(whole) !== sign || Math.abs(whole) < 100) throw new Error(`${at}, ${name} moved ${whole} px`);
          // It glides: drawn between its two places, never at the new one before that, never back.
          if (!onward || between === 0)
            throw new Error(`${at}, ${name} jumped (${between} frames between, onward ${onward})`);
        }
        same(
          `${at}, the rows, the composer and the head's row move as one`,
          new Set(all.map(([, { whole }]) => whole)).size,
          1,
        );
        // From the same frame, in every frame: none of them a frame ahead of the others.
        same(`${at}, the most the parts were apart in a frame, px`, apart(samples), 0);
        const frost = [...new Set(samples.flatMap((s) => s.frostMoved))];
        same(`${at}, what paints the frost drawn moved`, frost, []);
        await page.mouse.move(2, height - 220);
        await pause(page, 300);
      }
    }
  }),
};
