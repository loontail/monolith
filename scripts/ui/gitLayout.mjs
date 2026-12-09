// Scenes of the Git tab's layout: the head of tools (each group a plate from its start, Filters and
// Find one field at its end), and each shape of it in the variant lab (`gittoolbar`, `gl-head-<v>`: a
// plates, b one main action, c tiles, d a command bar) at 1440, at 1120 and at 900 with the column
// open beside the graph, with Filters open, b with its sync menu open; Filters' popover of groups with
// the local branches' list beside its row, the Changes head's repository picker (a chip with its
// branch) and its menu, a commit's file opened over the whole island, and a commit's files in compact
// rows. Each in Dusk and in Fog.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';

/** A scene of the Git tab at 1440 x 900, `name` in Dusk and `name-fog` in Fog. */
const both = (name, flags, run) => ({
  [name]: mock([TABS, flags].filter(Boolean).join(','), (page, tools) => opened(page, tools, run)),
  [`${name}-fog`]: mock([TABS, flags, 'theme:light'].filter(Boolean).join(','), (page, tools) =>
    opened(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }, run),
  ),
});
async function opened(page, tools, run) {
  await tools.resize(1440, 900);
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 500);
  await run(page, tools);
}
const away = async (page) => {
  await page.mouse.move(700, 880);
  await pause(page, 300);
};
/** The variant lab's choice of `axis`, as its panel sets it. */
const lab = (page, axis, value) =>
  page.evaluate(([a, v]) => document.documentElement.setAttribute(`data-lab-${a}`, v), [axis, value]);

/** The head in shape `v`: at 1440, 1120 and 900 (the column open), Filters open, b's sync menu. */
const shape = (v) =>
  both(`gl-head-${v}`, '', async (page, { shot, resize }) => {
    await lab(page, 'gittoolbar', v);
    await pause(page, 500);
    same('the shape', await page.locator('[data-git-toolbar]').getAttribute('data-git-shape'), v);
    await away(page);
    await shot(`gl-head-${v}`);
    const head = page.locator('[data-git-toolbar]');
    const inside = () =>
      head.evaluate((bar) => {
        const end = bar.getBoundingClientRect().right - 6;
        return [...bar.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right - end > 0.5).length;
      });
    await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
    await page.locator('[data-git-refs-pop]').waitFor();
    await away(page);
    await shot(`gl-head-${v}-filters`);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    if (v === 'b') {
      await page.locator('[data-git-toolbar] [data-git-tool="sync"]').click();
      await page.locator('[role="menu"]').waitFor();
      await away(page);
      await shot('gl-head-b-sync');
      await page.keyboard.press('Escape');
      await pause(page, 300);
    }
    await resize(1120, 800);
    await pause(page, 600);
    await away(page);
    same('1120: nothing past the head’s end', await inside(), 0);
    await shot(`gl-head-${v}-1120`);
    await resize(900, 560);
    await pause(page, 600);
    if ((await page.locator('aside[data-panel="changes"]').count()) === 0)
      await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    await page.mouse.move(5, 555);
    await pause(page, 300);
    same('900: nothing past the head’s end', await inside(), 0);
    await shot(`gl-head-${v}-900`);
  });

export const scenes = {
  ...both('gl-head', '', async (page, { shot }) => {
    await away(page);
    await shot('gl-head');
  }),
  ...shape('a'),
  ...shape('b'),
  ...shape('c'),
  ...shape('d'),
  ...both('gl-filters', '', async (page, { shot }) => {
    await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
    await page.locator('[data-git-refs-pop] [data-git-refs-group="local"]').hover();
    await page.locator('[data-git-refs-side="local"]').waitFor();
    await pause(page, 400);
    await shot('gl-filters');
    same('one list beside', await page.locator('[data-git-refs-side]').count(), 1);
  }),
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
