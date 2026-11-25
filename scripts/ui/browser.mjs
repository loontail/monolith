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
  // Words that are no address: nothing is sent before an engine is picked. Over a page the bar
  // keeps the page's own address (writes browser-search-1-page.png).
  'browser-search': mock('demo,open:m1,browser,browser-search', async (page, { shot }) => {
    await pause(page, 1600);
    await page.getByRole('tab', { name: 'Issue tracker' }).click();
    await pause(page, 500);
    await page.locator('[data-browser-address]').fill('accounts.example.com secure sign-in');
    await page.keyboard.press('Enter');
    await pause(page, 500);
    await shot('browser-search-1-page');
    await page.getByRole('tab', { name: 'New tab' }).click();
    await pause(page, 500);
  }),
  // What was typed stays while the Git profiles are read.
  'browser-pending': mock('demo,open:m1,browser-slow', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('localhost:3000/issues');
    await page.keyboard.press('Enter');
    await pause(page, 500);
  }),
  // A site that does not answer: the address stays, and can be copied.
  'browser-silent': mock('demo,open:m1,browser-silent', async (page) => {
    await pause(page, 600);
    await page.keyboard.press('Control+Shift+KeyB');
    await pause(page, 600);
    await page.locator('[data-browser-address]').fill('https://slow.example.org/report');
    await page.keyboard.press('Enter');
    await pause(page, 900);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
  }),
  // Find in page: the strip under the bar, the matches in the page, and the next one. `Next` from
  // the keyboard, then nothing found (writes browser-find-1-found.png).
  'browser-find': mock('demo,open:m1,browser', async (page, { shot }) => {
    await pause(page, 1600);
    await page.keyboard.press('Control+KeyF');
    await page.locator('[data-browser-find-text]').waitFor();
    await page.keyboard.type('is');
    await pause(page, 500);
    await page.keyboard.press('Enter');
    await pause(page, 400);
    await shot('browser-find-1-found');
    await page.keyboard.type(' not there');
    await pause(page, 500);
  }),
  // Larger by the keys; the page alone changes.
  'browser-zoom': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Equal');
    await pause(page, 500);
  }),
  'browser-ask': mock('demo,open:m1,browser-ask', (page) => pause(page, 1600)),
  'browser-dialog': mock('demo,open:m1,browser-dialog', (page) => pause(page, 1600)),
  'browser-download': mock('demo,open:m1,browser-download', (page) => pause(page, 1600)),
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
  // Without a Git profile there is nothing to choose.
  'browser-private': mock('demo,open:m1,browser,browser-none', (page) => pause(page, 1600)),
  'browser-link': mock('demo,open:m1,browser', async (page) => {
    await pause(page, 1600);
    await page.locator('[data-browser-menu]').click();
    await pause(page, 300);
    await page.getByRole('menuitem', { name: 'Open in system browser…' }).click();
    await pause(page, 600);
  }),
  'browser-settings': mock('demo,open:m1,browser-stale', async (page) => {
    await pause(page, 600);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-sites="git:g2"]').click();
    await pause(page, 400);
  }),
  // The question before a profile's data is cleared, and the row while it is
  // (writes browser-clear-1-question.png).
  'browser-clear': mock('demo,open:m1,browser-slow', async (page, { shot }) => {
    await pause(page, 5200);
    await openSettings(page, 'Browser');
    await pause(page, 600);
    await page.locator('[data-browser-clear="git:g2"]').click();
    await pause(page, 400);
    await shot('browser-clear-1-question');
    await page.locator('[data-browser-confirm]').click();
    await pause(page, 500);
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

  // 900 × 560: a web page has the whole content, whichever panel is open beside a chat.
  'browser-narrow': mock('demo,open:m1,browser,panel:changes', async (page, { resize }) => {
    await resize(900, 560);
    await pause(page, 1800);
  }),
};
