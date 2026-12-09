// Scenes of the Git tab's layout: the head of tools (the tools from its start, Filters and a
// field-like Find at its end), Filters' popover of groups with the local branches' list beside its
// row, the Changes head's repository picker (a chip with its branch) and its menu, a commit's file
// opened over the whole island, and a commit's files in compact rows. Each in Dusk and in Fog.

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

export const scenes = {
  ...both('gl-head', '', async (page, { shot }) => {
    await away(page);
    await shot('gl-head');
  }),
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
