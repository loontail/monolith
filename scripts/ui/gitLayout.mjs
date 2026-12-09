// Scenes of the Git tab's layout: the head of tools (the tools from its start, Filters and a
// field-like Find at its end), Filters' popover of groups with the local branches' list beside its
// row, the Changes head's repository chip (its sign, its name and its branch) and its menu, the
// project's repositories alone and the same beside the chat, the chip without a chevron where there
// is one repository, a worktree shown from Filters at the top of the menu, a commit's file opened
// over the whole island, and a commit's files in compact rows. Each in Dusk and in Fog.

import { mock, openRefs, pause, same } from './lib.mjs';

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
const CHIP = 'aside[data-panel="changes"] [data-git-repo-crumb]';
/** The repository menu's rows, each its words; every one a pick (no group, no New worktree…). */
async function menuRows(page) {
  const menu = page.locator('[data-overlay="menu"]');
  await menu.locator('[role="menuitemradio"]').first().waitFor();
  same('only picks', await menu.locator('[role="menuitem"], [role="presentation"]').count(), 0);
  return menu
    .locator('[role="menuitemradio"]')
    .evaluateAll((rows) =>
      rows.map((r) => `${r.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${r.textContent.replace(/\s+/gu, ' ').trim()}`),
    );
}
/** The chip's form, its words and whether it has a chevron and can be pressed. */
const chipOf = (page) =>
  page.locator(CHIP).evaluate((el) => ({
    form: el.dataset.gitRepoCrumb,
    words: el.textContent.replace(/\s+/gu, ' ').trim(),
    chevron: el.querySelector('svg.lucide-chevron-down') !== null,
    button: el.closest('button') !== null,
  }));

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
  // Several repositories: the chip opens the project's repositories, nothing else, the one shown
  // checked; beside the chat the same chip opens the same menu.
  ...both('gl-repo', 'git-repos', async (page, { shot }) => {
    await away(page);
    await shot('gl-repo');
    same('the chip', await chipOf(page), { form: 'picker', words: 'atlas main', chevron: true, button: true });
    await page.locator(CHIP).click();
    const inGit = await menuRows(page);
    same('the repositories', inGit, [
      '✓ atlas main',
      'web main',
      'docs-site main',
      'billing-sdk fix/rounding',
      'proto v2.3.1',
      'infra Sign in to GitLab',
    ]);
    await away(page);
    await shot('gl-repo-open');
    await page.keyboard.press('Escape');
    await page.locator('[data-tab-strip] [role="tab"]').first().click();
    await page.locator('aside[data-panel="changes"] [data-git-pane="panel"]').waitFor({ timeout: 10_000 });
    await pause(page, 500);
    same('the chip beside the chat', await chipOf(page), { form: 'picker', words: 'atlas main', chevron: true, button: true });
    await page.locator(CHIP).click();
    same('the same menu beside the chat', await menuRows(page), inGit);
    await away(page);
    await shot('gl-repo-chat-open');
    await page.keyboard.press('Escape');
  }),
  // One repository: the same chip without a chevron, words with a tooltip, nothing to press.
  ...both('gl-repo-one', '', async (page, { shot }) => {
    same('the chip', await chipOf(page), { form: 'plain', words: 'atlas main', chevron: false, button: false });
    await page.locator(CHIP).hover();
    await page.locator('[role="tooltip"]', { hasText: 'atlas · on main' }).waitFor();
    await pause(page, 300);
    await shot('gl-repo-one');
    await page.locator(CHIP).click();
    await pause(page, 300);
    same('no menu', await page.locator('[data-overlay="menu"]').count(), 0);
  }),
  // A worktree shown from Filters' Worktrees: the chip its folder and name, its menu the worktree
  // first, checked, then the repository to go back to.
  ...both('gl-repo-worktree', 'git-worktree', async (page, { shot }) => {
    const rows = await openRefs(page, 'worktrees');
    await rows.locator('[data-ref-row^="worktree"][data-ref-row$="git-hunks"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await page.locator(`${CHIP} svg.lucide-folder-git-2`).waitFor({ timeout: 10_000 });
    await page.locator('[data-git-rows] [data-git-row]').nth(1).waitFor({ timeout: 10_000 });
    await pause(page, 600);
    same('the chip', await chipOf(page), { form: 'picker', words: 'git-hunks task/git-hunks', chevron: true, button: true });
    await page.locator(CHIP).click();
    same('the worktree, then the repository', await menuRows(page), ['✓ git-hunks task/git-hunks', 'atlas main']);
    await away(page);
    await shot('gl-repo-worktree');
    await page.getByRole('menuitemradio', { name: /^atlas / }).click();
    await pause(page, 600);
    same('back on the repository', (await chipOf(page)).words, 'atlas main');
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
