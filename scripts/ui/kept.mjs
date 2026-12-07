// Scenes of a view kept behind another tab (shell/CenterArea.svelte, kept.ts): while another tab
// shows it is skipped by the engine (`content-visibility: hidden`: no style, layout or paint of it,
// at every step of a resize too), and shown again it is as it was left: a long chat at the same row
// and offset, its windowed list's rows where they belong, and what paints the panes' frost in it at
// its place on the window (lib/frost.ts places it as it shows, not while it is hidden).

import { checked, pause, same } from './lib.mjs';

const LOG = '[role="log"][aria-label="Conversation"]';

/** The first row in view of the transcript: its key and its offset from the list's top, px. */
const firstInView = (page) =>
  page.locator(LOG).evaluate((log) => {
    const top = log.getBoundingClientRect().top;
    const rows = [...log.querySelectorAll('[data-key]')]
      .map((el) => ({ key: el.dataset.key, at: el.getBoundingClientRect().top - top }))
      .filter((r) => r.at >= 0)
      .sort((a, b) => a.at - b.at);
    return rows[0] ? { key: rows[0].key, at: Math.round(rows[0].at), scroll: Math.round(log.scrollTop) } : null;
  });

/** Rows of the windowed list that overlap the one before them: drawn at a height that is wrong. */
const overlapping = (page) =>
  page.locator(LOG).evaluate((log) => {
    const rows = [...log.querySelectorAll('[data-key]')]
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    let found = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i].top < rows[i - 1].bottom - 1) found++;
    return found;
  });

/** What in the view on screen paints the frame's drawing off its place on the window. */
const misplaced = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const el of document.querySelectorAll('[data-tab-view]:not([inert]) :is([data-island], [data-island] *)')) {
      const style = getComputedStyle(el);
      if (!style.backgroundImage.includes('feTurbulence')) continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const [x, y] = ['--frost-x', '--frost-y'].map((p) => parseFloat(style.getPropertyValue(p)));
      if (Math.abs(x - box.left) > 0.5 || Math.abs(y - box.top) > 0.5) found.push(`${el.tagName} at ${box.left},${box.top}`);
    }
    return found;
  });

export const scenes = {
  // A long chat read halfway, Git shown over it, the window resized meanwhile, the chat shown again.
  'kept-chat': checked('kept-chat', 'ref,chat-long,open:done,tabs:git=atlas+chat', async (page, tools) => {
    const log = page.locator(LOG);
    await log.locator('[data-key]').first().waitFor({ timeout: 20_000 });
    await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    await log.locator('[data-work-line][aria-expanded="false"]').last().click();
    await pause(page, 600);
    await log.evaluate((el) => (el.scrollTop = Math.round(el.scrollHeight / 2)));
    await pause(page, 600);
    const read = await firstInView(page);
    if (!read) throw new Error('no row in view');
    await page.locator('.tab[data-tab-id="git:atlas"]').click();
    await page.locator('[data-git-tab]').waitFor({ timeout: 20_000 });
    await pause(page, 400);
    const kept = page.locator('[data-tab-view="chat"]');
    same('the chat is kept', await kept.count(), 1);
    same(
      'kept behind Git: inert, unseen and skipped',
      await kept.evaluate((el) => [
        el.hasAttribute('inert'),
        getComputedStyle(el).visibility,
        getComputedStyle(el).contentVisibility,
      ]),
      [true, 'hidden', 'hidden'],
    );
    await tools.resize(1300, 860);
    await pause(page, 400);
    await tools.resize(1440, 900);
    await pause(page, 400);
    await page.locator('.tab[data-tab-id="chat"]').click();
    await pause(page, 600);
    same('shown again', await kept.evaluate((el) => getComputedStyle(el).contentVisibility), 'visible');
    same('at the row and offset it was read at', await firstInView(page), read);
    same('its rows one under another', await overlapping(page), 0);
    same("the frame's drawing at its place", await misplaced(page), []);
  }),
};
