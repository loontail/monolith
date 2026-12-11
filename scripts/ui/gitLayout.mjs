// Scenes of the Git tab's layout: the head of tools (icons in groups parted by hairlines from its
// start, Filters and Find at its end) at 1440, with a tooltip and Filters open, and at 900 with the
// column open beside the graph; Filters' popover (`gl-filters…`: at rest, a branch under the pointer,
// two in Solo, one hidden by the keys, the remotes' branches, what is typed found in every group and
// narrowed to one, nothing found, hundreds of refs scrolled, the pull requests on their way, no
// remote, the smallest window); the repository at the start of the graph's head (its sign and its
// name) and its menu, the project's repositories by their names alone, the same at the Changes
// head's end beside the chat, none where there is one repository, a worktree shown from Filters at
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
/**
 * Filters' body is ten rows of a menu high (8 + 10 × 30 + 9 × 2 + 8) whatever it holds; the line
 * between its rail and its list runs from the find line's foot to the popover's.
 */
async function bodyOfTen(pop) {
  const [panel, body, rail] = await Promise.all(
    ['[data-git-refs-pop]', '[data-git-refs-body]', '[data-git-refs-groups]'].map((at) =>
      pop.page().locator(at).boundingBox(),
    ),
  );
  same('ten rows high', Math.round(body.height), 334);
  same('the line to the foot, under the rim', Math.round(panel.y + panel.height - (rail.y + rail.height)), 0);
  same(
    'the line between',
    await pop.locator('[data-git-refs-groups]').evaluate((el) => getComputedStyle(el).borderRightWidth),
    '1px',
  );
}
/**
 * The chosen row under the column heads draws no line along its top (the heads' foot is it) and
 * keeps its foot's: its band's shadows, read.
 */
async function topEdge(page, what) {
  const row = page.locator('[data-git-rows] [data-git-row][data-under-head]');
  same(`${what}: chosen`, await row.getAttribute('aria-selected'), 'true');
  const shadow = await row.evaluate((el) => getComputedStyle(el).boxShadow);
  same(`${what}: no line along its top`, /\b0px 1px 0px 0px inset/u.test(shadow), false);
  same(`${what}: its foot`, /\b0px -1px 0px 0px inset/u.test(shadow), true);
}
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
/** The repository: at the start of the graph's head in Git, at the Changes head's end beside a chat. */
const CHIP = '[data-git-toolbar]:visible [data-git-repository]';
const CHAT_CHIP = 'aside[data-panel="changes"] [data-git-repository]';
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
const chipOf = (page, at = CHIP) =>
  page.locator(at).evaluate((el) => ({
    form: el.dataset.gitRepository,
    words: el.textContent.replace(/\s+/gu, ' ').trim(),
    chevron: el.querySelector('svg.lucide-chevron-down') !== null,
    button: el.closest('button') !== null,
  }));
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

/** Filters opened from the head, its list there. */
async function openFilters(page) {
  await page.locator('[data-git-toolbar] [data-git-tool="filters"]').click();
  await page.locator('[data-git-refs-pop] [data-git-refs]').waitFor();
  await pause(page, 400);
  return page.locator('[data-git-refs-pop]');
}
/** What the find line is given. */
const find = async (pop, text) => {
  await pop.locator('[data-git-refs-head] input').fill(text);
  await pop.page().mouse.move(5, 880);
  await pause(pop.page(), 400);
};

export const scenes = {
  // The top row chosen: the column heads' foot is its top edge, no second line under it, at rest,
  // under the pointer, pressed and with the keys' focus; a row under the pointer above the chosen
  // one; the first row scrolled to, chosen, the same.
  ...both('gl-top-row', '', async (page, { shot, resize }) => {
    const rows = page.locator('[data-git-rows] [data-git-row]');
    await rows.nth(0).click();
    await away(page);
    await pause(page, 300);
    await topEdge(page, 'chosen');
    await shot('gl-top-row');
    await rows.nth(0).hover();
    await pause(page, 300);
    await topEdge(page, 'chosen under the pointer');
    await shot('gl-top-row-hover');
    const box = await rows.nth(0).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await pause(page, 200);
    await topEdge(page, 'pressed');
    await page.mouse.up();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await pause(page, 300);
    await topEdge(page, 'with the keys');
    await shot('gl-top-row-keys');
    await rows.nth(1).click();
    await rows.nth(0).hover();
    await pause(page, 300);
    await shot('gl-top-row-other');
    // A low window, so that the rows scroll; the third row chosen, then the rows two down.
    await resize(1440, 560);
    await pause(page, 400);
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = 0));
    await pause(page, 300);
    await rows.nth(0).click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
    const third = await page.locator('[data-git-rows] [data-git-row][aria-selected="true"]').getAttribute('data-git-row');
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = 64));
    await pause(page, 400);
    same('two rows down', await page.locator('[data-git-rows]').evaluate((el) => el.scrollTop), 64);
    const first = page.locator('[data-git-rows] [data-git-row][data-under-head]');
    same('the third under the heads', await first.getAttribute('data-git-row'), third);
    await first.hover();
    await pause(page, 300);
    await topEdge(page, 'scrolled to');
    await shot('gl-top-row-scrolled');
  }),
  // The head at 1440: every tool an icon, 32 square, 2 apart in a group, a hairline between groups,
  // 8 px of air each side, at the tools' middle; no count, dot or mark on any of them (Push has
  // commits to send, its tooltip says so); Push's tooltip under the pointer; Filters open.
  ...both('gl-head', '', async (page, { shot }) => {
    await away(page);
    same('no words in the head', (await page.locator('[data-git-toolbar] [role="toolbar"]').innerText()).replace(/\s/gu, ''), '');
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
  // Filters' popover. At rest: the find line, the rail (Local chosen) and Local's list, ten rows of
  // it high with four in it, a line between the rail and the list from the find line to the foot.
  ...both('gl-filters', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    same('Local’s list', await pop.locator('[data-git-refs-side="local"]').count(), 1);
    await bodyOfTen(pop);
    same('the + makes a branch', await pop.locator('[data-git-refs-create="local"]').count(), 1);
    await away(page);
    await shot('gl-filters');
  }),
  // A branch under the pointer: its Solo and Hide over its end, its words fading before them.
  ...both('gl-filters-hover', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    await pop.locator('[data-ref-row="local task/git-hunks"]').hover();
    await pause(page, 300);
    await shot('gl-filters-hover');
  }),
  // Two branches in Solo: their marks at their rows' start, the other branches faint, their group's
  // mark in the rail, and the foot that says so with Show all.
  ...both('gl-filters-solo', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    for (const name of ['local task/git-hunks', 'local task/usage-ring']) {
      const row = pop.locator(`[data-ref-row="${name}"]`);
      await row.hover();
      await row.locator('[data-ref-switch="solo"]').click();
    }
    await page.mouse.move(5, 880);
    await pause(page, 400);
    same('the foot says Solo', await pop.locator('[data-git-refs-focus="solo"]').count(), 1);
    same('the others out', await pop.locator('[data-ref-out]').count(), 2);
    await shot('gl-filters-solo');
  }),
  // One hidden by the keys (Shift+Space on the row they are at), the list's ring on it.
  ...both('gl-filters-hide', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    await pop.locator('[data-git-refs-head] input').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+Space');
    await pause(page, 400);
    same('the foot says Hidden', await pop.locator('[data-git-refs-focus="hide"]').count(), 1);
    await shot('gl-filters-hide');
  }),
  // The remote branches: each remote's name over its branches, theirs alone.
  ...both('gl-filters-remote', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    await pop.locator('[data-git-refs-head] input').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowDown');
    await pause(page, 300);
    same('Remote’s list', await pop.locator('[data-git-refs-side="remote"]').count(), 1);
    same('origin over its branches', await pop.locator('[data-ref-remote="origin"]').count(), 1);
    await away(page);
    await shot('gl-filters-remote');
  }),
  // Typed: what matches in every group under its heading, bold where it matches; the rail how many
  // match, the groups with none faint; a press on Remote narrows it to its own.
  ...both('gl-filters-typed', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    await find(pop, 'usage');
    same('every group', await pop.locator('[data-git-refs-side="all"]').count(), 1);
    same(
      'the groups it matches',
      await pop.locator('[data-ref-group]').evaluateAll((g) => g.map((e) => e.dataset.refGroup)),
      ['local', 'remote', 'prs'],
    );
    await shot('gl-filters-typed');
    await pop.locator('[data-git-refs-group="remote"]').click();
    await page.mouse.move(5, 880);
    await pause(page, 300);
    same('narrowed', await pop.locator('[data-git-refs-side="remote"]').count(), 1);
    await shot('gl-filters-typed-narrowed');
  }),
  // Nothing matches: it says so and offers to search the commits.
  ...both('gl-filters-none', '', async (page, { shot }) => {
    const pop = await openFilters(page);
    await find(pop, 'zzz');
    same('search the commits', await pop.locator('[data-find-search-commits]').count(), 1);
    await shot('gl-filters-none');
  }),
  // Hundreds of tags and branches: the popover as high as with four, its list scrolling.
  ...both('gl-filters-many', 'git-refs-many', async (page, { shot }) => {
    const pop = await openFilters(page);
    await bodyOfTen(pop);
    await away(page);
    await shot('gl-filters-many');
    const box = await pop.boundingBox();
    if (!box || box.height > 900 * 0.7 + 1) throw new Error(`the popover is ${box?.height} high`);
    await pop.locator('[data-git-refs-side] [data-menu-scroll]').evaluate((el) => (el.scrollTop = 600));
    await pause(page, 400);
    await shot('gl-filters-many-scrolled');
  }),
  // The pull requests on their way: a spinner where their count comes, and in their list.
  ...both('gl-filters-wait', 'git-prs:loading', async (page, { shot }) => {
    const pop = await openFilters(page);
    await pop.locator('[data-git-refs-group="prs"]').click();
    await away(page);
    await pause(page, 300);
    same('the spinner’s row', await pop.locator('[data-ref-row="prsLoading"]').count(), 1);
    await shot('gl-filters-wait');
  }),
  // A checkout with no remote: Remote's list is its row that adds one.
  ...both('gl-filters-local', 'git-local', async (page, { shot }) => {
    const pop = await openFilters(page);
    await pop.locator('[data-git-refs-group="remote"]').click();
    await away(page);
    await pause(page, 300);
    await shot('gl-filters-local');
  }),
  // The smallest window: the popover as high as the window lets it, its list scrolling inside.
  ...both('gl-filters-narrow', 'narrow,git-refs-many', async (page, { shot }) => {
    const pop = await openFilters(page);
    await page.mouse.move(5, 555);
    await pause(page, 300);
    await shot('gl-filters-narrow');
    const box = await pop.boundingBox();
    if (!box || box.y + box.height > 560 - 7) throw new Error(`the popover ends at ${box && box.y + box.height}`);
  }),
  // Several repositories: the repository at the start of the graph's head opens the project's
  // repositories by their names, nothing else, the one shown checked; beside the chat the repository at
  // the Changes head's end opens the same menu.
  ...both('gl-repo', 'git-repos', async (page, { shot }) => {
    await away(page);
    await shot('gl-repo');
    same('the chip', await chipOf(page), { form: 'picker', words: 'atlas', chevron: true, button: true });
    await page.locator(CHIP).click();
    const inGit = await menuRows(page);
    same('the repositories', inGit, ['✓ atlas', 'web', 'docs-site', 'billing-sdk', 'proto', 'infra Sign in to GitLab']);
    await away(page);
    await shot('gl-repo-open');
    await page.keyboard.press('Escape');
    await page.locator('[data-tab-strip] [role="tab"]').first().click();
    await page.locator('aside[data-panel="changes"] [data-git-pane="panel"]').waitFor({ timeout: 10_000 });
    await pause(page, 500);
    same('the chip beside the chat', await chipOf(page, CHAT_CHIP), { form: 'picker', words: 'atlas', chevron: true, button: true });
    await page.locator(CHAT_CHIP).click();
    same('the same menu beside the chat', await menuRows(page), inGit);
    await away(page);
    await shot('gl-repo-chat-open');
    await page.keyboard.press('Escape');
  }),
  // One repository: nothing to pick in the graph's head (the tab names it); the Changes head says the
  // branch, its whole name in its tooltip.
  ...both('gl-repo-one', '', async (page, { shot }) => {
    same('no repository in the graph’s head', await page.locator(CHIP).count(), 0);
    const branch = page.locator('aside[data-panel="changes"] [data-git-branch="button"]');
    await branch.hover();
    await page.locator('[role="tooltip"]', { hasText: 'Branch: main' }).waitFor();
    await pause(page, 300);
    await shot('gl-repo-one');
  }),
  // A worktree shown from Filters' Worktrees: the repository its folder and name, its menu the
  // worktree first, checked, then the repository to go back to.
  ...both('gl-repo-worktree', 'git-worktree', async (page, { shot }) => {
    const rows = await openRefs(page, 'worktrees');
    await rows.locator('[data-ref-row^="worktree"][data-ref-row$="git-hunks"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await page.locator(`${CHIP} svg.lucide-folder-git-2`).waitFor({ timeout: 10_000 });
    await page.locator('[data-git-rows] [data-git-row]').nth(1).waitFor({ timeout: 10_000 });
    await pause(page, 600);
    same('the chip', await chipOf(page), { form: 'picker', words: 'git-hunks', chevron: true, button: true });
    await page.locator(CHIP).click();
    same('the worktree, then the repository', await menuRows(page), ['✓ git-hunks', 'atlas']);
    await away(page);
    await shot('gl-repo-worktree');
    await page.getByRole('menuitemradio', { name: /^atlas/ }).click();
    await pause(page, 600);
    // Back on the repository, alone again: nothing to pick in the head.
    same('back on the repository', await page.locator(CHIP).count(), 0);
    same('its branch', (await page.locator('aside[data-panel="changes"] [data-git-branch-name]').innerText()).trim(), 'main');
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
