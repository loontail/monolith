// Scenes of the system's reduced transparency (tokens.css): asked for (Windows' Transparency effects
// off; the engine's media feature, emulated here through the DevTools protocol), the glass stands
// opaque: a menu is the card's tone and blurs nothing, the side bar's pane is the sheet's own
// ground. Without it the same menu is frost.

import { checked, pause, same } from './lib.mjs';

/** Asks the page for `value` of `prefers-reduced-transparency` ('' for the system's own). */
async function transparency(page, value) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value }],
  });
  return cdp;
}

/** The open menu's blur and the alpha of its ground; the side bar pane's ground alpha. */
const looks = (page) =>
  page.evaluate(() => {
    const alpha = (color) => {
      const m = /rgba?\(([^)]+)\)/.exec(color);
      if (!m) return color;
      const parts = m[1].split(/[ ,/]+/).filter(Boolean);
      return parts.length > 3 ? Number(parts[3]) : 1;
    };
    const menu = document.querySelector('[role="menu"]');
    const pane = document.querySelector('[data-side-pane]');
    return {
      menuBlur: menu ? getComputedStyle(menu).backdropFilter : 'no menu',
      menuGround: menu ? alpha(getComputedStyle(menu).backgroundColor) : 'no menu',
      paneGround: pane ? alpha(getComputedStyle(pane).backgroundColor) : 'no pane',
    };
  });

/** Opens the chat's menu in its head. */
async function openMenu(page) {
  await page.locator('[data-chat-head] button[aria-haspopup="menu"]').last().click();
  await page.locator('[role="menu"]').waitFor({ timeout: 5000 });
  await pause(page, 400);
}

export const scenes = {
  'reduced-transparency': checked('reduced-transparency', 'ref,open:done', async (page) => {
    await page.locator('[data-chat-head]').waitFor({ timeout: 20_000 });
    await openMenu(page);
    const glass = await looks(page);
    if (glass.menuBlur === 'none' || glass.menuGround === 1)
      throw new Error(`without the system asking, a menu is frost: ${JSON.stringify(glass)}`);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    const cdp = await transparency(page, 'reduce');
    try {
      await pause(page, 300);
      await openMenu(page);
      same('reduced: a menu and the side bar opaque, nothing blurred', await looks(page), {
        menuBlur: 'none',
        menuGround: 1,
        paneGround: 1,
      });
      await page.keyboard.press('Escape');
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
      await cdp.detach();
    }
  }),
};
