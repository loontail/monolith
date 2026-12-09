// Scenes of the Git tab's layout and its variants in the lab: the head of tools as each `gittoolbar`
// variant lays it out (a: Filters first, Find alone at the end; b: the tools first, Filters and a
// field-like Find at the end; c: the tools in the middle), Filters' popover of groups with the local
// branches' list beside its row, the Changes head's repository picker as each `repopicker` variant
// draws it (a: a quiet link; b: a chip with its branch; c: the repository and its branch, two steps)
// and its menu, a commit's file opened over the whole island, and a commit's files in compact rows.
// Each in Dusk and in Fog.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';

/** The variant lab's choice of `axis`, as its panel sets it. */
const lab = (page, axis, value) =>
  page.evaluate(([a, v]) => document.documentElement.setAttribute(`data-lab-${a}`, v), [axis, value]);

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

export const scenes = {
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-head-${v}`, '', async (page, { shot }) => {
        await lab(page, 'gittoolbar', v);
        await pause(page, 500);
        await away(page);
        await shot(`gl-head-${v}`);
      }),
    ),
  ),
  ...both('gl-filters', '', async (page, { shot }) => {
    await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
    await page.locator('[data-git-refs-pop] [data-git-refs-group="local"]').hover();
    await page.locator('[data-git-refs-side="local"]').waitFor();
    await pause(page, 400);
    await shot('gl-filters');
    same('one list beside', await page.locator('[data-git-refs-side]').count(), 1);
  }),
  ...Object.assign(
    {},
    ...['a', 'b', 'c'].map((v) =>
      both(`gl-repo-${v}`, 'git-repos', async (page, { shot }) => {
        await lab(page, 'repopicker', v);
        await pause(page, 400);
        await away(page);
        await shot(`gl-repo-${v}`);
        await page.locator('aside[data-panel="changes"] [data-git-repository]').click();
        await page.locator('[role="menu"]').waitFor();
        await away(page);
        await shot(`gl-repo-${v}-open`);
      }),
    ),
  ),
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
