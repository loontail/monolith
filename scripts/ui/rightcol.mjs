// Scenes of the right column, one beside every tab that has it, Git too: the four standard buttons
// at one x in every tab; one column for all of them, its panel and whether it is open the same in a
// chat, a file, New chat and Git (Files in place of a panel that has nothing to be about there); what
// a click and the keys on Git's graph lay over it (Commit details, Changes) until a button is pressed
// or Git is left; the one Changes window in a chat and in Git, the branch after its name in both,
// beside a chat the repository at its end (a picker where there is a choice, a folder of nested
// repositories too, without a chevron where there is none), in Git none there (the graph's head has
// it) and no way out to Git; and the narrow windows, where Git docks while its graph
// keeps its room and floats over it under that, the refs giving way. Each in Dusk and in Fog.

import { checked, pause, same } from './lib.mjs';

const CHAT = 'ref,open:done,tabs:git=atlas+chat';
/** Git on screen, the column on Changes as a user left it. */
const GIT = 'ref,open:working,tabs:git=atlas,column:changes';

/** A checked scene, `name` in Dusk and `name-fog` in Fog, whose own pictures say `-fog` too. */
const both = (name, flags, run) => ({
  [name]: checked(name, flags, run),
  [`${name}-fog`]: checked(`${name}-fog`, `${flags},theme:light`, (page, tools) =>
    run(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }),
  ),
});

const box = async (page, selector) => {
  const found = await page.locator(selector).first().boundingBox();
  if (!found) throw new Error(`${selector} is not on screen`);
  return found;
};
const width = async (page, selector) => Math.round((await box(page, selector)).width);
/** What the column shows: its pane, or null while it is closed. */
const pane = (page) =>
  page.evaluate(() => document.querySelector('aside[data-panel]')?.getAttribute('data-panel') ?? null);
/** The buttons lit. */
const lit = (page) =>
  page
    .locator('[data-panel-button][aria-pressed="true"]')
    .evaluateAll((all) => all.map((el) => el.dataset.panelButton));
/** The column's buttons in their order, the extras first. */
const buttons = (page) =>
  page.locator('[data-layout-group] [data-panel-button]').evaluateAll((all) => all.map((el) => el.dataset.panelButton));
/** Where each standard button stands. */
const standard = (page) =>
  page
    .locator('[data-layout-group] [data-panel-button]')
    .evaluateAll((all) =>
      Object.fromEntries(
        all
          .filter((el) => !el.closest('[data-panel-extras]'))
          .map((el) => [el.dataset.panelButton, Math.round(el.getBoundingClientRect().x)]),
      ),
    );
const press = async (page, id) => {
  await page.locator(`[data-panel-button="${id}"]`).click();
  await pause(page, 400);
};
const rows = (page) => page.locator('[data-git-rows] [data-git-row]');
/** The first commit's row of the graph that is no stash, after the uncommitted changes. */
const commitRow = (page, n = 0) => page.locator('[data-git-rows] [data-git-row]:not([data-git-row="work"]):not([data-git-stash-row])').nth(n);
const selected = (page) =>
  page
    .locator('[data-git-rows] [data-git-row][aria-selected="true"]')
    .evaluateAll((all) => all.map((el) => el.dataset.gitRow));
/** The pointer leaves what it pressed, for the picture. */
const away = async (page, x = 2, y = 2) => {
  await page.mouse.move(x, y);
  await pause(page, 300);
};
async function gitOpened(page) {
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await rows(page).nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 600);
}
async function chatOpened(page) {
  await page.locator('aside[data-panel="changes"]').waitFor({ timeout: 10_000 });
  await pause(page, 600);
}
const sized = async (page, tools, w, h) => {
  await tools.resize(w, h);
  await pause(page, 600);
};
/** No row of repository, branch, Pull or Push over the Changes window's lists any more. */
async function noOldRow(page) {
  same(
    'no repository row, branch switcher, Pull or Push',
    await page.locator('aside[data-panel] [data-panel-body] :is([data-git-panel-top], [data-git-branch], [data-git-panel-tool])').count(),
    0,
  );
}
/**
 * The Changes head: its title, the branch's form, the repository's form and name at its end (none
 * inside Git, where the graph's head has it), and its actions.
 */
async function changesHead(page) {
  const head = page.locator('aside[data-panel="changes"] [data-measure="panel-header"]');
  const repo = head.locator('[data-git-repository]');
  const branch = head.locator('[data-git-branch]');
  return {
    title: (await head.locator('[data-panel-title]').innerText()).trim(),
    branch: (await branch.count()) ? await branch.getAttribute('data-git-branch') : null,
    repo: (await repo.count()) ? await repo.getAttribute('data-git-repository') : null,
    name: (await repo.count()) ? (await repo.locator('[data-git-repo-name]').innerText()).trim() : null,
    open: await head.locator('[data-git-panel-open]').count(),
    more: await head.locator('[data-git-panel-more]').count(),
  };
}

export const scenes = {
  // ---- A chat ----

  // One repository: "Changes", the chip without a chevron, ↗ and ⋯, its head glass over the lists, as wide as the content
  // gives it (392 at 1440, 443 at 2480).
  ...both('rc-chat-changes', `${CHAT},panel:changes`, async (page, tools) => {
    await sized(page, tools, 1440, 900);
    await chatOpened(page);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: 'plain', name: 'atlas', open: 1, more: 1 });
    await noOldRow(page);
    same('↗ then ⋯', await page.locator('[data-panel-actions] button').evaluateAll((all) => all.map((b) => 'gitPanelOpen' in b.dataset ? 'open' : 'gitPanelMore' in b.dataset ? 'more' : '?')), ['open', 'more']);
    same('a glass head', (await page.locator('aside[data-panel="changes"] [data-pane-head]').getAttribute('data-over')) !== null, true);
    same('1440: the column', await width(page, 'aside[data-panel]'), 392);
    same('nothing but Changes lit', await lit(page), ['changes']);
    await away(page);
    await tools.shot('rc-chat-changes-1440');
    await sized(page, tools, 2480, 1484);
    same('2480: the column', await width(page, 'aside[data-panel]'), 443);
    await tools.shot('rc-chat-changes-2480');
    await sized(page, tools, 1440, 900);
  }),
  // Several repositories: the repository at the head's end is a picker over the menu of repositories,
  // under it, its left edge 8 px left of the chip's (the chip's own 8 of side).
  ...both('rc-chat-repos', `${CHAT},panel:changes,git-repos`, async (page, tools) => {
    await sized(page, tools, 1440, 900);
    await chatOpened(page);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: 'picker', name: 'atlas', open: 1, more: 1 });
    await noOldRow(page);
    await page.locator('[data-git-repository="picker"]').click();
    const menu = page.locator('[data-overlay="menu"]');
    await menu.waitFor();
    await away(page, 700, 600);
    const [crumb, under] = [await box(page, '[data-git-repository="picker"]'), await box(page, '[data-overlay="menu"]')];
    // At its left as far as the window lets it: near the window's edge it moves in, 8 px from it.
    const room = page.viewportSize().width - 8;
    same('under it, 6 px down', Math.round(under.y - crumb.y - crumb.height), 6);
    same('at its left, inside the window', Math.round(Math.min(crumb.x - 8, room - under.width) - under.x), 0);
    same('340 wide', Math.round(under.width), 340);
    same('a row a repository', (await page.getByRole('menuitemradio').count()) > 1, true);
    await tools.shot('rc-chat-repos-menu');
    await page.getByRole('menuitemradio', { name: /^billing-sdk$/ }).click();
    await pause(page, 600);
    same('picked', (await changesHead(page)).name, 'billing-sdk');
    await away(page);
  }),
  // A folder that is no repository and holds several: Changes, its chip a picker; with one in a
  // subfolder alone, that one, without a chevron.
  ...both('rc-chat-nested', `${CHAT},panel:changes,git-nested`, async (page) => {
    await chatOpened(page);
    same('Changes has its button', await page.locator('[data-panel-button="changes"]').count(), 1);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: 'picker', name: 'core', open: 1, more: 1 });
    same('its lists', await page.locator('aside[data-panel] [data-git-pane="panel"]').count(), 1);
    await away(page);
  }),
  ...both('rc-chat-nested-one', `${CHAT},panel:changes,git-nested=one`, async (page) => {
    await chatOpened(page);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: 'plain', name: 'core', open: 1, more: 1 });
    await away(page);
  }),
  // A chat in a worktree: a picker (the repository or its worktree), the worktree's sign before it.
  ...both('rc-chat-worktree', `${CHAT},panel:changes,git-worktree`, async (page) => {
    await chatOpened(page);
    same('a picker', (await changesHead(page)).repo, 'picker');
    same('the worktree’s sign', await page.locator('[data-git-repository="picker"] svg.lucide-folder-git-2').count(), 1);
    await away(page);
  }),

  // ---- One column ----

  // The panel and whether the column is open are one for every tab: switching tabs changes neither.
  // What Git's graph lays over it (Commit details, Changes) lights no button and goes when Git is
  // left. New chat has no chat for Agents: Files stands in, and Agents is back with the chat.
  ...both('rc-one-column', CHAT, async (page, tools) => {
    await sized(page, tools, 1440, 900);
    const tab = async (id) => {
      await page.locator(`[data-tab-strip] [role="tab"][data-tab-id^="${id}"]`).first().click();
      await pause(page, 600);
    };
    await page.locator('[data-chat-view]').first().waitFor({ timeout: 10_000 });
    await pause(page, 600);
    same('closed at first', [await pane(page), await lit(page)], [null, []]);
    await press(page, 'agents');
    same('the chat', [await pane(page), await lit(page)], ['agents', ['agents']]);
    await tab('git');
    await rows(page).nth(3).waitFor();
    same('Git: the same', [await pane(page), await lit(page)], ['agents', ['agents']]);
    await away(page);
    await tools.shot('rc-one-git-agents');
    await commitRow(page).click();
    await page.locator('aside[data-panel="commit"] [data-git-details]').waitFor();
    same('a commit laid over it', [await pane(page), await lit(page)], ['commit', []]);
    await page.locator('[data-git-rows] [data-git-row="work"]').click();
    await pause(page, 400);
    same('the uncommitted changes: Changes laid over it, nothing lit', [await pane(page), await lit(page)], ['changes', []]);
    await tab('chat');
    same('the chat: as it was', await pane(page), 'agents');
    await tab('git');
    same('back in Git: the user’s', [await pane(page), await lit(page)], ['agents', ['agents']]);
    await page.keyboard.press('Control+KeyN');
    await pause(page, 800);
    same('New chat: Files in place of Agents', [await pane(page), await lit(page), await buttons(page)], ['files', ['files'], ['changes', 'files']]);
    await away(page);
    await tools.shot('rc-one-new-files');
    await page.locator('[data-side-row="chat:done"]').click();
    await pause(page, 700);
    same('the chat: Agents again', await pane(page), 'agents');
    await press(page, 'agents');
    await tab('git');
    same('closed in Git too', await pane(page), null);
    await away(page);
  }),

  // ---- Git ----

  // Git with the column on Changes, the standard four where a chat has them and nothing of Git's own
  // in the frame row (Commit details opens from the graph). The head: "Changes", the branch, ⋯; no
  // repository (the graph's head has it) and no ↗.
  ...both('rc-git-changes', GIT, async (page, tools) => {
    await sized(page, tools, 1440, 900);
    await gitOpened(page);
    same('the column', [await pane(page), await lit(page)], ['changes', ['changes']]);
    same('the buttons', await buttons(page), ['agents', 'changes', 'files', 'context']);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: null, name: null, open: 0, more: 1 });
    await noOldRow(page);
    same('the lists of the tab', await page.locator('aside[data-panel] [data-git-pane="tab"]').count(), 1);
    same('one commit box on screen', await page.locator('textarea[data-git-message]:visible').count(), 1);
    // The widths at 1440: graph 776, column 392; every tool in the head, none in a menu.
    same('graph, column', [await width(page, '[data-git-graph-island]'), await width(page, 'aside[data-panel]')], [776, 392]);
    same('every tool', await page.locator('[data-git-toolbar]').getAttribute('data-git-folds'), '0');
    const more = await box(page, '[data-git-panel-more]');
    const inGit = await standard(page);
    // The chat's tab: the same four at the same x.
    await page.locator('[data-tab-strip] [role="tab"]').first().click();
    await pause(page, 600);
    same('the chat’s buttons', await buttons(page), ['agents', 'changes', 'files', 'context']);
    same('at one x in both', await standard(page), inGit);
    await page.locator('[data-tab-strip] [role="tab"][data-tab-id^="git"]').click();
    await rows(page).nth(3).waitFor();
    await pause(page, 500);
    // Commit details' ⋯ stands where Changes' does.
    await commitRow(page).click();
    await page.locator('aside[data-panel="commit"] [data-git-column-more]').waitFor();
    await pause(page, 300);
    const commitMore = await box(page, 'aside[data-panel="commit"] [data-git-column-more]');
    same('⋯ at one x', [Math.round(commitMore.x), Math.round(commitMore.width)], [Math.round(more.x), Math.round(more.width)]);
    await press(page, 'changes');
    await away(page);
    await tools.shot('rc-git-changes-1440');
    await sized(page, tools, 2480, 1484);
    same('2480: the column', await width(page, 'aside[data-panel]'), 443);
    same('2480: every tool', await page.locator('[data-git-toolbar]').getAttribute('data-git-folds'), '0');
    await tools.shot('rc-git-changes-2480');
    await sized(page, tools, 1440, 900);
  }),
  // A commit clicked: Commit details laid over the column, nothing lit; Changes pressed: Changes, the
  // band kept on the commit; pressed again: closed, nothing lit, no button moved; a commit clicked:
  // Commit details again.
  ...both('rc-git-commit', GIT, async (page, tools) => {
    await sized(page, tools, 1440, 900);
    await gitOpened(page);
    const before = await standard(page);
    const id = await commitRow(page).getAttribute('data-git-row');
    await commitRow(page).click();
    await page.locator('aside[data-panel="commit"] [data-git-details]').waitFor();
    await pause(page, 300);
    same('Commit details, no button lit', [await pane(page), await lit(page)], ['commit', []]);
    same('its head', (await page.locator('aside[data-panel="commit"] [data-git-column-head] [data-cut-text]').first().innerText()).trim(), 'Commit');
    same('graph, column', [await width(page, '[data-git-graph-island]'), await width(page, 'aside[data-panel]')], [776, 392]);
    await away(page);
    await tools.shot('rc-git-commit-1440');
    await press(page, 'changes');
    same('Changes, the band kept', [await pane(page), await lit(page), await selected(page)], ['changes', ['changes'], [id]]);
    await away(page);
    await tools.shot('rc-git-commit-changes');
    await press(page, 'changes');
    same('closed, nothing lit', [await pane(page), await lit(page)], [null, []]);
    same('no button moved', await standard(page), before);
    await away(page);
    await tools.shot('rc-git-commit-closed');
    await commitRow(page).click();
    await page.locator('aside[data-panel="commit"] [data-git-details]').waitFor();
    same('Commit details again, on it', [await pane(page), await selected(page)], ['commit', [id]]);
    await sized(page, tools, 2480, 1484);
    same('2480: the column', await width(page, 'aside[data-panel]'), 443);
    await away(page);
    await tools.shot('rc-git-commit-2480');
    await sized(page, tools, 1440, 900);
  }),
  // The keys follow the column while it shows the selection's own pane: from the uncommitted changes
  // down onto a commit Changes turns into Commit details, back up it is Changes again; Files stays.
  ...both('rc-git-follow', GIT, async (page) => {
    await gitOpened(page);
    await rows(page).first().click();
    await pause(page, 300);
    same('Changes on the uncommitted changes', await pane(page), 'changes');
    await page.keyboard.press('ArrowDown');
    await pause(page, 400);
    if ((await selected(page))[0] === 'work' || (await page.locator('[data-git-row][aria-selected="true"][data-git-stash-row]').count()))
      await page.keyboard.press('ArrowDown');
    await pause(page, 400);
    same('the keys onto a commit: Commit details', await pane(page), 'commit');
    await page.keyboard.press('Home');
    await pause(page, 400);
    same('back: Changes', await pane(page), 'changes');
    await press(page, 'files');
    await page.locator('[data-git-rows]').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await pause(page, 400);
    same('Files stays', await pane(page), 'files');
    await away(page);
  }),
  // Files in Git, the band of the graph as it was.
  ...both('rc-git-files', GIT, async (page) => {
    await gitOpened(page);
    await press(page, 'files');
    same('Files', [await pane(page), await lit(page)], ['files', ['files']]);
    await page.locator('aside[data-panel="files"] [data-file-row]').first().waitFor({ timeout: 5000 });
    await away(page);
  }),
  // A file clicked in Files beside Git: its tab comes on screen and stays, Files beside it.
  ...both('rc-git-files-open', GIT, async (page, tools) => {
    await gitOpened(page);
    await press(page, 'files');
    const row = page.locator('aside[data-panel="files"] [data-file-row*="."]:not([data-file-row^="."])').first();
    await row.waitFor({ timeout: 5000 });
    await row.click();
    await pause(page, 800);
    const active = () => page.locator('[data-tab-strip] [role="tab"][aria-selected="true"]').getAttribute('data-tab-id');
    same('the file’s tab, Files beside it', [(await active())?.split(':')[0], await pane(page), await lit(page)], ['file', 'files', ['files']]);
    await pause(page, 800);
    same('it stays', (await active())?.split(':')[0], 'file');
    await away(page);
    await tools.shot('rc-git-files-open');
  }),
  // Several repositories in Git: the graph's head starts with the picker, the Changes head has the
  // branch alone.
  ...both('rc-git-repos', `${GIT},git-repos`, async (page) => {
    await gitOpened(page);
    same('the picker in the toolbar', await page.locator('[data-git-toolbar]:visible [data-git-repository="picker"]').count(), 1);
    same('the head', await changesHead(page), { title: 'Changes', branch: 'button', repo: null, name: null, open: 0, more: 1 });
    await away(page);
  }),
  // A stash, and several commits, in Commit details.
  ...both('rc-git-stash', GIT, async (page) => {
    await gitOpened(page);
    await page.locator('[data-git-stash-row]').first().click();
    await page.locator('aside[data-panel="commit"] [data-git-stash] [data-file-row]').first().waitFor();
    same('its head', (await page.locator('aside[data-panel="commit"] [data-git-column-head] [data-cut-text]').first().innerText()).trim(), 'Stash');
    same('Apply, Pop', await page.locator('aside[data-panel="commit"] [data-git-stash-act]').count(), 2);
    await away(page);
  }),
  ...both('rc-git-several', GIT, async (page) => {
    await gitOpened(page);
    await commitRow(page, 0).click();
    await commitRow(page, 2).click({ modifiers: ['Control'] });
    await pause(page, 600);
    same('its head', (await page.locator('aside[data-panel="commit"] [data-git-column-head] [data-cut-text]').first().innerText()).trim(), '2 commits');
    await away(page);
  }),

  // ---- Narrow windows ----

  // 1000 x 700: Git's content keeps room for the graph beside the column, which docks; a chat's
  // floats there, as in every window under 1100, and back from Git it is not slid in again. Closed in
  // the chat, it is closed in Git too.
  ...both('rc-narrow-1000', `${CHAT},panel:changes`, async (page, tools) => {
    await sized(page, tools, 1000, 700);
    await chatOpened(page);
    same('a chat’s floats', await page.locator('aside[data-panel][data-panel-floating]').count(), 1);
    await away(page, 500, 2);
    await tools.shot('rc-narrow-1000-chat');
    // To Git, where it docks, and back: it was open all along and stands where it stood at once,
    // without sliding in from the window's edge again.
    const over = await box(page, 'aside[data-panel]');
    await page.locator('[data-tab-strip] [role="tab"][data-tab-id^="git"]').click();
    await rows(page).nth(3).waitFor();
    await pause(page, 400);
    same('carried to Git, docked', [await pane(page), await page.locator('aside[data-panel][data-panel-floating]').count()], ['changes', 0]);
    await page.locator('[data-tab-strip] [role="tab"]:not([data-tab-id^="git"])').first().click();
    await page.locator('aside[data-panel][data-panel-floating]').waitFor();
    same(
      'back over the chat, where it stood',
      [Math.round((await box(page, 'aside[data-panel]')).x), await page.locator('aside[data-panel].float-in').count()],
      [Math.round(over.x), 0],
    );
    await page.locator('[data-chat-view]').first().click({ position: { x: 120, y: 200 } });
    await pause(page, 400);
    same('a click outside closes it', await pane(page), null);
    await page.locator('[data-tab-strip] [role="tab"][data-tab-id^="git"]').click();
    await rows(page).nth(3).waitFor();
    await pause(page, 600);
    same('Git: closed, as in the chat', [await pane(page), await lit(page)], [null, []]);
    await press(page, 'changes');
    same('Git’s docks, open', [await pane(page), await page.locator('aside[data-panel][data-panel-floating]').count()], ['changes', 0]);
    await commitRow(page).click();
    await pause(page, 500);
    same('a commit', await pane(page), 'commit');
    const [graph, column] = [await box(page, '[data-git-graph-island]'), await box(page, 'aside[data-panel]')];
    same('the graph beside it', Math.round(column.x - graph.x - graph.width), 8);
    await away(page, 500, 2);
    await tools.shot('rc-narrow-1000-git');
  }),
  // 900 x 560 with the side bar: Git opens with the column closed; a click on a commit floats it
  // open over the graph's side, which ends beside it; a click on another row keeps it, anything else
  // closes it. Without the side bar it is closed still, as beside a chat in
  // this window, and the user's Changes pressed docks.
  ...both('rc-narrow-900', `${GIT},narrow`, async (page, tools) => {
    await gitOpened(page);
    same('closed at first', await pane(page), null);
    same('the graph alone in the tab', await page.locator('[data-git-tab] [data-git-refs]').count(), 0);
    // On its message: at 900 with the side bar the row's middle is the Graph column's edge, whose
    // handle would take the click.
    await commitRow(page).locator('[data-git-subject]').click();
    await page.locator('aside[data-panel="commit"] [data-git-details]').waitFor();
    await pause(page, 400);
    same('it floats open', await page.locator('aside[data-panel="commit"][data-panel-floating]').count(), 1);
    const [graph, column] = [await box(page, '[data-git-graph-island]'), await box(page, 'aside[data-panel]')];
    same('the graph ends beside it', Math.round(column.x - graph.x - graph.width), 8);
    same('Filters in the graph’s head', await page.locator('[data-git-toolbar] [data-git-tool="filters"]:visible').count(), 1);
    await away(page, 450, 2);
    await tools.shot('rc-narrow-900-commit');
    await commitRow(page, 1).locator('[data-git-subject]').click();
    await pause(page, 400);
    same('a row keeps it', await pane(page), 'commit');
    await page.locator('[data-drag-gap]').click();
    await pause(page, 400);
    same('anything else closes it', await pane(page), null);
    await page.locator('[data-side-toggle]').first().click();
    await pause(page, 600);
    same('without the side bar: closed still', await pane(page), null);
    await press(page, 'changes');
    same('Changes pressed: it docks', [await pane(page), await page.locator('aside[data-panel][data-panel-floating]').count()], ['changes', 0]);
    await away(page, 450, 2);
    await tools.shot('rc-narrow-900-bare');
  }),
};
