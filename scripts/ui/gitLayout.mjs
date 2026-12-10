// Scenes of the Git tab's layout: the head of tools (icons in groups parted by hairlines from its
// start, Filters and Find at its end) at 1440, with a tooltip and Filters open, and at 900 with the
// column open beside the graph; Filters' popover in each of the lab's designs (`gitfilters`,
// `gl-filters-<a|b|c>`); the Changes head's repository chip (its sign, its name and its branch) and
// its menu, the project's repositories alone and the same beside the
// chat, the chip without a chevron where there is one repository, a worktree shown from Filters at
// the top of the menu; a commit's file opened over the whole island, and a commit's files in compact
// rows. Each in Dusk and in Fog.

import { mock, openRefs, pause, same } from './lib.mjs';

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
/** The variant lab's choice of `axis`, as its panel sets it. */
const lab = (page, axis, value) =>
  page.evaluate(([a, v]) => document.documentElement.setAttribute(`data-lab-${a}`, v), [axis, value]);

/** The tools' right edges past the head's end, less its 6 px side. */
const past = (page) =>
  page.locator('[data-git-toolbar]').evaluate((bar) => {
    const end = bar.getBoundingClientRect().right - 6;
    return [...bar.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right - end > 0.5).length;
  });
/** Each group's tools and the hairlines between them, left to right, and the air on either side. */
const rhythm = (page) =>
  page.locator('[data-git-toolbar] [role="toolbar"]').evaluate((bar) => {
    const parts = [...bar.children].map((el) => {
      const r = el.getBoundingClientRect();
      return { rule: el.getAttribute('role') === 'separator', left: r.left, right: r.right, top: r.top, h: r.height };
    });
    const rules = parts.flatMap((p, i) =>
      p.rule ? [[Math.round(p.left - parts[i - 1].right), Math.round(parts[i + 1].left - p.right), Math.round(p.h)]] : [],
    );
    const tools = [...bar.querySelectorAll('[data-git-tool]')].map((b) => {
      const r = b.getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height), Math.round(r.top + r.height / 2)];
    });
    const middles = new Set([...tools.map((t) => t[2]), ...parts.filter((p) => p.rule).map((p) => Math.round(p.top + p.h / 2))]);
    return { rules, sizes: [...new Set(tools.map((t) => `${t[0]}x${t[1]}`))], middles: middles.size };
  });

async function filters(page, { shot }, v) {
  await lab(page, 'gitfilters', v);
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
  // The head at 1440: every tool an icon, 32 square, 2 apart in a group, a hairline between groups,
  // 8 px of air each side, at the tools' middle; Push's count in ink (it is due), Pull with none;
  // Push's tooltip under the pointer; Filters open.
  ...both('gl-head', '', async (page, { shot }) => {
    await away(page);
    same('no words in the head', (await page.locator('[data-git-toolbar] [role="toolbar"]').innerText()).replace(/\d|\s/gu, ''), '');
    same('the rhythm', await rhythm(page), { rules: [[8, 8, 16], [8, 8, 16]], sizes: ['32x32'], middles: 1 });
    await shot('gl-head');
    await page.locator('[data-git-toolbar] [data-git-tool="push"]').hover();
    await page.locator('[data-overlay="tooltip"]').waitFor({ timeout: 3000 });
    await pause(page, 400);
    await shot('gl-head-tip');
    await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
    await page.locator('[data-git-refs-pop]').waitFor();
    await away(page);
    await shot('gl-head-filters');
    await page.keyboard.press('Escape');
  }),
  // The smallest window, 900 x 560: the right column closed, every tool; open beside the graph (the
  // side bar open too), what makes and the history in the ⋯ after the sync tools, its menu open.
  ...both('gl-head-900', 'narrow', async (page, { shot }) => {
    const head = page.locator('[data-git-toolbar]');
    if ((await page.locator('aside[data-panel="changes"]').count()) > 0)
      await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    await page.mouse.move(5, 555);
    same('closed: every tool', await head.getAttribute('data-git-folds'), '0');
    same('closed: nothing past the head’s end', await past(page), 0);
    await shot('gl-head-900-closed');
    await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    await page.mouse.move(5, 555);
    await pause(page, 300);
    same('open: the ⋯ holds what makes and the history', await head.getAttribute('data-git-folds'), '2');
    same('open: nothing past the head’s end', await past(page), 0);
    await shot('gl-head-900');
    await head.locator('[data-git-tool="more"]').click();
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 300);
    await shot('gl-head-900-menu');
    await page.keyboard.press('Escape');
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
        await lab(page, 'gitfilters', v);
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
        await lab(page, 'gitfilters', v);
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
        await lab(page, 'gitfilters', v);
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
        await lab(page, 'gitfilters', v);
        await page.locator('[data-git-tab] [data-git-tool="filters"]').click();
        await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
        await pause(page, 400);
        await shot(`gl-filters-${v}-narrow`);
      }),
    ),
  ),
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
