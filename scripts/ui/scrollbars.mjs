// The scroll bars over the content (apps/desktop/src/lib/scrollbars.ts). No box keeps room for one,
// whether its content overflows or not. A bar is not there at rest; it comes, wide, while the pointer
// is in the strip along a box's edge, and thin while the wheel scrolls the box, and goes about a
// second after; dragging its thumb scrolls the box, and a press beside the thumb pages it. In the
// boxes that matter: a long chat, the side bar's chats, the Files tree, the editor, Settings, a menu,
// Git's graph.
//
//   node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:<vite>/ --scenario=scroll-bars:*

import { checked, openBranches, openPanel, openSettings, pause, same } from './lib.mjs';

const SHOWN = '.scroll-layer > .scroll-bar[data-shown]';
/** The band along the edge (BAND_PX), and how long a bar stays (QUIET_MS, LEAVE_MS, FADE_MS). */
const BAND = 10;
const GONE_MS = 1000 + 300 + 400;

/** What a box is, for a message: its tag and its first data attribute or class. */
const DESCRIBE = `(el) => {
  const data = [...el.attributes].find((a) => a.name.startsWith('data-') || a.name === 'role');
  return el.tagName.toLowerCase() + (data ? '[' + data.name + (data.value ? '=' + data.value : '') + ']' : '.' + el.className);
}`;

/** No box on the page keeps room for a bar: what it shows is as wide and as high as its padding box. */
async function noRoom(page, where) {
  const kept = await page.evaluate((describe) => {
    const name = eval(describe);
    return [...document.querySelectorAll('*')]
      .filter((el) => {
        const s = getComputedStyle(el);
        if (!/auto|scroll/.test(`${s.overflowX} ${s.overflowY}`) || el.offsetWidth === 0) return false;
        const across =
          el.offsetWidth - el.clientLeft - (parseFloat(s.borderRightWidth) || 0) - el.clientWidth;
        const down =
          el.offsetHeight - el.clientTop - (parseFloat(s.borderBottomWidth) || 0) - el.clientHeight;
        return across > 0.5 || down > 0.5 || s.scrollbarWidth !== 'none';
      })
      .map(name);
  }, DESCRIBE);
  same(`${where}: boxes that keep room for a scroll bar`, kept, []);
}

/** The box that scrolls at `selector`: itself, or the first one inside it whose content is higher. */
async function scroller(page, selector) {
  const handle = await page.evaluateHandle((selector) => {
    const at = document.querySelector(selector);
    if (!at) return null;
    const scrolls = (el) =>
      /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight - el.clientHeight > 1;
    return scrolls(at) ? at : ([...at.querySelectorAll('*')].find(scrolls) ?? null);
  }, selector);
  const box = handle.asElement();
  if (!box) throw new Error(`nothing scrolls at ${selector}`);
  return box;
}

/** The shown bars: their axis, where they are, whether wide, held; their thumb's place. */
const bars = (page) =>
  page.evaluate(
    (shown) =>
      [...document.querySelectorAll(shown)].map((bar) => {
        const r = bar.getBoundingClientRect();
        const t = bar.querySelector('.scroll-thumb').getBoundingClientRect();
        return {
          axis: bar.dataset.axis,
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          wide: bar.hasAttribute('data-wide'),
          thumb: {
            x: t.x + t.width / 2,
            y: t.y + t.height / 2,
            w: Math.round(t.width),
            h: Math.round(t.height),
          },
          opacity: getComputedStyle(bar).opacity,
        };
      }),
    SHOWN,
  );

/**
 * The bar of the box at `selector` (`what`, in messages) behaves: none at rest, wide in the strip,
 * thin while the wheel scrolls, gone after; its thumb dragged and a press beside it scroll the box.
 */
async function behaves(page, what, selector) {
  const box = await scroller(page, selector);
  const r = await box.boundingBox();
  const top = () => box.evaluate((el) => el.scrollTop);
  const right = Math.round(r.x + r.width);
  const own = async () => (await bars(page)).filter((b) => b.axis === 'y' && Math.abs(b.right - right) <= 1);

  // At rest, with the pointer over the box: nothing.
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await pause(page, GONE_MS);
  same(`${what}: bars at rest`, (await bars(page)).length, 0);

  // The wheel, toward the end it is not at: its bar, thin, along its right edge; gone a second after.
  const down = (await box.evaluate((el) => el.scrollTop)) < 20;
  await page.mouse.wheel(0, down ? 240 : -240);
  await pause(page, 200);
  const [rolled] = await own();
  if (!rolled) throw new Error(`${what}: no bar while the wheel scrolls it`);
  same(
    `${what}: the bar while the wheel scrolls`,
    { wide: rolled.wide, thumb: rolled.thumb.w },
    { wide: false, thumb: 4 },
  );
  if (rolled.thumb.x < right - 8 || rolled.thumb.x > right - 2)
    throw new Error(`${what}: the thumb is not at the edge`);
  await pause(page, GONE_MS);
  same(`${what}: bars after the wheel`, (await bars(page)).length, 0);

  // The pointer in the strip: its bar, wide.
  await page.mouse.move(r.x + r.width - BAND / 2, r.y + r.height / 2);
  await pause(page, 200);
  const [hot] = await own();
  if (!hot) throw new Error(`${what}: no bar with the pointer in its strip`);
  same(
    `${what}: the bar under the pointer`,
    { wide: hot.wide, thumb: hot.thumb.w },
    { wide: true, thumb: 6 },
  );

  // Its thumb dragged toward the middle scrolls the box that way, and the box only.
  const before = await top();
  const way = hot.thumb.y < r.y + r.height / 2 ? 1 : -1;
  await page.mouse.move(hot.thumb.x, hot.thumb.y);
  await pause(page, 100);
  await page.mouse.down();
  await page.mouse.move(hot.thumb.x, hot.thumb.y + way * 40, { steps: 4 });
  await pause(page, 100);
  const dragged = await top();
  await page.mouse.up();
  if ((dragged - before) * way <= 20)
    throw new Error(`${what}: dragging the thumb did not scroll it (${before} to ${dragged})`);

  // A press beside the thumb, where there is room, pages that way.
  await pause(page, 200);
  const [after] = await own();
  const at = await top();
  if (!after) throw new Error(`${what}: the bar went while the pointer was in its strip`);
  // The track keeps out of what floats over the box (a glass head, a find field, the dock): it runs
  // between its scroll paddings.
  const pads = await box.evaluate((el) => {
    const style = getComputedStyle(el);
    return { top: parseFloat(style.scrollPaddingTop) || 0, bottom: parseFloat(style.scrollPaddingBottom) || 0 };
  });
  const track = { top: r.y + pads.top, bottom: r.y + r.height - pads.bottom };
  const room = {
    up: after.thumb.y - after.thumb.h / 2 - track.top,
    down: track.bottom - (after.thumb.y + after.thumb.h / 2),
  };
  const up = room.up > room.down;
  await page.mouse.move(after.thumb.x, up ? track.top + 6 : track.bottom - 6);
  await pause(page, 100);
  await page.mouse.down();
  await page.mouse.up();
  await pause(page, 100);
  const paged = await top();
  if (up ? paged >= at : paged <= at)
    throw new Error(`${what}: a press ${up ? 'above' : 'below'} the thumb did not page (${at} to ${paged})`);

  // The pointer leaves: the bar goes.
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await pause(page, GONE_MS);
  same(`${what}: bars once the pointer left`, (await bars(page)).length, 0);
}

/**
 * The boxes in the right column (`aside[data-panel]`) that scroll, or could, and stand in from its
 * right edge: their bar would stand in from it too.
 */
async function insetScrollers(page) {
  return page.evaluate((describe) => {
    const name = eval(describe);
    const aside = document.querySelector('aside[data-panel]');
    if (!aside) return ['no right column'];
    const a = aside.getBoundingClientRect();
    const edge = a.right - (parseFloat(getComputedStyle(aside).borderRightWidth) || 0);
    return [...aside.querySelectorAll('*')]
      .filter((el) => {
        const s = getComputedStyle(el);
        // A field's own text scrolls in the field, its bar at the field's edge.
        if (!/auto|scroll/.test(s.overflowY) || el.offsetWidth === 0 || el.matches('textarea')) return false;
        const r = el.getBoundingClientRect();
        return Math.abs(r.right - (parseFloat(s.borderRightWidth) || 0) - edge) > 0.5;
      })
      .map((el) => `${name(el)} ${Math.round(edge - el.getBoundingClientRect().right)}px in`);
  }, DESCRIBE);
}

const LONG_CHAT = 'ref,chat-long,open:done';
const FILES = 'ref,open:done,tabs:git=atlas+chat,panel:files';
const FILE = 'ref,open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs';
const GIT = 'ref,open:working,tabs:git=atlas,git-refs-many,column:changes';
const GIT_LONG = 'ref,open:working,tabs:git=atlas,git-history,column:changes';

export const scenes = {
  'scroll-bars:chat': checked('scroll-bars:chat', LONG_CHAT, async (page, { resize }) => {
    await resize(1440, 700);
    await pause(page, 900);
    await noRoom(page, 'a long chat');
    await behaves(page, 'the chat', '[role="log"]');
  }),
  'scroll-bars:chat-light': checked(
    'scroll-bars:chat-light',
    `${LONG_CHAT},theme:light`,
    async (page, { resize }) => {
      await resize(1440, 700);
      await pause(page, 900);
      await behaves(page, 'the chat in Fog', '[role="log"]');
    },
  ),
  // Its rows are one line each: a window this low leaves the list room to scroll.
  'scroll-bars:side': checked('scroll-bars:side', LONG_CHAT, async (page, { resize }) => {
    await resize(1100, 340);
    await pause(page, 900);
    await behaves(page, 'the side bar', '[data-side-list]');
  }),
  'scroll-bars:files': checked('scroll-bars:files', FILES, async (page, { resize }) => {
    await resize(1440, 420);
    await openPanel(page, 'files');
    // Folders open until the tree is higher than the panel.
    for (let i = 0; i < 4; i++) {
      const shut = page.locator('[data-files-panel] [data-file-row][aria-expanded="false"]');
      if ((await shut.count()) === 0) break;
      await shut.first().click();
      await pause(page, 250);
    }
    await pause(page, 400);
    await noRoom(page, 'the Files panel');
    await behaves(page, 'the Files tree', '[data-files-panel] [role="tree"]');
  }),
  // Every pane of the right column scrolls from edge to edge: its bar stands at the column's edge, as
  // every other bar stands at its island's, and the rows keep their inset inside the scroller.
  'scroll-bars:column-edge': checked('scroll-bars:column-edge', FILES, async (page, { resize, shot }) => {
    await resize(1440, 560);
    const found = {};
    for (const [id, inner] of [
      ['agents'],
      ['changes'],
      ['files'],
      ['context'],
      ['context', 'Log'],
      ['context', 'Session'],
    ]) {
      await openPanel(page, id, inner);
      await pause(page, 400);
      const inset = await insetScrollers(page);
      if (inset.length > 0) found[inner ?? id] = inset;
    }
    same('the right column: scrollers in from its edge', found, {});
    // The tree's bar under the pointer, at the column's edge.
    await resize(1440, 420);
    await openPanel(page, 'files');
    for (let i = 0; i < 4; i++) {
      const shut = page.locator('[data-files-panel] [data-file-row][aria-expanded="false"]');
      if ((await shut.count()) === 0) break;
      await shut.first().click();
      await pause(page, 250);
    }
    const tree = await scroller(page, '[data-files-panel] [role="tree"]');
    const r = await tree.boundingBox();
    await page.mouse.move(r.x + r.width - BAND / 2, r.y + r.height / 2);
    await pause(page, 400);
    const [bar] = await bars(page);
    if (!bar) throw new Error('the Files tree: no bar in its strip');
    const aside = await page.locator('aside[data-panel]').boundingBox();
    same('the Files tree: its thumb 2 px from the column’s edge', Math.round(aside.x + aside.width - (bar.thumb.x + bar.thumb.w / 2)), 2);
    await shot('scroll-bars-column-edge');
  }),
  // Beside Git: Changes, and a commit's details with its list of files.
  'scroll-bars:column-edge-git': checked('scroll-bars:column-edge-git', GIT, async (page, { resize, shot }) => {
    await resize(1440, 560);
    const rows = page.locator('[data-git-rows] [data-git-row]:not([data-git-row="work"]):not([data-git-stash-row])');
    await rows.nth(2).waitFor({ timeout: 20_000 });
    await pause(page, 400);
    const found = {};
    const changes = await insetScrollers(page);
    if (changes.length > 0) found.changes = changes;
    await rows.nth(1).click();
    await page.locator('aside[data-panel] [data-git-details]').waitFor();
    await pause(page, 500);
    const commit = await insetScrollers(page);
    if (commit.length > 0) found.commit = commit;
    await shot('scroll-bars-column-edge-git');
    same('the right column beside Git: scrollers in from its edge', found, {});
  }),
  'scroll-bars:editor': checked('scroll-bars:editor', FILE, async (page, { resize }) => {
    await resize(1440, 700);
    await page.locator('[data-file-tab] .cm-scroller').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await noRoom(page, 'the editor');
    await behaves(page, 'the editor', '[data-file-tab] .cm-scroller');
  }),
  'scroll-bars:settings': checked('scroll-bars:settings', 'ref,open:done', async (page, { resize }) => {
    await resize(1100, 560);
    await openSettings(page);
    await pause(page, 400);
    await noRoom(page, 'Settings');
    await behaves(page, 'Settings', '[data-settings-page]');
  }),
  // Over a menu, the bar is over the menu: the layer is above every layer, the box's own.
  'scroll-bars:menu': checked('scroll-bars:menu', GIT, async (page, { resize }) => {
    await resize(1440, 700);
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 20_000 });
    await pause(page, 500);
    await openBranches(page);
    const list = '[data-overlay="popover"] [role="listbox"]';
    await page.locator(`${list} [data-pick-row]`).nth(9).waitFor();
    await pause(page, 400);
    await noRoom(page, 'a menu');
    await behaves(page, 'the branches', '[data-overlay="popover"]');
    same('the menu is still open', await page.locator('[data-overlay="popover"]').count(), 1);
  }),
  // The graph's rows run from its scroller's top, its head of tools standing over it in the island's
  // flow: its track starts there, nothing over the box to keep out of.
  'scroll-bars:graph': checked('scroll-bars:graph', GIT_LONG, async (page, { resize }) => {
    await resize(1440, 700);
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 20_000 });
    await pause(page, 600);
    const rows = page.locator('[data-git-rows]');
    same(
      'the graph: nothing kept free at its top',
      await rows.evaluate((el) => [getComputedStyle(el).paddingTop, getComputedStyle(el).scrollPaddingTop]),
      ['0px', 'auto'],
    );
    await behaves(page, 'the graph', '[data-git-rows]');
    await rows.evaluate((el) => (el.scrollTop = 0));
    const r = await rows.boundingBox();
    await page.mouse.move(r.x + r.width - BAND / 2, r.y + r.height / 2);
    await pause(page, 300);
    const [bar] = (await bars(page)).filter((b) => b.axis === 'y' && Math.abs(b.right - Math.round(r.x + r.width)) <= 1);
    if (!bar) throw new Error('the graph: no bar in its strip');
    same('the graph: its thumb from its top', Math.round(bar.thumb.y - bar.thumb.h / 2 - r.y) <= 4, true);
  }),
  // Under a dialog, a box's bar is not drawn: what covers its box covers its bar.
  'scroll-bars:covered': checked('scroll-bars:covered', LONG_CHAT, async (page, { resize }) => {
    await resize(1440, 700);
    await pause(page, 900);
    const box = await scroller(page, '[role="log"]');
    const r = await box.boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.wheel(0, -200);
    await pause(page, 150);
    same('a bar while the chat scrolls', (await bars(page)).length, 1);
    await page.keyboard.press('Control+Comma');
    await page.locator('[data-settings]').waitFor();
    await pause(page, 300);
    const drawn = await page.evaluate(
      (shown) => [...document.querySelectorAll(shown)].filter((b) => !b.hasAttribute('data-covered')).length,
      SHOWN,
    );
    same('bars of the chat drawn over Settings', drawn, 0);
  }),
};
