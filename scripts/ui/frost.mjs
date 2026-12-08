// Scenes of the panes' frost while their content scrolls (theme.css): nothing in the window paints a
// picture fixed to it (one Chromium cannot composite makes every scroll of the window one the main
// thread repaints and the compositor waits for); what paints the frame's drawing stands it at its
// own place on the window (lib/frost.ts), after a scroll too, so nothing that moves paints it; every
// scroller of a pane is clear and composited, at 100 % too, and a well in the chat is its veil over
// the frost. The long views of the reference's world, each scrolled a little: the chat with its
// commands' outputs open, a file of 25,000 lines in the editor, the Git graph and a long folder in
// the Files tree; and a chat whose column glided as the right panel came and went beside it.
// scripts/scroll-bench.mjs measures what they cost.

import { checked, pause, same } from './lib.mjs';

const LOG = '[role="log"][aria-label="Conversation"]';

/** What in the window paints a picture fixed to it, a pseudo-element too. */
const fixedPictures = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const el of document.querySelectorAll('*'))
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(el, pseudo);
        if (pseudo && style.content === 'none') continue;
        if (!style.backgroundAttachment.includes('fixed') || style.backgroundImage === 'none') continue;
        found.push(`${el.tagName.toLowerCase()}${pseudo ?? ''}.${[...el.classList].join('.')}`);
      }
    return [...new Set(found)];
  });

/**
 * What paints the frame's drawing (its grain) or the panes' sheen but not where it stands on the
 * window: its place (`--frost-x`, `--frost-y`) more than half a pixel off its box, as one that moved
 * with a scroller would be. A view kept behind another tab paints nothing and is not placed.
 */
const misplaced = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const el of document.querySelectorAll('[data-island], [data-island] *, [data-side-pane]')) {
      if (el.closest('[data-tab-view][inert]')) continue;
      for (const pseudo of [null, '::before']) {
        const style = getComputedStyle(el, pseudo);
        if (pseudo && style.content === 'none') continue;
        const paints = style.backgroundImage.includes('feTurbulence') || el.hasAttribute('data-side-pane');
        const box = el.getBoundingClientRect();
        if (!paints || box.width === 0 || box.height === 0) continue;
        const x = parseFloat(style.getPropertyValue('--frost-x'));
        const y = parseFloat(style.getPropertyValue('--frost-y'));
        if (Math.abs(x - box.left) <= 0.5 && Math.abs(y - box.top) <= 0.5) continue;
        const name = [el.tagName.toLowerCase(), ...[...el.classList].filter((c) => /surface|cm-|overflow/.test(c))];
        found.push(`${name.join('.')}${pseudo ?? ''} at ${box.left},${box.top}, placed at ${x},${y}`);
      }
    }
    return found;
  });

/**
 * How the scroller `selector` stands: whether it asks to be composited (it scrolls without a
 * repaint), its ground's colour, and whether it paints a picture fixed to the window.
 */
const composited = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el);
      const fixed = style.backgroundAttachment.includes('fixed') && style.backgroundImage !== 'none';
      return `${style.willChange}, ${style.backgroundColor}${fixed ? ', a picture fixed to the window' : ''}`;
    });

/** Scrolls `selector` a little down and back, so what comes into view while it scrolls is there too. */
async function scrollSome(page, selector) {
  const box = page.locator(selector).first();
  await box.evaluate((el) => (el.scrollTop += el.clientHeight * 1.5));
  await pause(page, 300);
  await box.evaluate((el) => (el.scrollTop -= el.clientHeight * 0.5));
  await pause(page, 300);
}

/**
 * A view checked: its scroller composited and clear, nothing in the window painted fixed to it, and
 * what paints the frame's drawing where it stands after the scroll.
 */
const still = (name, flags, scroller, prepare) =>
  checked(name, flags, async (page) => {
    await prepare(page);
    await page.locator(scroller).first().waitFor({ timeout: 20_000 });
    await scrollSome(page, scroller);
    same(`${name}: its scroller`, await composited(page, scroller), 'scroll-position, rgba(0, 0, 0, 0)');
    same(`${name}: pictures fixed to the window`, await fixedPictures(page), []);
    same(`${name}: the frame's drawing painted off its place`, await misplaced(page), []);
  });

export const scenes = {
  // The long turn opened, a screen of its commands' outputs open: each well its veil over the frost.
  'frost-still-chat': still('frost-still-chat', 'ref,chat-long,open:done', LOG, async (page) => {
    const log = page.locator(LOG);
    await log.locator('[data-key]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    await log.locator('[data-work-line][aria-expanded="false"]').last().click();
    await pause(page, 600);
    await log.locator('[data-work-line]').last().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await pause(page, 300);
    await log.evaluate((box) => {
      const view = box.getBoundingClientRect();
      for (const toggle of box.querySelectorAll('[data-step="bash"] [data-step-toggle][aria-expanded="false"]')) {
        const at = toggle.getBoundingClientRect();
        if (at.top >= view.top && at.bottom <= view.bottom) toggle.click();
      }
    });
    await pause(page, 400);
    const wells = await log.locator('.surface-side').evaluateAll((all) =>
      all.map((el) => {
        const probe = el.appendChild(document.createElement('span'));
        probe.style.color = 'var(--well-on-pane)';
        const veil = getComputedStyle(probe).color;
        probe.remove();
        return getComputedStyle(el).backgroundColor === veil;
      }),
    );
    if (wells.length === 0) throw new Error('no command’s output open');
    same('every well in the chat is its veil over the frost', wells.every(Boolean), true);
  }),
  'frost-still-file': still(
    'frost-still-file',
    'ref,open:working,find-many,tabs:git=atlas+file=atlas/docs/trace.txt',
    '[data-tab-view]:not([inert]) .cm-scroller',
    async (page) => {
      await page.waitForFunction(
        () => (document.querySelector('[data-tab-view]:not([inert]) .cm-scroller')?.scrollHeight ?? 0) > 100_000,
        undefined,
        { timeout: 20_000 },
      );
    },
  ),
  'frost-still-git': still(
    'frost-still-git',
    'ref,open:working,tabs:git=atlas,column:changes,git-big',
    '[data-git-rows]',
    async (page) => {
      await page.waitForFunction(
        () => Number(document.querySelector('[data-git-graph]')?.dataset.gitCommits) >= 20_000,
        undefined,
        { timeout: 20_000 },
      );
    },
  ),
  // The right panel opened and closed beside a chat, its column gliding each time: once it stands,
  // the dock's fade under the composer and every other frost stand on the frame's drawing, where a
  // glide that drew them aside would have left them.
  'frost-still-glide': checked('frost-still-glide', 'ref,open:done', async (page, { resize }) => {
    await page.locator(`${LOG} [data-key]`).first().waitFor({ timeout: 20_000 });
    await resize(1440, 900);
    await page.mouse.move(2, 680);
    await pause(page, 600);
    for (const what of ['opened', 'closed']) {
      await page.locator('[data-panel-button="files"]').click();
      await page.mouse.move(2, 680);
      await pause(page, 900);
      same(`the panel ${what}: the frame's drawing painted off its place`, await misplaced(page), []);
    }
  }),
  'frost-still-files': still(
    'frost-still-files',
    'ref,open:done,tabs:git=atlas+chat,panel:files,files-many',
    '[data-file-tree] [role="tree"]',
    async (page) => {
      const tree = page.locator('[data-file-tree] [role="tree"][data-tree-settled]');
      await tree.waitFor({ timeout: 20_000 });
      await tree.locator('[data-file-row]', { hasText: 'fixtures' }).first().click();
      await pause(page, 600);
    },
  ),
};
