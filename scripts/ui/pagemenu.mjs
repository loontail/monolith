// Scenes of a right click (lib/pageMenu.ts): the webview's own menu (Back, Refresh, Save as, Print
// on Windows) never shows over the app's own things, and keeps showing where it edits or copies. A
// right click is dispatched as the engine sends it; whether the page let its menu show is whether
// nothing prevented the event's default.

import { checked, pause, same } from './lib.mjs';

/** For each selector: whether a right click on its first match leaves the engine's menu to show. */
const menus = (page, selectors) =>
  page.evaluate((selectors) => {
    const out = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const el = document.querySelector(selector);
      if (!el) {
        out[name] = 'missing';
        continue;
      }
      const box = el.getBoundingClientRect();
      const event = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      });
      el.dispatchEvent(event);
      out[name] = !event.defaultPrevented;
    }
    return out;
  }, selectors);

export const scenes = {
  'page-menu': checked('page-menu', 'ref', async (page) => {
    await page.locator('[data-side-pane] [data-chat-row]').nth(1).click();
    await page.locator('[data-answer] p').first().waitFor({ timeout: 20_000 });
    await pause(page, 400);
    same(
      'the frame, the side bar, the head, a control and an answer: no page menu',
      await menus(page, {
        titleBar: 'header[data-measure="title-bar"]',
        sideBand: '[data-measure="title-left"]',
        navRow: '[data-side-row="search"]',
        chatHead: '[data-chat-head]',
        panelButton: '[data-panel-button]',
        answer: '[data-answer] p',
      }),
      { titleBar: false, sideBand: false, navRow: false, chatHead: false, panelButton: false, answer: false },
    );
    same('the composer keeps its editing menu', await menus(page, { composer: '[data-dock] textarea' }), {
      composer: true,
    });
  }),
};
