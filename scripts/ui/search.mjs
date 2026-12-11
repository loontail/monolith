// Scenes of Search, the notices, the problems of the app and the first steps.
// Each in Dusk and in Fog (`-light`); the checked ones fail the run when the window does not do
// what it must.

import { checked, mock, pause, press, same } from './lib.mjs';
import { activeTab, box, focus } from './shell.mjs';

/** A scene in both themes. */
const both = (name, flags, run) => ({
  [name]: mock(flags, run),
  [`${name}-light`]: mock(`${flags},theme:light`, run),
});
/** A checked scene in both themes; `run(page, light, tools)`. */
const bothChecked = (name, flags, run) => ({
  [name]: checked(name, flags, (page, tools) => run(page, false, tools)),
  [`${name}-light`]: checked(`${name}-light`, `${flags},theme:light`, (page, tools) =>
    run(page, true, tools),
  ),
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

/** All of `inner` shows in `outer`, which scrolls. */
async function within(page, inner, outer) {
  const [a, b] = [await box(page, inner), await box(page, outer)];
  if (a.y < b.y - 1 || a.y + a.height > b.y + b.height + 1) throw new Error(`${inner} is out of view`);
}

/** What has the keys: the composer of the tab on screen, its editor, or what else. */
const keysIn = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (el?.closest('[data-tab-view]:not([inert]) [data-composer]')) return 'composer';
    if (el?.closest('[data-tab-view]:not([inert]) [data-dock] [data-decision]')) return 'card';
    if (el?.closest('[data-tab-view]:not([inert]) .cm-content')) return 'editor';
    return el?.tagName ?? '';
  });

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
  // A found chat whose title is longer than its row: the title cut with its ellipsis against its last
  // word, the letters typed in bold before it; the line of what was said under it cut so too.
  ...bothChecked('search-cut', 'ref,open:done', async (page) => {
    await page.locator('[data-tab-id]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    // Renamed in its head tab: F2 on it.
    const title = page.locator('[data-header] [data-chat-title]').first();
    await page.locator('[data-tab-strip] [data-tab-head]').focus();
    await page.keyboard.press('F2');
    const field = title.locator('input');
    await field.waitFor();
    await field.fill(
      'Clamp terminal resize to the runtime limits, keep the last size for a replay after re-attach and cover the pseudo console with a test',
    );
    await field.press('Enter');
    await pause(page, 400);
    await press(page, 'Control+KeyK');
    await page.keyboard.type('resize');
    await pause(page, 700);
    const lines = await page.locator('[data-search] [data-value="chat:done"] [data-cut-text]').evaluateAll((all) =>
      all.map((el) => {
        const mark = el.querySelector('.mark');
        const shown = [...el.childNodes]
          .map((child) =>
            child === mark ? '…' : child.classList?.contains('hidden-part') ? '' : child.textContent,
          )
          .join('')
          .replace(/\s+/gu, ' ')
          .trim();
        const bold = el.querySelector('.font-semibold, .font-medium');
        const room = el.getBoundingClientRect();
        return {
          shown,
          flush: !/[\s\-–—_,;:·]…$/u.test(shown),
          inside: !mark || mark.getBoundingClientRect().right <= room.right + 0.5,
          bold: bold && !bold.closest('.hidden-part') ? bold.textContent.trim() : null,
        };
      }),
    );
    // Its name, the line under it, then its project's.
    const [name, said] = lines;
    same('the title', [name.shown.endsWith('…'), name.flush, name.inside, name.bold], [true, true, true, 'resize']);
    same('what was said', [said.shown.endsWith('…'), said.flush, said.inside, said.bold], [true, true, true, 'Resize']);
  }),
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
    near('a row of a message', (await box(page, '[data-search] [data-value="chat:done"]')).height, 48);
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
  // What a row opens has the keys: a chat's composer, or the card in its place; a file's editor.
  'search-focus': checked('search-focus', 'ref,open:done', async (page) => {
    await page.locator('[data-tab-id]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await page.locator('[data-tab-view]:not([inert]) [data-composer] textarea').click();
    await search(page, 'invoice');
    await press(page, 'Enter');
    await pause(page, 900);
    same('a chat that asks', await keysIn(page), 'card');
    await search(page, 'tray menu');
    await press(page, 'Enter');
    await pause(page, 900);
    same('a chat', await keysIn(page), 'composer');
    await page.keyboard.type('hello');
    same(
      'what is typed',
      await page.locator('[data-tab-view]:not([inert]) [data-composer] textarea').inputValue(),
      'hello',
    );
    // The message is in "Review hook responses", whose permission waits in the composer's place.
    await search(page, 'pseudo console');
    await press(page, 'ArrowDown', 'Enter');
    await pause(page, 900);
    same('a message', await keysIn(page), 'card');
    await search(page, 'resize.rs');
    await press(page, 'Enter');
    // The editor may still load.
    await page.locator('[data-tab-view]:not([inert]) .cm-content').waitFor({ timeout: 9_000 });
    await pause(page, 300);
    same('a file', await keysIn(page), 'editor');
  }),
  // Without a file that matches, Find in files stands in a Files group of its own, last.
  'search-find-row': checked('search-find-row', 'ref,open:done', async (page) => {
    await search(page, 'tray');
    const groups = await page
      .locator('[data-search] [role="group"]')
      .evaluateAll((all) =>
        all.map((g) => [
          g.firstElementChild?.textContent?.trim(),
          g.querySelector('[data-value="find"]') !== null,
        ]),
      );
    same('the last group', groups.at(-1), ['Files', true]);
    same('the row is last', (await rows(page)).at(-1), 'find');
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
  // "Archived …" on several lines in the side bar: its sign stands in the middle of the first.
  ...both('notices', 'ref,open:done', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
    const sign = await page.locator('[data-notices="side"] [data-notice]').first().evaluate((card) => {
      const words = card.querySelector('[data-notice-text]');
      const svg = card.querySelector('[data-notice-sign] svg');
      if (!words || !svg) return null;
      const line = parseFloat(getComputedStyle(words).lineHeight);
      const [w, s] = [words.getBoundingClientRect(), svg.getBoundingClientRect()];
      return {
        lines: Math.round(w.height / line) > 1,
        first: Math.abs(s.top + s.height / 2 - (w.top + line / 2)) <= 1.5,
      };
    });
    same('the sign on the first of its lines', sign, { lines: true, first: true });
  }),
  ...both('notices-bare', 'ref,open:done,bare', async (page) => {
    await pause(page, 900);
    await fromMenu(page, 'Archive');
  }),
  'notices-apart': checked('notices-apart', 'ref,open:done,bare,narrow,errors:1', async (page) => {
    await pause(page, 900);
    await page.locator('[data-notice]').first().waitFor();
    await apart(page, '[data-notice]', '[data-composer]');
    // Over the terminal, and still clear of the composer.
    await press(page, 'Control+Backquote');
    await pause(page, 600);
    await apart(page, '[data-notice]', '[data-terminal-place]');
    await apart(page, '[data-notice]', '[data-composer]');
  }),
  // Errors stay until they are closed: many of them scroll in their place, the newest in view.
  'notices-many': checked('notices-many', 'ref,open:done,narrow,errors:8', async (page) => {
    await pause(page, 1200);
    for (const row of ['new', 'search', 'inbox'])
      near(`the row ${row}`, (await box(page, `[data-side-row="${row}"]`)).height, 30);
    const middle = await box(page, '[data-measure="side-middle"]');
    const stack = await box(page, '[data-notices="side"]');
    if (stack.height > middle.height * 0.6 + 1)
      throw new Error(`the notices take ${stack.height} of ${middle.height}`);
    const list = await box(page, '[data-side-bar] [data-side-row="new"]');
    if (list.y + list.height > stack.y) throw new Error('the notices cover the list');
    await within(page, '[data-notices="side"] > :last-child', '[data-notices="side"]');
    // The card its box cuts at the top fades out there, as in any scroller with more past an end.
    same(
      'the cut card fades',
      await page
        .locator('[data-notices="side"]')
        .evaluate((el) => [el.hasAttribute('data-more-above'), getComputedStyle(el).maskImage !== 'none']),
      [true, true],
    );
  }),
  'notices-many-bare': checked('notices-many-bare', 'ref,open:done,bare,narrow,errors:10', async (page) => {
    await pause(page, 1200);
    const stack = await box(page, '[data-notices="floating"]');
    const bar = await box(page, '[data-measure="title-bar"]');
    if (stack.y < bar.y + bar.height) throw new Error(`the notices reach ${stack.y}, over the title bar`);
    await apart(page, '[data-notices="floating"]', '[data-composer]');
    await within(page, '[data-notices="floating"] > :last-child', '[data-notices="floating"]');
  }),
  // In the Settings window at the foot of its page; over a dialog clear of it, or not yet.
  'notices-settings': checked('notices-settings', 'ref,open:done,narrow,errors:2', async (page) => {
    await pause(page, 900);
    await press(page, 'Control+Comma');
    await pause(page, 700);
    same('in the window', await page.locator('[data-notices="window"] [data-notice]').count(), 2);
    same('nowhere else', await page.locator('[data-notices="side"] [data-notice]').count(), 0);
    await apart(page, '[data-notices="window"]', '#settings-page');
    for (const row of await page.locator('[data-measure="settings-nav-row"]').all()) {
      const [a, b] = [await row.boundingBox(), await box(page, '[data-notices="window"]')];
      if (a && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
        throw new Error('the notices cover the menu of Settings');
    }
  }),
  // Under the command bar they stay in the side bar, where they were: its light scrim keeps the window
  // in sight. (Over another dialog they are lifted out of it as wide and as far in, notices.dom.test.)
  ...bothChecked('notices-dialog', 'ref,open:done,errors:2', async (page) => {
    await page.locator('[data-notices="side"] [data-notice]').first().waitFor({ timeout: 20_000 });
    await pause(page, 600);
    const at = async () => Object.values(await box(page, '[data-notices="side"] [data-notice]')).map(Math.round);
    const before = await at();
    await search(page, 'resize');
    same('they stay', await page.locator('[data-notices="side"] [data-notice]').count(), 2);
    same('nowhere else', await page.locator('[data-notices="floating"] [data-notice]').count(), 0);
    same('where they were', await at(), before);
  }),
  'notices-dialog-narrow': checked('notices-dialog-narrow', 'ref,open:done,narrow,errors:2', async (page) => {
    await search(page, 'resize');
    same('they stay', await page.locator('[data-notices="side"] [data-notice]').count(), 2);
    await press(page, 'Escape');
    await pause(page, 500);
    same('still in the side bar', await page.locator('[data-notices="side"] [data-notice]').count(), 2);
  }),

  // ---- Problems ----
  ...both('problem-storage', 'ref,open:done,storage-failed', (page) => pause(page, 900)),
  // A theme that is not the one shown, so that something is saved, and refused.
  ...bothChecked('problem-setting', 'ref,open:done,settings-refused', async (page, light) => {
    await search(page, light ? 'theme dusk' : 'theme fog');
    await press(page, 'Enter');
    await pause(page, 700);
    same('the strip', await page.locator('[data-problem]').count(), 1);
  }),
  ...both('problem-core', 'ref,core-down', (page) => pause(page, 1200)),
  'problem-core-again': checked('problem-core-again', 'ref,open:done,core-down', async (page) => {
    await pause(page, 1200);
    same('the centre says so', await page.locator('[data-no-core]').count(), 1);
    same('and the side bar does not', await page.locator('[data-side-failed]').count(), 0);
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
    near('a row', (await box(page, '[data-measure="first-step"]')).height, 48);
  }),
};
