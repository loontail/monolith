// Scenes of what chooses on the press and of what the pointer shows without moving anything
// (components/ui/press-pick.ts). With the mouse's button still down, a chat's tile, a tab, a commit of
// the graph and a ref are already chosen, and Git's Filters, its branch step and the tab strip's +
// have their lists open (`picks-press`), a page of Settings is chosen with the focus on it
// (`picks-press-settings`), and a file of the Files tree is selected, opened in its tab only once the
// button is up (`picks-press-files`); letting go changes nothing more, a second press closes a list,
// ArrowDown opens one, and Esc gives the focus back to what opened it. Under the pointer a chat's
// tile, a changed file of the Changes panel (`picks-hover-still`) and a row of the Inbox
// (`picks-hover-inbox`) show their account, ⋯ and Edit over what they hold, which keeps its place,
// its size and its cut: their words, their counts and the rows themselves stand as at rest; words
// that reach what stands there fade out before it, and words that end before it keep their sharpness.

import { checked, measureWords, pause, same } from './lib.mjs';

/** The state attribute `attr` of the `nth` element `selector` finds, read in the page. */
const state = (page, selector, attr, nth = 0) => page.locator(selector).nth(nth).getAttribute(attr);

/**
 * Presses the `nth` element `selector` finds in its middle and holds the button: `held` runs while it
 * is down, `after` once it is up again.
 */
async function hold(page, selector, nth, held, after) {
  const box = await page.locator(selector).nth(nth).boundingBox();
  if (!box) throw new Error(`${selector} is not on screen`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await pause(page, 120);
  await page.mouse.down();
  await pause(page, 80);
  try {
    await held();
  } finally {
    await page.mouse.up();
  }
  await pause(page, 200);
  await after?.();
}

/** The boxes of what `selectors` find in the `nth` element `row` finds, px to the quarter. */
const boxes = (page, row, selectors, nth = 0) =>
  page
    .locator(row)
    .nth(nth)
    .evaluate((el, inner) => {
      const box = (b) => [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 4) / 4);
      return [
        box(el.getBoundingClientRect()),
        ...inner.flatMap((s) => [...el.querySelectorAll(s)].map((e) => box(e.getBoundingClientRect()))),
      ];
    }, selectors);

/**
 * How what `selector` finds in the `nth` element `row` finds is drawn: 'seen'; 'clipped' (clipped away
 * whole, as what waits for the pointer is at rest: nothing of it drawn, no layer of its own); 'clear'
 * (drawn transparent, as what gives way under it is).
 */
const shows = (page, row, selector, nth = 0) =>
  page
    .locator(row)
    .nth(nth)
    .evaluate((el, s) => {
      const found = el.querySelector(s);
      if (!found) return null;
      const style = getComputedStyle(found);
      if (style.clipPath !== 'none') return 'clipped';
      return Number(style.opacity) === 0 ? 'clear' : 'seen';
    }, selector);

/** Hovers the `nth` element `selector` finds at its start, where its words are. */
async function hover(page, selector, nth = 0) {
  const box = await page.locator(selector).nth(nth).boundingBox();
  if (!box) throw new Error(`${selector} is not on screen`);
  await page.mouse.move(box.x + Math.min(40, box.width / 3), box.y + box.height / 2);
  await pause(page, 300);
}

export const scenes = {
  'picks-press': checked('picks-press', 'ref,open:done,tabs:git=atlas+chat', async (page) => {
    await pause(page, 900);
    // A chat's tile: open while the button is down.
    const tile = '[data-side-list] [data-chat-row]:not([aria-current])';
    const id = await page.locator(tile).first().getAttribute('data-chat-row');
    await hold(
      page,
      tile,
      0,
      async () =>
        same('the tile pressed', await state(page, `[data-chat-row="${id}"]`, 'aria-current'), 'page'),
      async () =>
        same('the tile let go', await state(page, `[data-chat-row="${id}"]`, 'aria-current'), 'page'),
    );
    // A tab: on screen while the button is down.
    const tab = '[data-tab-strip] [role="tab"]:not([data-on])';
    const tabId = await page.locator(tab).first().getAttribute('data-tab-id');
    await hold(
      page,
      tab,
      0,
      async () =>
        same('the tab pressed', await state(page, `[data-tab-id="${tabId}"]`, 'aria-selected'), 'true'),
      async () =>
        same('the tab let go', await state(page, `[data-tab-id="${tabId}"]`, 'aria-selected'), 'true'),
    );
    // In Git (that tab): a commit selected while the button is down.
    await page.locator('[data-git-rows] [data-git-row]').first().waitFor({ timeout: 10_000 });
    await pause(page, 300);
    const commit = '[data-git-rows] [data-git-row]:not([aria-selected="true"])';
    const sha = await page.locator(commit).nth(2).getAttribute('data-git-row');
    await hold(page, commit, 2, async () =>
      same('the commit pressed', await state(page, `[data-git-row="${sha}"]`, 'aria-selected'), 'true'),
    );
    // Git's Filters: its popover opens as the button goes down, and stays once it is up.
    const filters = '[data-git-tab] [data-git-tool="filters"]';
    const refsOpen = () => page.locator('[data-git-refs-pop]').count();
    await hold(
      page,
      filters,
      0,
      async () => same('Filters pressed', await refsOpen(), 1),
      async () => same('Filters let go', await refsOpen(), 1),
    );
    // A ref in Filters: selected while the button is down, its commit shown.
    const ref = '[data-git-refs] [data-ref-group="local"] [data-ref-row]:not([aria-selected="true"])';
    await page.locator(ref).first().waitFor();
    await pause(page, 250);
    const key = await page.locator(ref).first().getAttribute('data-ref-row');
    await hold(page, ref, 0, async () =>
      same('the ref pressed', await state(page, `[data-ref-row="${key}"]`, 'aria-selected'), 'true'),
    );
    // The next press on Filters closes it.
    await hold(
      page,
      filters,
      0,
      async () => same('Filters pressed again', await refsOpen(), 0),
      async () => same('Filters let go again', await refsOpen(), 0),
    );
    // From the keys: ArrowDown opens it, Esc gives the focus back to it.
    await page.locator(filters).focus();
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
    same('ArrowDown on Filters', await refsOpen(), 1);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same(
      'Filters closed, the focus back on it',
      [
        await refsOpen(),
        await page.evaluate(() => document.activeElement?.matches('[data-git-tool="filters"]') ?? false),
      ],
      [0, true],
    );
    // Git's branch step: its list opens as the button goes down, and stays once it is up.
    const step = '[data-git-tab] [data-git-toolbar] [data-git-branch]';
    await hold(
      page,
      step,
      0,
      async () => same('the branches pressed', await page.locator('[data-git-branches]').count(), 1),
      async () => same('the branches let go', await page.locator('[data-git-branches]').count(), 1),
    );
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same('the branches closed', await page.locator('[data-git-branches]').count(), 0);
    same(
      'the focus back on the step',
      await page.evaluate(() => document.activeElement?.hasAttribute('data-git-branch') ?? false),
      true,
    );
    // The tab strip's +: a popover, open as the button goes down; the next press closes it.
    const plus = '[data-measure="tab-plus"]';
    await hold(
      page,
      plus,
      0,
      async () => same('the + pressed', await page.locator('[data-measure="plus-menu"]').count(), 1),
      async () => same('the + let go', await page.locator('[data-measure="plus-menu"]').count(), 1),
    );
    await hold(
      page,
      plus,
      0,
      async () => {},
      async () => {
        same('the + pressed again', await page.locator('[data-measure="plus-menu"]').count(), 0);
      },
    );
    // From the keys: ArrowDown opens it, Esc gives the focus back to it.
    await page.locator(plus).focus();
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
    same('ArrowDown on the +', await page.locator('[data-measure="plus-menu"]').count(), 1);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same(
      'the focus back on the +',
      await page.evaluate(() => document.activeElement?.matches('[data-measure="tab-plus"]') ?? false),
      true,
    );
  }),

  'picks-press-settings': checked(
    'picks-press-settings',
    'ref,open:working,tabs:git=atlas+chat,settings:general',
    async (page) => {
      await pause(page, 900);
      const row = '[data-settings] [role="tab"][data-section="keyboard"]';
      await page.locator(row).waitFor();
      await hold(page, row, 0, async () => {
        same('the page pressed', await state(page, row, 'aria-selected'), 'true');
        same(
          'the focus on it',
          await page.evaluate(() => document.activeElement?.getAttribute('data-section') ?? null),
          'keyboard',
        );
      });
    },
  ),

  'picks-press-files': checked(
    'picks-press-files',
    'ref,open:working,tabs:git=atlas+chat,panel:files',
    async (page) => {
      await pause(page, 900);
      // A file of the Files tree: selected while the button is down, opened in its tab on the click.
      const row = '[data-file-tree] [data-file-row][data-kind="file"]:not([aria-selected="true"])';
      await page.locator(row).first().waitFor({ timeout: 10_000 });
      const path = await page.locator(row).first().getAttribute('data-file-row');
      const name = path?.split('/').at(-1) ?? '';
      const tabs = () =>
        page.locator('[data-tab-strip] [role="tab"]').evaluateAll((all) => all.map((t) => t.textContent));
      await hold(
        page,
        row,
        0,
        async () => {
          same('the file pressed', await state(page, `[data-file-row="${path}"]`, 'aria-selected'), 'true');
          same('no tab of it yet', (await tabs()).filter((t) => t?.includes(name)).length, 0);
        },
        async () => same('its tab once let go', (await tabs()).filter((t) => t?.includes(name)).length, 1),
      );
    },
  ),

  'picks-hover-still': checked(
    'picks-hover-still',
    'ref,open:done,tabs:git=atlas+chat,panel:changes',
    async (page, { shot }) => {
      await pause(page, 900);
      // A chat's tile with a status and one without: the title, the status and the tile stand as at rest;
      // the account and ⋯ show over the title's end.
      for (const tile of [
        '[data-side-list] [data-chat-row][data-chat-mark]',
        '[data-side-list] [data-chat-row]:not([data-chat-mark])',
      ]) {
        await page.mouse.move(2, 2);
        await pause(page, 300);
        const parts = ['[data-tile-title]', '[data-mark]'];
        const rest = await boxes(page, tile, parts);
        same(`the account at rest (${tile})`, await shows(page, tile, '[data-chat-account]'), 'clipped');
        await hover(page, tile);
        await shot(`picks-hover-still-tile-${tile.includes(':not') ? 'plain' : 'marked'}`);
        same(`the tile under the pointer (${tile})`, await boxes(page, tile, parts), rest);
        same(`the account under the pointer (${tile})`, await shows(page, tile, '[data-chat-account]'), 'seen');
        const menu = await page.locator('[data-side-list] [data-chat-actions] [data-chat-menu]').count();
        same(`⋯ under the pointer (${tile})`, menu, 1);
      }
      // Every tile's title fades under them where it reaches the fade, 20 px before ⋯; one that ends
      // before it keeps its sharpness (a mask takes it).
      await measureWords(page);
      const tiles = '[data-side-list] [data-chat-tile]';
      /** Whether the `nth` tile's title reaches the fade, and whether it fades. */
      const fading = (nth) =>
        page
          .locator(tiles)
          .nth(nth)
          .evaluate((row) => {
            const title = row.querySelector('[data-tile-title]');
            const menu = document.querySelector('[data-side-list] [data-chat-actions]');
            if (!title || !menu) return null;
            const image = getComputedStyle(title).maskImage || getComputedStyle(title).webkitMaskImage;
            return {
              reaches: window.__wordsEnd(title) > menu.getBoundingClientRect().left - 20,
              fades: image !== 'none',
            };
          });
      let whole = -1;
      for (let nth = 0; nth < (await page.locator(tiles).count()); nth++) {
        await page.mouse.move(2, 2);
        await pause(page, 150);
        await hover(page, tiles, nth);
        const fade = await fading(nth);
        if (!fade) throw new Error(`tile ${nth}: no title or no ⋯ under the pointer`);
        same(`tile ${nth}: the title fades under ⋯ where it reaches it`, fade.fades, fade.reaches);
        if (whole < 0 && !(await page.locator(tiles).nth(nth).locator('[data-tile-title][data-cut]').count()))
          whole = nth;
      }
      // A title that changes under the pointer is read again: short it keeps its sharpness, long it
      // fades (whatever the fonts make of the reference's titles).
      if (whole < 0) throw new Error('no tile’s title stands whole');
      await page.mouse.move(2, 2);
      await pause(page, 150);
      await hover(page, tiles, whole);
      const retitle = (to) =>
        page
          .locator(tiles)
          .nth(whole)
          .locator('[data-tile-title]')
          .evaluate((el, text) => {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let node = walker.nextNode();
            while (node && !node.data.trim()) node = walker.nextNode();
            const was = node.data;
            node.data = text;
            return was;
          }, to);
      const title = await retitle('Fix');
      await pause(page, 100);
      same('a short title under ⋯', await fading(whole), { reaches: false, fades: false });
      await retitle('Fix the flaky migration of the session runtime and its tests');
      await pause(page, 100);
      same('a long title under ⋯', await fading(whole), { reaches: true, fades: true });
      await retitle(title);
      await pause(page, 100);
      // A changed file of the Changes panel: its Edit over its end, where its counts give way to it
      // unseen and its words fade out before it; its name, its folder and its counts where they were.
      const file = '[data-panel] [data-file-row]:has([data-row-extra]):has([data-row-counts])';
      await page.locator(file).first().waitFor({ timeout: 10_000 });
      await page.mouse.move(2, 2);
      await pause(page, 300);
      const inFile = ['[data-cut-text]', '[data-row-counts]'];
      const rest = await boxes(page, file, inFile);
      same('Edit at rest', await shows(page, file, '[data-row-extras]'), 'clipped');
      await hover(page, file);
      await shot('picks-hover-still-file');
      same('the file under the pointer', await boxes(page, file, inFile), rest);
      same('Edit under the pointer', await shows(page, file, '[data-row-extras]'), 'seen');
      same('the counts under the pointer', await shows(page, file, '[data-row-counts]'), 'clear');
      // Its words fade out before Edit where they reach the fade; these end before it, so they keep
      // their sharpness (a mask takes it).
      same(
        'its words fade out before Edit only where they reach it',
        await page
          .locator(file)
          .first()
          .evaluate((row) => {
            const words = row.querySelector('[data-row-counts]').parentElement;
            const edit = row.querySelector('[data-row-extras]').getBoundingClientRect();
            return {
              reaches: window.__wordsEnd(row.querySelector('[data-row-words]')) > edit.left - 20,
              fades: getComputedStyle(words).maskImage !== 'none',
            };
          }),
        { reaches: false, fades: false },
      );
      await page.mouse.move(2, 2);
      await pause(page, 200);
    },
  ),

  'picks-hover-inbox': checked('picks-hover-inbox', 'ref,open:working,tabs:git=atlas+inbox', async (page) => {
    await pause(page, 900);
    // A working chat's row: the account over its tokens at its end, which go unseen; and a row whose
    // words run to its end: they would fade out before the account where they reached it.
    for (const [row, under] of [
      ['[data-inbox] [data-inbox-run]:has([data-value]:not(:empty))', 'value'],
      ['[data-inbox] [data-inbox-row]', 'words'],
    ]) {
      await page.locator(row).first().waitFor({ timeout: 10_000 });
      await page.mouse.move(2, 2);
      await pause(page, 300);
      const parts = ['[data-cut-text]', '[data-item-text]'];
      const rest = await boxes(page, row, parts);
      same(`the account at rest (${under})`, await shows(page, row, '[data-inbox-account]'), 'clipped');
      await hover(page, row);
      same(`the row under the pointer (${under})`, await boxes(page, row, parts), rest);
      same(`the account under the pointer (${under})`, await shows(page, row, '[data-inbox-account]'), 'seen');
      await measureWords(page);
      const end = await page
        .locator(row)
        .first()
        .evaluate((el) => {
          const account = el.querySelector('[data-inbox-account]').getBoundingClientRect();
          const value = el.querySelector('[data-value]');
          const words = el.querySelector('[data-item-text]');
          return {
            // It stands at the row's end, where the row's words or value end at rest.
            at: Math.round((value ?? words).getBoundingClientRect().right - account.right),
            value: value ? getComputedStyle(value).opacity : null,
            // The words fade out before it where they reach the fade, 20 px before it; these end
            // before it, so they keep their sharpness (a mask takes it).
            reaches: window.__wordsEnd(words) > account.left - 20,
            fades: getComputedStyle(words).maskImage !== 'none',
          };
        });
      same(
        `what gives way to it (${under})`,
        end,
        under === 'value'
          ? { at: 0, value: '0', reaches: false, fades: false }
          : { at: 0, value: null, reaches: false, fades: false },
      );
    }
  }),
};
