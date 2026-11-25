// Scenes of the browser pane on the dev mocks (docs/design/browser.md). The real engine needs a
// desktop.

import { mock, openFiles, openSettings, pause } from './lib.mjs';

export const scenes = {
  // W4-08b: the browser pane on the dev mocks (the mock page is a box over the app, as the
  // engine's window is). The real engine needs a desktop: docs/reports/w4-08b.md.
  'browser-page': mock('demo,open:m1,browser,browser-two', (page) => pause(page, 1600)),
  'browser-start': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 900);
  }),
  'browser-first-use': mock('demo,open:m1,browser-first', (page) => pause(page, 1600)),
  'browser-ask': mock('demo,open:m1,browser-ask', (page) => pause(page, 1600)),
  'browser-dialog': mock('demo,open:m1,browser-dialog', (page) => pause(page, 1600)),
  'browser-download': mock('demo,open:m1,browser-download', (page) => pause(page, 1600)),
  'browser-keep': mock('demo,open:m1,browser-keep', (page) => pause(page, 1600)),
  'browser-error': mock('demo,open:m1,browser-error', (page) => pause(page, 1600)),
  'browser-guard': mock('demo,open:m1,browser-guard', (page) => pause(page, 1600)),

  // An HTML file: offline with the popover open (the page is frozen under it).
  'browser-file': mock('demo,open:m1,browser-file', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-web]').click();
    await pause(page, 500);
  }),
  'browser-web': mock('demo,open:m1,browser-web', async (page) => {
    await pause(page, 2200);
    await page.locator('[data-browser-web]').click();
    await pause(page, 500);
  }),
  'browser-identity': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-identity]').first().click();
    await pause(page, 500);
  }),
  'browser-link': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Open in system browser…' }).click();
    await pause(page, 600);
  }),
  'browser-settings': mock('demo,open:m1', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-sites="account:mockwork"]').click();
    await pause(page, 400);
  }),

  // Writes browser-file-entry-1-tree.png; the screenshot is the preview tab's own button.
  'browser-file-entry': mock('demo,open:m1', async (page, { shot }) => {
    await pause(page, 600);
    await openFiles(page);
    for (const dir of ['docs', 'docs/previews']) {
      await page.locator(`[data-file-row="${dir}"]`).click();
      await pause(page, 300);
    }
    await page.locator('[data-file-row="docs/previews/page.html"]').click({ button: 'right' });
    await pause(page, 500);
    await shot('browser-file-entry-1-tree');
    await page.keyboard.press('Escape');
    await page.locator('[data-file-row="docs/previews/page.html"]').click();
    await pause(page, 900);
  }),

  // 900 × 560: the context panel floats and the pane makes room for it.
  'browser-narrow': mock('demo,open:m1,browser,panel:changes', async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 1800);
  }),
};
