// Scenes of Search, the notices, the problems of the app and the first steps
// (docs/design/redesign/shell.md 2.9, 2.11, 2.15, 2.16). Each in Black and in Fog (`-light`); the
// checked ones fail the run when the window does not do what it must.

import { mock, pause } from './lib.mjs';
import { activeTab, box, checked, focus, press, same } from './shell.mjs';

/** A scene in both themes. */
const both = (name, flags, run) => ({
  [name]: mock(flags, run),
  [`${name}-light`]: mock(`${flags},theme:light`, run),
});

/** Search as the user opens it, with what is typed. */
const search = async (page, text = '') => {
  await page.locator('[data-tab-id]').first().waitFor({ timeout: 20_000 });
  await pause(page, 600);
  await press(page, 'Control+KeyK');
  if (text) await page.keyboard.type(text);
  await pause(page, 700);
};
const rows = (page) =>
  page.locator('[data-search] [data-pick-row]').evaluateAll((all) => all.map((el) => el.dataset.value));
const highlighted = (page) =>
  page.locator('[data-search] [data-pick-row][aria-selected="true"]').getAttribute('data-value');

/** A size of the spec, within a pixel. */
function near(what, is, should) {
  if (Math.abs(is - should) > 1) throw new Error(`${what} is ${is}, not ${should}`);
}

/** What the chat menu does with the chat on screen. */
const fromMenu = async (page, item) => {
  await page.getByRole('button', { name: 'Chat menu' }).click();
  await pause(page, 300);
  await page.getByRole('menuitem', { name: item }).click();
  await pause(page, 600);
};

/** No two boxes overlap. */
async function apart(page, a, b) {
  const [x, y] = [await box(page, a), await box(page, b)];
  const overlap = x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
  if (overlap) throw new Error(`${a} covers ${b}`);
}

export const scenes = {
  // ---- Search ----
  ...both('search', 'ref,open:done', (page) => search(page)),
  ...both('search-text', 'ref,open:done', (page) => search(page, 'resize')),
  ...both('search-commands', 'ref,open:done', (page) => search(page, '>')),
  ...both('search-files', 'ref,open:done', async (page) => {
    await search(page, 'res');
    await press(page, 'Tab', 'Tab');
  }),
  ...both('search-none', 'ref,open:done', (page) => search(page, 'nothing of this kind')),
  ...both('search-failed', 'ref,open:done,search-fails', (page) => search(page, 'tray')),
  'search-slow': mock('ref,open:done,search-slow', (page) => search(page, 'tray')),
  'search-narrow': mock('ref,open:done,narrow', (page) => search(page, 'resize')),
  'search-sizes': checked('search-sizes', 'ref,open:done', async (page) => {
    await search(page, 'resize');
    const dialog = await box(page, '[data-measure="search"]');
    near('the width of Search', dialog.width, 640);
    near('its top', dialog.y, 96);
    near('its field', (await box(page, '[data-measure="search-field"]')).height, 48);
    near('its scopes', (await box(page, '[data-measure="search-scopes"]')).height, 40);
    near('a row', (await box(page, '[data-search] [data-value^="file:"]')).height, 36);
    near('a row of a message', (await box(page, '[data-search] [data-value="chat:done"]')).height, 54);
    near('a group label', (await box(page, '[data-search] [role="group"] > div')).height, 28);
  }),
  'search-keys': checked('search-keys', 'ref,open:done', async (page) => {
    await search(page);
    same('the first row', await highlighted(page), 'chat:working');
    same('the focus', await focus(page), 'Search');
    await press(page, 'End');
    same('End', await highlighted(page), 'command:terminal');
    await press(page, 'Home', 'ArrowUp');
    same('around the start', await highlighted(page), 'command:terminal');
    await page.keyboard.type('clamp');
    await pause(page, 500);
    same('a title', await highlighted(page), 'chat:done');
    await press(page, 'Tab');
    same('Tab: Chats', await page.locator('[data-search-scope]').getAttribute('data-search-scope'), 'chats');
    await press(page, 'Shift+Tab', 'Shift+Tab');
    same(
      'Shift+Tab',
      await page.locator('[data-search-scope]').getAttribute('data-search-scope'),
      'settings',
    );
    await press(page, 'Escape');
    same('Esc gives the focus back', await page.locator('[data-search]').count(), 0);
    // Ctrl+Shift+P: the commands; Ctrl+K and Ctrl+Shift+P close it.
    await press(page, 'Control+Shift+KeyP');
    same(
      'the commands',
      await page.locator('[data-search-scope]').getAttribute('data-search-scope'),
      'commands',
    );
    await press(page, 'Control+KeyK');
    same('Ctrl+K closes it', await page.locator('[data-search]').count(), 0);
    // A command runs.
    await search(page, 'inbox');
    await press(page, 'Enter');
    same('the Inbox', await activeTab(page), 'inbox');
  }),
  // Acceptance: an archived chat, and a sentence of an old answer, scrolled to.
  'search-archived': checked('search-archived', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
    same(
      'the notice',
      await page.locator('[data-notice]').innerText(),
      'Archived “Clamp terminal resize”\nUndo',
    );
    await search(page, 'host refuses frame');
    if (!(await rows(page)).includes('message:done')) throw new Error('the archived chat is not found');
    const row = await page.locator('[data-search] [data-value="message:done"]').innerText();
    if (!row.includes('Archived')) throw new Error(`the archived chat does not say so: ${row}`);
    await page.locator('[data-search] [data-value="message:done"]').click();
    await pause(page, 900);
    same('open', await activeTab(page), 'chat');
    const lit = await page.evaluate(() => {
      const hit = CSS.highlights.get('search-hit');
      const range = hit && [...hit][0];
      if (!range) return null;
      const at = range.getBoundingClientRect();
      return {
        text: [...hit].map((r) => r.toString()),
        top: at.top,
        bottom: at.bottom,
        height: innerHeight,
      };
    });
    if (!lit) throw new Error('nothing is lit');
    same('the words', lit.text, ['host', 'refuses', 'frame']);
    if (lit.top < 90 || lit.bottom > lit.height) throw new Error(`the words are at ${lit.top}, out of view`);
  }),
  'search-archived-undo': checked('search-archived-undo', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
    same('New chat in its place', await activeTab(page), 'new');
    await page.locator('[data-notice] button', { hasText: 'Undo' }).click();
    await pause(page, 700);
    same('back', await activeTab(page), 'chat');
    same('the notice went', await page.locator('[data-notice]').count(), 0);
  }),

  // ---- Notices ----
  ...both('notices', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
  }),
  ...both('notices-bare', 'ref,open:done,bare', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
  }),
  'notices-apart': checked('notices-apart', 'ref,open:done,bare,narrow', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Copy session id');
    await page.locator('[data-notice]').first().waitFor();
    await apart(page, '[data-notice]', '[data-composer]');
    // Over the terminal, and still clear of the composer.
    await press(page, 'Control+Backquote');
    await pause(page, 600);
    await apart(page, '[data-notice]', '[data-terminal-place]');
    await apart(page, '[data-notice]', '[data-composer]');
  }),

  // ---- Problems ----
  ...both('problem-storage', 'ref,open:done,storage-failed', (page) => pause(page, 900)),
  ...both('problem-setting', 'ref,open:done,settings-refused', async (page) => {
    await search(page, 'theme fog');
    await press(page, 'Enter');
    await pause(page, 700);
  }),
  ...both('problem-core', 'ref,core-down', (page) => pause(page, 1200)),
  'problem-core-again': checked('problem-core-again', 'ref,open:done,core-down', async (page) => {
    await pause(page, 1200);
    same('the centre says so', await page.locator('[data-no-core]').count(), 1);
    await page.locator('[data-no-core]').getByRole('button', { name: 'Try again' }).click();
    await pause(page, 900);
    same('and goes', await page.locator('[data-no-core]').count(), 0);
    same('nothing else is wrong', await page.locator('[data-problem]').count(), 0);
  }),

  // ---- First steps ----
  ...both('first-steps', 'empty,cli-missing', (page) => pause(page, 900)),
  ...both('first-steps-old', 'empty,cli-old', (page) => pause(page, 900)),
  // New enough, but the launches cannot start it: it says why, not "old".
  ...both('first-steps-unusable', 'empty,about-unusable', (page) => pause(page, 900)),
  'first-steps-row': checked('first-steps-row', 'empty,cli-missing', async (page) => {
    await pause(page, 900);
    const steps = await page.locator('[data-step]').evaluateAll((all) => all.map((el) => el.dataset.step));
    same('one row for each', steps, ['program', 'account', 'project']);
    near('a row', (await box(page, '[data-measure="first-step"]')).height, 46);
  }),
};
