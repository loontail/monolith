// Scenes of the Git tab's layout: the head of tools (the tools from its start, Filters and a
// field-like Find at its end), Filters' popover in each of the lab's designs (`gl-filters-<a|b|c>`),
// the Changes head's repository picker (a chip with its branch) and its menu, a commit's file opened
// over the whole island, and a commit's files in compact rows. Each in Dusk and in Fog.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';

/** A scene of the Git tab at 1440 x 900 (900 x 560 with `narrow`), `name` in Dusk and `name-fog` in Fog. */
const both = (name, flags, run) => ({
  [name]: mock([TABS, flags].filter(Boolean).join(','), (page, tools) => opened(page, tools, run, flags)),
  [`${name}-fog`]: mock([TABS, flags, 'theme:light'].filter(Boolean).join(','), (page, tools) =>
    opened(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }, run, flags),
  ),
});
async function opened(page, tools, run, flags = '') {
  if (flags.split(',').includes('narrow')) await tools.resize(900, 560);
  else await tools.resize(1440, 900);
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 500);
  await run(page, tools);
}
const away = async (page) => {
  await page.mouse.move(700, 880);
  await pause(page, 300);
};
/** The lab's design `v` of an axis, as the lab sets it on <html>. */
const lab = (page, v, axis = 'gitfilters') =>
  page.evaluate(([a, value]) => document.documentElement.setAttribute(`data-lab-${a}`, value), [axis, v]);

async function filters(page, { shot }, v) {
  await lab(page, v);
  const pop = page.locator('[data-git-refs-pop]');
  await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
  await pop.locator('[data-git-refs]').waitFor();
  await pause(page, 400);
  await shot(`gl-filters-${v}`);
  // A branch under the pointer: its Solo and Hide over its end.
  const row = pop.locator('[data-ref-row="local task/git-hunks"]');
  await row.hover();
  await pause(page, 300);
  await shot(`gl-filters-${v}-hover`);
  // Two in Solo: their marks, their group's, and the foot.
  await row.locator('[data-ref-switch="solo"]').click();
  const other = pop.locator('[data-ref-row="local task/usage-ring"]');
  await other.hover();
  await other.locator('[data-ref-switch="solo"]').click();
  await page.mouse.move(5, 880);
  await pause(page, 400);
  same('the foot says Solo', await pop.locator('[data-git-refs-focus="solo"]').count(), 1);
  await shot(`gl-filters-${v}-solo`);
  // One hidden instead, by the keys: Shift+Space on the row the keys are at.
  await pop.locator('input').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+Space');
  await pause(page, 400);
  same('the foot says Hidden', await pop.locator('[data-git-refs-focus="hide"]').count(), 1);
  await shot(`gl-filters-${v}-keys`);
  // The keys to the next group: the rail's arrows ('a'), → in the list ('c').
  if (v === 'a') {
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
  } else if (v === 'c') await page.keyboard.press('ArrowRight');
  await pause(page, 300);
  if (v !== 'b') same('the next group', await pop.locator('[data-git-refs-side="remote"]').count(), 1);
  await shot(`gl-filters-${v}-next`);
  // Typed: what matches, in every group.
  await pop.locator('input').first().fill('usage');
  await page.mouse.move(5, 880);
  await pause(page, 400);
  await shot(`gl-filters-${v}-typed`);
  await pop.locator('input').first().fill('zzz');
  await pause(page, 300);
  await shot(`gl-filters-${v}-none`);
}

export const scenes = {
  ...both('gl-head', '', async (page, { shot }) => {
    await away(page);
    await shot('gl-head');
  }),
  ...both('gl-filters', '', async (page, { shot }) => {
    await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
    await page.locator('[data-git-refs-pop] [data-git-refs-side="local"]').waitFor();
    await pause(page, 400);
    await shot('gl-filters');
    same('one list', await page.locator('[data-git-refs-side]').count(), 1);
  }),
  // Each of the lab's designs of Filters' popover (`gitfilters`): opened, a branch under the pointer
  // with its Solo and Hide, two branches in Solo and the foot that says so, the filter typed, the
  // keys in its list, and in the smallest window.
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) => both(`gl-filters-${v}`, '', (page, tools) => filters(page, tools, v))),
  ),
  // Hundreds of tags and branches: the popover at its 70 % of the window, its list scrolling.
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-filters-${v}-many`, 'git-refs-many', async (page, { shot }) => {
        await lab(page, v);
        await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
        await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
        await pause(page, 400);
        await shot(`gl-filters-${v}-many`);
        const box = await page.locator('[data-git-refs-pop]').boundingBox();
        if (!box || box.height > 900 * 0.7 + 1) throw new Error(`the popover is ${box?.height} high`);
      }),
    ),
  ),
  // The pull requests on their way (a spinner where their count comes, and in their list), in a
  // checkout with no remote (Add a remote).
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-filters-${v}-wait`, 'git-prs:loading', async (page, { shot }) => {
        await lab(page, v);
        await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
        await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
        const prs = page.locator('[data-git-refs-pop] [data-git-refs-group="prs"]');
        if (await prs.count()) await prs.click();
        await pause(page, 600);
        await shot(`gl-filters-${v}-wait`);
      }),
    ),
  ),
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-filters-${v}-local`, 'git-local', async (page, { shot }) => {
        await lab(page, v);
        await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
        await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
        const remote = page.locator('[data-git-refs-pop] [data-git-refs-group="remote"]');
        if (await remote.count()) await remote.click();
        await pause(page, 400);
        await shot(`gl-filters-${v}-local`);
      }),
    ),
  ),
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-filters-${v}-narrow`, 'narrow', async (page, { shot }) => {
        await lab(page, v);
        await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
        await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
        await pause(page, 400);
        await shot(`gl-filters-${v}-narrow`);
      }),
    ),
  ),
  ...both('gl-repo', 'git-repos', async (page, { shot }) => {
    await away(page);
    await shot('gl-repo');
    await page.locator('aside[data-panel="changes"] [data-git-repository]').click();
    await page.locator('[role="menu"]').waitFor();
    await away(page);
    await shot('gl-repo-open');
  }),
  ...both('gl-diff', '', async (page, { shot }) => {
    await page.locator('[data-git-rows] [data-git-row]').nth(1).click();
    const file = page.locator('aside[data-panel="commit"] [data-file-row]').first();
    await file.waitFor({ timeout: 10_000 });
    await away(page);
    await shot('gl-files');
    await file.locator('button').first().click();
    await page.locator('[data-measure="git-diff-head"]').waitFor({ timeout: 10_000 });
    await pause(page, 600);
    await away(page);
    same('no head of tools over the file', await page.locator('[data-git-toolbar]').count(), 0);
    await shot('gl-diff');
  }),
};
