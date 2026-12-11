// Scenes of the lists of a checkout's changes, in the Changes window and in the Git tab's column:
// they share the room over the commit block, which stays at the pane's foot, and the pane never
// scrolls. Where they fit each is as high as what it holds; where they do not, the edge between Not
// staged and Staged trades whole rows between them, with the pointer and the keys, a double click
// puts it back, and its place is kept. The review's 349 files over 5, the narrowest window, a long
// message there, the tab's column, conflicts, a few files, none and 3 000. Each in Dusk and in Fog.

import { checked, pause, same } from './lib.mjs';

const PANEL = 'ref,open:done,tabs:git=atlas+chat,panel:changes';
const TAB = 'ref,open:working,tabs:git=atlas,column:changes';
const ROW = 36;

/** A checked scene, `name` in Dusk and `name-fog` in Fog, whose own pictures say `-fog` too. */
const both = (name, flags, run) => ({
  [name]: checked(name, flags, run),
  [`${name}-fog`]: checked(`${name}-fog`, `${flags},theme:light`, (page, tools) =>
    run(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }),
  ),
});

const ready = async (page) => {
  await page.locator('[data-git-pane]').first().waitFor({ timeout: 10_000 });
  await pause(page, 600);
};
/** The pointer leaves what it pressed, for the picture. */
const away = async (page) => {
  await page.mouse.move(2, 2);
  await pause(page, 300);
};

/**
 * What the pane shows: whether it scrolls; how far the commit block ends over its foot; each list by
 * name, the rows it shows (whole ones are whole numbers) and whether it scrolls on its own; the edge.
 */
const facts = (page) =>
  page.evaluate((row) => {
    const pane = document.querySelector('[data-git-pane]');
    const foot = pane.querySelector(':scope > [data-foot]');
    const edge = pane.querySelector('[data-git-lists-edge]');
    return {
      scrolls: pane.scrollHeight > pane.clientHeight,
      foot: Math.round(pane.getBoundingClientRect().bottom - foot.getBoundingClientRect().bottom),
      lists: [...pane.querySelectorAll('[data-git-files]')].map((list) => {
        const rows = list.querySelector('[data-git-capped]');
        return [list.dataset.gitFiles, Math.round((rows.clientHeight / row) * 100) / 100, rows.scrollHeight > rows.clientHeight + 1];
      }),
      edge: edge
        ? {
            label: edge.getAttribute('aria-label'),
            rows: ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((name) => Number(edge.getAttribute(name))),
          }
        : null,
    };
  }, ROW);

/**
 * Whether a list's rows fade at their foot, and whether that fade is a quarter of what shows at most
 * (its length read off a probe as high as it, inside the scroller that has it).
 */
const fadeOf = (page, name) =>
  page.evaluate((name) => {
    const rows = document.querySelector(`[data-git-files="${name}"] [data-git-capped]`);
    const probe = document.createElement('div');
    const was = rows.style.position;
    rows.style.position = 'relative';
    probe.style.cssText = 'position: absolute; top: 0; width: 1px; height: var(--fade-bottom, 0px)';
    rows.append(probe);
    const fade = probe.getBoundingClientRect().height;
    probe.remove();
    rows.style.position = was;
    return { below: rows.hasAttribute('data-more-below'), most: fade > 0 && fade <= rows.clientHeight / 4 + 0.5 };
  }, name);

/** Where the user left the edge, as the layout keeps it. */
const kept = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('monolith.layout') ?? 'null')?.panes?.changesSplit ?? null);

/** Drags the edge `dy` px down (up where less than 0). */
async function drag(page, dy) {
  const box = await page.locator('[data-git-lists-edge]').boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 8 });
  await page.mouse.up();
  await pause(page, 400);
}

/** The pane holds what it shows: it does not scroll, and the commit block ends on its foot. */
function pinned(what, shown) {
  same(`${what}: the pane scrolls`, shown.scrolls, false);
  same(`${what}: the commit block over the pane's foot`, shown.foot, 0);
}

export const scenes = {
  // The review's picture: 349 files not staged over 5 staged. Staged shows all of its rows, Not
  // staged the rest in whole rows, scrolling on its own; the edge between them takes the pointer
  // and the keys, a row at a time, and a double click puts it back.
  ...both('changes-split', `${PANEL},git-split`, async (page, tools) => {
    await tools.resize(1280, 820);
    await ready(page);
    let shown = await facts(page);
    pinned('at first', shown);
    same('at first', shown.lists, [
      ['Changes', 6, true],
      ['Staged', 5, false],
    ]);
    same('the edge', shown.edge?.label, 'Height of Not staged');
    await away(page);
    await tools.shot('changes-split-1-rest');
    await drag(page, 2 * ROW);
    shown = await facts(page);
    pinned('dragged down', shown);
    same('dragged down two rows', shown.lists, [
      ['Changes', 8, true],
      ['Staged', 3, true],
    ]);
    same('its place kept', typeof (await kept(page)), 'number');
    await away(page);
    await tools.shot('changes-split-2-dragged');
    // Up past where Staged shows all of its rows: it stops there.
    await drag(page, -6 * ROW);
    same('dragged far up', (await facts(page)).lists, [
      ['Changes', 6, true],
      ['Staged', 5, false],
    ]);
    await page.locator('[data-git-lists-edge]').focus();
    await page.keyboard.press('ArrowDown');
    await pause(page, 200);
    same('a key down', (await facts(page)).lists.map(([, rows]) => rows), [7, 4]);
    await page.keyboard.press('End');
    await pause(page, 200);
    same('End: Staged down to its two rows', (await facts(page)).lists.map(([, rows]) => rows), [9, 2]);
    await page.locator('[data-git-lists-edge]').dblclick();
    await pause(page, 400);
    same('a double click: back', (await facts(page)).lists.map(([, rows]) => rows), [6, 5]);
    same('nothing kept', await kept(page), null);
  }),
  // The narrowest window: two rows of each, the least a list keeps, so no edge to trade them; the
  // commit block still at the foot.
  ...both('changes-split-narrow', `${PANEL},git-split,narrow`, async (page, tools) => {
    await ready(page);
    const shown = await facts(page);
    pinned('narrow', shown);
    same('narrow', shown.lists, [
      ['Changes', 2, true],
      ['Staged', 2, true],
    ]);
    same('nothing to trade: no edge', shown.edge, null);
    await away(page);
    await tools.shot('changes-split-narrow');
  }),
  // A long message there: it grows only while each list keeps a row in sight, then scrolls in itself.
  ...both('changes-split-message', `${PANEL},git-split,narrow`, async (page, tools) => {
    await ready(page);
    const box = page.locator('[data-git-pane] textarea[data-git-message]');
    await box.fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long commit message`).join('\n'));
    await box.blur();
    await pause(page, 400);
    const shown = await facts(page);
    pinned('a long message', shown);
    same('a row of each', shown.lists.map(([, rows]) => rows), [1, 1]);
    same('the message scrolls in itself', await box.evaluate((el) => el.scrollHeight > el.clientHeight), true);
    await away(page);
    await tools.shot('changes-split-message');
  }),
  // The Git tab's column is the same pane.
  ...both('changes-split-tab', `${TAB},git-split`, async (page, tools) => {
    await tools.resize(1440, 900);
    await ready(page);
    const shown = await facts(page);
    pinned('the tab', shown);
    same('the tab: all of Staged', shown.lists[1], ['Staged', 5, false]);
    same('the tab: an edge', shown.edge?.label, 'Height of Not staged');
    await away(page);
    await tools.shot('changes-split-tab');
  }),
  // A merge with conflicts in the narrowest window, under its banner. A list shows a row there, and
  // its fade (it has more below) takes a quarter of it at most: the row does not look off.
  ...both('changes-conflicts', `${PANEL},git-conflict,narrow`, async (page, tools) => {
    await ready(page);
    const shown = await facts(page);
    pinned('conflicts', shown);
    same('conflicts', shown.lists.map(([name]) => name), ['Conflicts', 'Staged']);
    same('the fade of a one-row list', await fadeOf(page, 'Conflicts'), { below: true, most: true });
    await away(page);
    await tools.shot('changes-conflicts');
  }),
  // A few files: each list as high as what it holds, no edge, the room left empty over the block.
  ...both('changes-few', PANEL, async (page, tools) => {
    await tools.resize(1280, 820);
    await ready(page);
    const shown = await facts(page);
    pinned('a few', shown);
    same('a few', shown.lists, [
      ['Changes', 3, false],
      ['Staged', 1, false],
    ]);
    same('no edge', shown.edge, null);
    await away(page);
    await tools.shot('changes-few');
  }),
  // None: what says so, and the commit block at the foot.
  ...both('changes-none', `${PANEL},git-clean`, async (page, tools) => {
    await tools.resize(1280, 820);
    await ready(page);
    const shown = await facts(page);
    pinned('none', shown);
    same('no lists', shown.lists, []);
    await away(page);
    await tools.shot('changes-none');
  }),
  // 3 000 files, none staged: one list, as high as the room, scrolling on its own.
  ...both('changes-many', `${PANEL},git-many`, async (page, tools) => {
    await tools.resize(1280, 820);
    await ready(page);
    const shown = await facts(page);
    pinned('many', shown);
    same('one list scrolling on its own', shown.lists.map(([name, , scrolls]) => [name, scrolls]), [['Changes', true]]);
    same('no edge', shown.edge, null);
    await away(page);
    await tools.shot('changes-many');
  }),
};
