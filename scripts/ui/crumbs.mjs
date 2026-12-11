// Scenes of the heads' paths (`Crumbs` and `Crumb`, the design system): the Changes head's branch, a chip
// after the window's name beside a chat and in Git (no separator), and its repository, beside a chat
// at its end (a picker where there is a choice, a worktree's, without a chevron where there is one
// repository), in Git at the start of the graph's head; "Context / Loaded", a file's folders in its tab and in
// Git's centre, and an archive's entry. In each the separator stands as far from the ink of the words
// before it as from the ink of those after it, within 1 px, read off a picture of the row; every name
// is of the title's size and on its baseline; a step that is a link keeps its words where they are
// under the pointer, where it changes colour and is underlined with no plate round it; the chip keeps
// its words where they are under the pointer and has a plate there and while its menu is open, the
// chip without a chevron none; each one's focus ring shows whole. Each in Dusk and in Fog.

import { checked, findInChat, pause, same } from './lib.mjs';

const CHAT = 'ref,open:done,tabs:git=atlas+chat';
/** Git on screen, the column on Changes as a user left it. */
const GIT = 'ref,open:working,tabs:git=atlas,column:changes';
const FILE = 'ref,open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs';

/** A checked scene, `name` in Dusk and `name-fog` in Fog, whose own pictures are named after it. */
const both = (name, flags, run) =>
  Object.fromEntries(
    [
      [name, flags],
      [`${name}-fog`, `${flags},theme:light`],
    ].map(([scene, mocks]) => [
      scene,
      checked(scene, mocks, (page, tools) => run(page, { ...tools, shot: (shot) => tools.shot(`${scene}-${shot}`) })),
    ]),
  );

/** The pointer away from what it showed, for a picture at rest. */
const away = async (page) => {
  await page.mouse.move(2, 2);
  await pause(page, 300);
};

/**
 * The ink either side of each separator (`[data-crumb-sep]`) of the row `row` (a locator) as the page
 * draws it, CSS px: from the last ink before it to its own first, and from its own last to the first
 * ink after it. A column's ink is how far its colour is off the ground just over the row, at its
 * strongest down the row's line; the column at an edge counts by how much of its run's strongest ink
 * it has, so an edge that falls between two pixels is read where it is.
 */
async function inkGaps(page, row) {
  const box = await row.boundingBox();
  if (!box) throw new Error('the row is not on screen');
  const clip = {
    x: Math.max(0, Math.floor(box.x) - 8),
    y: Math.max(0, Math.floor(box.y) - 6),
    width: Math.ceil(box.width) + 16,
    height: Math.ceil(box.height) + 12,
  };
  const png = await page.screenshot({ clip });
  return row.evaluate(
    async (el, { picture, clip }) => {
      const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const { data, width } = ctx.getImageData(0, 0, image.width, image.height);
      const scale = image.width / clip.width;
      const line = el.getBoundingClientRect();
      const top = Math.round((line.top - clip.y) * scale);
      const bottom = Math.round((line.bottom - clip.y) * scale);
      const ground = Math.max(0, top - Math.round(3 * scale));
      const at = (x, y) => (y * width + x) * 4;
      const ink = Array.from({ length: width }, (_, x) => {
        const g = at(x, ground);
        let most = 0;
        for (let y = top; y < bottom; y++)
          for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(data[at(x, y) + c] - data[g + c]));
        return most;
      });
      // More than the frost's grain and the slope of a ground make.
      const NOISE = 12;
      const inked = (x) => x >= 0 && x < width && ink[x] > NOISE;
      /** The strongest ink of the run from `x` on toward `step`, six columns of it at most. */
      const strongest = (x, step) => {
        let most = 0;
        for (let i = 0; i < 6 && inked(x + i * step); i++) most = Math.max(most, ink[x + i * step]);
        return most;
      };
      const share = (x, of) => Math.min(1, ink[x] / of);
      const round = (v) => Math.round((v / scale) * 10) / 10;
      return [...el.querySelectorAll('[data-crumb-sep]')].map((sep) => {
        // Its own ink: the run of ink nearest the middle of its box (its box's edges may hold an
        // edge of its neighbours').
        const own = sep.getBoundingClientRect();
        const middle = Math.round(((own.left + own.right) / 2 - clip.x) * scale);
        const reach = Math.ceil((own.width / 2) * scale);
        let first = -1;
        for (let d = 0; d <= reach && first < 0; d++)
          first = inked(middle - d) ? middle - d : inked(middle + d) ? middle + d : -1;
        if (first < 0) return { before: NaN, after: NaN };
        let last = first;
        while (inked(first - 1)) first--;
        while (inked(last + 1)) last++;
        let before = first - 1;
        while (before >= 0 && !inked(before)) before--;
        let after = last + 1;
        while (after < width && !inked(after)) after++;
        if (before < 0 || after >= width) return { before: NaN, after: NaN };
        const mine = Math.max(strongest(first, 1), strongest(last, -1));
        const ends = {
          before: before + share(before, strongest(before, -1)),
          first: first + 1 - share(first, mine),
          last: last + share(last, mine),
          after: after + 1 - share(after, strongest(after, 1)),
        };
        return { before: round(ends.first - ends.before), after: round(ends.after - ends.last) };
      });
    },
    { picture: png.toString('base64'), clip },
  );
}

/**
 * Each name of the row (its cut texts) and the title's, which may stand outside it: its words, size
 * and the foot of its words' box, which is where its baseline is for one size of one font.
 */
const linesOf = (row, title) =>
  row.evaluate((el, title) => {
    const of = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      return { text: node.textContent.trim(), size: getComputedStyle(node).fontSize, foot: box.bottom };
    };
    // The title's own words: its cut text where it is a button round one.
    const named = title ? document.querySelector(title) : null;
    const words = named?.matches('[data-cut-text]') ? named : (named?.querySelector('[data-cut-text]') ?? named);
    return [...(words ? [words] : []), ...el.querySelectorAll('[data-cut-text]')].map(of);
  }, title);

/**
 * The row `row` (a selector): its separators equal either side within 1 px, its names of the title's
 * size on its baseline (the title, `title`, else the row's first name). Gives the gaps.
 */
async function rowChecks(page, row, { title, seps } = {}) {
  const found = page.locator(row).first();
  await found.waitFor({ timeout: 10_000 });
  await away(page);
  const gaps = await inkGaps(page, found);
  if (seps !== undefined) same('the separators', gaps.length, seps);
  for (const [i, gap] of gaps.entries())
    if (!(Math.abs(gap.before - gap.after) <= 1))
      throw new Error(`separator ${i + 1}: ${gap.before} px of space before it, ${gap.after} after it`);
  const lines = await linesOf(found, title);
  const [first, ...rest] = lines;
  for (const line of rest) {
    if (line.size !== first.size) throw new Error(`"${line.text}" is ${line.size}, "${first.text}" ${first.size}`);
    if (Math.abs(line.foot - first.foot) > 0.5)
      throw new Error(`"${line.text}" stands ${(line.foot - first.foot).toFixed(1)} px off "${first.text}"'s baseline`);
  }
  console.log(`    ${row}: ${gaps.map((g) => `${g.before} | ${g.after}`).join(', ')}`);
  return gaps;
}

/**
 * How a step that is a link looks: its colour, its underline, and whether anything is painted round
 * its words (a ground, a veil, a shadow or a ring that is not clear).
 */
const lookOf = (link) =>
  link.evaluate((el) => {
    const style = getComputedStyle(el);
    const painted = [style.backgroundColor, style.backgroundImage, style.boxShadow]
      .join(' ')
      .match(/rgba?\([^)]*\)/g)
      ?.some((colour) => !/,\s*0\)$/.test(colour));
    return { color: style.color, line: style.textDecorationLine, plate: painted ?? false };
  });
const wordsAt = async (link) => {
  const box = await link.locator('[data-cut-text]').first().boundingBox();
  return [box.x, box.y, box.width].map((v) => Math.round(v * 10) / 10);
};

/**
 * The step `link` (a selector) is a quiet link: under the pointer its words stay where they are, in
 * another colour and underlined, with no plate; its focus ring, reached by the keys, shows whole.
 * Pictures `<name>-over` and `<name>-focus`.
 */
async function linkChecks(page, shot, name, link) {
  const found = page.locator(link).first();
  await away(page);
  const [rest, restAt] = [await lookOf(found), await wordsAt(found)];
  same('no plate at rest', rest.plate, false);
  same('no underline at rest', rest.line, 'none');
  await found.hover();
  await pause(page, 300);
  const [over, overAt] = [await lookOf(found), await wordsAt(found)];
  same('the words under the pointer', overAt, restAt);
  same('no plate under the pointer', over.plate, false);
  same('underlined under the pointer', over.line, 'underline');
  if (over.color === rest.color) throw new Error(`its colour stays ${rest.color} under the pointer`);
  await shot(`${name}-over`);
  await ringChecks(page, shot, name, found);
}

/**
 * The Changes head's repository chip (`link`, a selector): no plate at rest; under the pointer a
 * plate and its words where they were. Pictures `<name>-over` and `<name>-focus`.
 */
async function chipChecks(page, shot, name, link) {
  const found = page.locator(link).first();
  await away(page);
  const [rest, restAt] = [await lookOf(found), await wordsAt(found)];
  same('no plate at rest', rest.plate, false);
  await found.hover();
  await pause(page, 300);
  const [over, overAt] = [await lookOf(found), await wordsAt(found)];
  same('the words under the pointer', overAt, restAt);
  same('a plate under the pointer', over.plate, true);
  await shot(`${name}-over`);
  await ringChecks(page, shot, name, found);
}

/**
 * The Changes head's chip without a chevron (`at`, a selector): no plate at rest or under the pointer,
 * its words where they were, and the keys pass it by. Picture `<name>-over`.
 */
async function stillChecks(page, shot, name, at) {
  const found = page.locator(at).first();
  same('no chevron', await found.locator('svg.lucide-chevron-down').count(), 0);
  await away(page);
  const [rest, restAt] = [await lookOf(found), await wordsAt(found)];
  same('no plate at rest', rest.plate, false);
  await found.hover();
  await pause(page, 300);
  const [over, overAt] = [await lookOf(found), await wordsAt(found)];
  same('the words under the pointer', overAt, restAt);
  same('no plate under the pointer', over.plate, false);
  same('not to be focused', await found.evaluate((el) => el.tabIndex < 0 && !el.closest('button')), true);
  await shot(`${name}-over`);
  await away(page);
}

/** `found` reached by the keys, from it to what follows and back: its focus ring shows whole. */
async function ringChecks(page, shot, name, found) {
  await away(page);
  await found.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await pause(page, 200);
  const ring = await found.evaluate((el) => {
    const style = getComputedStyle(el);
    const width = parseFloat(style.outlineWidth) + Math.max(0, parseFloat(style.outlineOffset));
    const own = el.getBoundingClientRect();
    let cut = null;
    for (let up = el.parentElement; up && !cut; up = up.parentElement) {
      const clips = getComputedStyle(up);
      if (clips.overflowX === 'visible' && clips.overflowY === 'visible') continue;
      const room = up.getBoundingClientRect();
      if (
        own.left - width < room.left - 0.5 ||
        own.right + width > room.right + 0.5 ||
        own.top - width < room.top - 0.5 ||
        own.bottom + width > room.bottom + 0.5
      )
        cut = `${up.tagName.toLowerCase()}.${[...up.classList].slice(0, 4).join('.')}`;
    }
    return {
      focused: document.activeElement === el,
      keys: document.documentElement.hasAttribute('data-keys'),
      ring: style.outlineStyle === 'none' ? 'none' : `${style.outlineWidth} ${style.outlineColor}`,
      cut,
    };
  });
  same('reached by the keys', [ring.focused, ring.keys], [true, true]);
  if (ring.ring === 'none' || ring.ring.startsWith('0px')) throw new Error('no focus ring');
  if (ring.cut) throw new Error(`its focus ring is cut by ${ring.cut}`);
  await shot(`${name}-focus`);
  await found.blur();
}

const panelRow = (id) => `aside[data-panel="${id}"] [data-measure="panel-header"] [data-crumbs]`;
const TITLE = (id) => `aside[data-panel="${id}"] [data-panel-title]`;

async function chatOpened(page, id = 'changes') {
  await page.locator(`aside[data-panel="${id}"]`).waitFor({ timeout: 10_000 });
  await pause(page, 600);
}

export const scenes = {
  // One repository beside a chat: the branch a chip after the name, on its baseline; the repository
  // at the head's end, words that nothing presses.
  ...both('crumbs-changes', `${CHAT},panel:changes`, async (page, { shot }) => {
    await chatOpened(page);
    await rowChecks(page, panelRow('changes'), { title: TITLE('changes'), seps: 0 });
    await shot('rest');
    await chipChecks(page, shot, 'branch', '[data-git-branch="button"]');
    await stillChecks(page, shot, 'one', '[data-git-repository]');
  }),
  // Several repositories: the repository at the head's end is a picker, a chip with its chevron; its
  // menu opens under it while its plate stays.
  ...both('crumbs-changes-picker', `${CHAT},panel:changes,git-repos`, async (page, { shot }) => {
    await chatOpened(page);
    await rowChecks(page, panelRow('changes'), { title: TITLE('changes'), seps: 0 });
    await shot('rest');
    await chipChecks(page, shot, 'picker', '[data-git-repository="picker"]');
    await page.locator('[data-git-repository="picker"]').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.mouse.move(700, 600);
    await pause(page, 300);
    same('its plate while its menu is open', (await lookOf(page.locator('[data-git-repository="picker"]'))).plate, true);
    await shot('open');
    await page.keyboard.press('Escape');
  }),
  // A chat in a worktree: the picker with the worktree's sign before the name.
  ...both('crumbs-changes-worktree', `${CHAT},panel:changes,git-worktree`, async (page, { shot }) => {
    await chatOpened(page);
    await rowChecks(page, panelRow('changes'), { title: TITLE('changes'), seps: 0 });
    await shot('rest');
    await chipChecks(page, shot, 'worktree', '[data-git-repository="picker"]');
  }),
  // Inside Git, one repository: the branch's chip as beside a chat, no repository in the head.
  ...both('crumbs-changes-git', GIT, async (page, { shot }) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await chatOpened(page);
    await rowChecks(page, panelRow('changes'), { title: TITLE('changes'), seps: 0 });
    await shot('rest');
    same('no repository in the head', await page.locator('aside[data-panel="changes"] [data-git-repository]').count(), 0);
    await chipChecks(page, shot, 'branch', 'aside[data-panel="changes"] [data-git-branch="button"]');
  }),
  // Inside Git with several repositories the repository opens the graph's head, a ghost with words
  // among the tools that opens the same menu; the Changes head keeps the branch alone.
  ...both('crumbs-git-head', `${GIT},git-repos`, async (page, { resize, shot }) => {
    await resize(1440, 900);
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 400);
    same('none in the Changes head', await page.locator('aside[data-panel="changes"] [data-git-repository]').count(), 0);
    await rowChecks(page, panelRow('changes'), { title: TITLE('changes'), seps: 0 });
    await shot('rest');
    await chipChecks(page, shot, 'repository', '[data-git-toolbar]:visible [data-git-repository="picker"]');
    await away(page);
  }),
  // "Context / Loaded": the page a picker of the panel's pages.
  ...both('crumbs-context', 'demo,ext,open:m1,panel:context=loaded', async (page, { shot }) => {
    await chatOpened(page, 'context');
    await rowChecks(page, panelRow('context'), { title: TITLE('context'), seps: 1 });
    await shot('rest');
    await linkChecks(page, shot, 'pages', '[data-context-pages]');
    await page.locator('[data-context-pages]').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await page.mouse.move(700, 600);
    await pause(page, 300);
    await shot('open');
    await page.keyboard.press('Escape');
  }),
  // A file's folders in its tab's header, each a link to it in the Files panel.
  ...both('crumbs-file', FILE, async (page, { shot }) => {
    await page.locator('[data-file-tab] .cm-content').first().waitFor({ timeout: 15_000 });
    await pause(page, 400);
    await rowChecks(page, '[data-file-tab] [data-measure="file-folder"]', {
      title: '[data-file-tab] [data-file-name]',
      seps: 2,
    });
    await shot('rest');
    await linkChecks(page, shot, 'folder', '[data-file-tab] [data-file-crumb="crates/runtime"]');
  }),
  // The same in Git's centre, a changed file's diff in place of the graph.
  ...both('crumbs-git-file', GIT, async (page, { resize, shot }) => {
    await resize(1440, 900);
    await page.locator('[data-git-pane="tab"] [data-file-row]').first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await page.locator('[data-git-pane="tab"] [data-file-row]', { hasText: 'session.rs' }).first().locator('button').first().click();
    await page.locator('[data-git-diff]').first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await rowChecks(page, '[data-git-tab] [data-git-file-folder]', {
      title: '[data-git-tab] [data-git-file-name]',
      seps: 2,
    });
    await shot('rest');
    await linkChecks(page, shot, 'folder', '[data-git-tab] [data-file-crumb="crates/runtime"]');
  }),
  // An archive's entry over its view: its folders, then its own name in the text's colour.
  ...both('crumbs-archive', 'demo,previews,open:m1', async (page, { shot }) => {
    await pause(page, 900);
    const link = page.locator('[data-path-link]').filter({ hasText: 'docs/previews/source.zip' });
    await (await findInChat(page, link)).click();
    await page.locator('[data-archive-entry]').first().waitFor({ timeout: 15_000 });
    await pause(page, 500);
    const folder = page.locator('[data-archive-entry="src"]');
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
    await pause(page, 150);
    await page.locator('[data-archive-entry="src/main.rs"]').click();
    await page.locator('[data-archive-entry-path]').waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await rowChecks(page, '[data-archive-entry-path]', { seps: 1 });
    await shot('rest');
  }),
};
