// Scenes of the panes' frost while their content scrolls (theme.css): nothing that moves as a scroller
// scrolls paints a picture fixed to the window, which Chromium and WebKit paint again for every frame
// of a scroll; every scroller of a pane is clear and composited, at 100 % too, and a well in the
// chat is its veil over the frost. The long views of the reference's world, each scrolled a little:
// the chat with its commands' outputs open, a file of 25,000 lines in the editor, the Git graph and
// a long folder in the Files tree. scripts/scroll-bench.mjs measures what they cost.

import { checked, pause, same } from './lib.mjs';

const LOG = '[role="log"][aria-label="Conversation"]';

/**
 * What in the islands paints a picture fixed to the window and moves as a scroller scrolls: the
 * scroller's own picture, or one of what is in it, but for what sticks to its top or foot (it stands
 * still on the window) and a gutter while its scroller is scrolled sideways.
 */
const moving = (page) =>
  page.evaluate(() => {
    const scrolls = (el) => {
      const style = getComputedStyle(el);
      return /auto|scroll/.test(`${style.overflowX} ${style.overflowY}`);
    };
    const found = [];
    for (const el of document.querySelectorAll('[data-island], [data-island] *')) {
      const style = getComputedStyle(el);
      if (!style.backgroundAttachment.includes('fixed') || style.backgroundImage === 'none') continue;
      const sticks = style.position === 'sticky' && (style.top !== 'auto' || style.bottom !== 'auto');
      let inside = scrolls(el);
      for (let up = el.parentElement; up && !inside; up = up.parentElement) {
        if (up.hasAttribute('data-island')) break;
        inside = scrolls(up);
      }
      if (!inside || sticks || el.closest('[data-scrolled-x]')) continue;
      const name = [el.tagName.toLowerCase(), ...[...el.classList].filter((c) => /surface|cm-|overflow/.test(c))];
      found.push(`${name.join('.')} ${[...el.attributes].map((a) => a.name).filter((n) => n.startsWith('data-')).join(' ')}`);
    }
    return [...new Set(found)];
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

/** A view checked: its scroller composited and clear, nothing moving in it painted fixed. */
const still = (name, flags, scroller, prepare) =>
  checked(name, flags, async (page) => {
    await prepare(page);
    await page.locator(scroller).first().waitFor({ timeout: 20_000 });
    await scrollSome(page, scroller);
    same(`${name}: its scroller`, await composited(page, scroller), 'scroll-position, rgba(0, 0, 0, 0)');
    same(`${name}: what moves in a scroller painted fixed to the window`, await moving(page), []);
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
