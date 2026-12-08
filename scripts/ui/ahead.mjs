// Scenes of what is read ahead once the window has settled (components/shell/start.ts `readAhead`):
// the parts a first click would wait for come in idle moments after the start, so the first
// terminal opened stands drawn at once rather than as an empty band.

import { checked, pause } from './lib.mjs';

/** The scripts the page loaded after `from` ms of its clock. */
const scriptsAfter = (page, from) =>
  page.evaluate(
    (from) =>
      performance
        .getEntriesByType('resource')
        .filter((e) => e.startTime > from && /\.js(\?|$)/.test(e.name)).length,
    from,
  );

export const scenes = {
  'read-ahead': checked('read-ahead', 'ref,open:done', async (page) => {
    await page.locator('[data-chat-head]').waitFor({ timeout: 20_000 });
    const settled = await page.evaluate(() => performance.now());
    // The read starts 2 s after the start, each part in an idle moment of its own.
    await pause(page, 5000);
    const read = await scriptsAfter(page, settled);
    if (read < 5) throw new Error(`only ${read} parts read ahead while the window was idle`);
    // The first terminal opened: drawn within two frames of the key.
    await page.keyboard.press('Control+Backquote');
    const frames = await page.evaluate(
      () =>
        new Promise((done) => {
          let n = 0;
          const look = () => {
            if (document.querySelector('[data-terminal-place] .xterm')) return done(n);
            if (++n > 30) return done(n);
            requestAnimationFrame(look);
          };
          look();
        }),
    );
    if (frames > 2) throw new Error(`the terminal came ${frames} frames after its key`);
  }),
};
