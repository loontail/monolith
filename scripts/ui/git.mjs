// Scenes of Git: the Changes panel and the Git tab as the
// reference has them, every state and dialog that is not drawn there, a walk with the keys, and how long
// a large history takes.

import { checked, expectCapsAtPadding, mock, openBranches, openRefs, openSearch, pause, pixel, ref } from './lib.mjs';

// ---- What Git measures, as the reference does ----

// The row is its button: the letter stands 8 px in, the action 3 px from the edge, as far as from the
// row's top (DS's FileRow). A panel's rows reach 8 px from its edges, so the letter stands on its
// line, 16 px in.
const FILE = { h: 36, pad: '0px 3px 0px 0px' };
const LETTER = {
  'a file’s letter': { at: '[data-measure="git-file"] [role="img"]', of: '[data-measure="git-file"]', x: 8 },
};
// A pane's counts stand 4 px inside the row's button, clear of its focus ring, before the 30 px action.
const COUNTS = {
  'a file’s counts': {
    at: '[data-git-pane] [data-measure="git-file"] .whitespace-nowrap',
    of: '[data-measure="git-file"]',
    right: 37,
  },
  // The row's own first cell: an extra action (Edit) stands over the row's end in a cell of its own.
  'a file’s button': {
    at: '[data-git-pane] [data-measure="git-file"] > [role="gridcell"]:first-child > button',
    pad: '0px 4px 0px 8px',
  },
};
// The right column's head beside a chat and beside Git, Changes' and Commit details' alike: 44 on
// the column's width, its name 16 px in, its ⋯ (always there, off while there is nothing to act on)
// in the column's corner, 6 px from its end as from its top: 32 high and 14 less 6 round.
const HEAD = {
  'the column’s head': {
    at: 'aside[data-panel] [data-measure="panel-header"]',
    w: 392,
    h: 44,
    pad: '0px 6px 0px 16px',
  },
  'its ⋯': {
    at: 'aside[data-panel] [data-measure="panel-header"] :is([data-git-panel-more], [data-git-column-more])',
    w: 32,
    h: 32,
    radius: 8,
  },
};
// The Changes window, one in every place: its head glass over the lists, which keep its 44 free over
// their 6 and stand 6 px in at their sides, each a section, a line between two; no row of repository,
// branch, Pull or Push under it (the repository is the head's, after its name). The commit button: its action, then 4 px and its
// outlined 32 px chevron; the message's card has no border under glass (its ring is inside it).
const COMMIT = { 'git-message': { w: 360, h: 92 }, 'git-commit': { w: 324, h: 32, radius: 8 } };
const PANEL = {
  ...HEAD,
  'git-pane': { w: 392, pad: '50px 6px 0px' },
  // Each group a section 6 px from the panel's edges, its rows 2 px in: they reach 8 px from its edges.
  'git-file': { ...FILE, w: 376 },
  ...LETTER,
  ...COUNTS,
  ...COMMIT,
};
// The tab's two pane heads of 44, each its pane's: the refs' filter, the graph's tools, the right
// column's beside them on one line. The graph's is in its island's flow; its first and last tools
// stand in the island's corners, 6 px from its sides as from its top: each tool an icon 32 square
// and the island's 14 less 6 round. How wide the graph's pane is is the sheet's: not measured here.
const TOOLBAR = {
  'git-toolbar': { h: 44, pad: '0px 6px' },
  'git-tool': { w: 32, h: 32, radius: 8 },
};
/** The head where nothing is due to sync: the same tools. */
const IDLE = TOOLBAR;
// At 1440 the graph has the tab: 776 beside the column's 392. Its head's first group (the sync
// tools', or the branch's where there is no remote) in the island's corner, 6 px in.
const COLUMNS = {
  'the graph’s island': { at: '[data-git-graph-island]', w: 776 },
  'the head’s first group': {
    at: '[data-git-toolbar] [role="toolbar"] > [data-git-tools]:first-child',
    of: '[data-git-graph-island]',
    x: 6,
  },
};
// The refs in the head's Filters: one panel 440 wide and 14 round, its rows 8 px in, as every menu's;
// its find line across its top from rim to rim, 40 high, its + 26 square and 6 round; under it the
// groups' rail 148 wide, each group a menu's row, 30 high and 6 round, 8 px in, and 10 px apart from
// it the chosen group's list, its rows as high and round.
const REFS = {
  'the panel': { at: '[data-git-refs-pop]', w: 456, radius: 14, pad: '8px' },
  'the find line': { at: '[data-git-refs-head]', h: 40, of: '[data-git-refs-pop]', x: 1, right: 1 },
  'the +': { at: '[data-git-refs-create]', w: 26, h: 26, radius: 6 },
  'a group': { at: '[data-git-refs-group="local"]', w: 148, h: 30, radius: 6, of: '[data-git-refs-pop]', x: 8 },
  'the list': { at: '[data-git-refs-side]', w: 275, pad: '0px' },
  'git-ref': { w: 275, h: 30, radius: 6 },
};
// Each column pads its own content: the rows have none of their own. Over them the table's ruled
// head, each column's name 8 px in.
const GRAPH = {
  'git-row': { h: 32, pad: '0px' },
  'git-graph-head': { h: 28 },
  'a column’s name': { at: '[data-git-graph-head] [data-column="message"]', pad: '0px 8px' },
};
/** Beside the tab on Changes, as beside a chat. */
const TAB = { ...TOOLBAR, ...COLUMNS, ...GRAPH, ...PANEL };
/** Without a remote the head has room for more names; Undo and Redo are icons all the same. */
const NAMED = TAB;

// ---- Helpers ----

const ready = (page) => page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
const settled = async (page) => {
  await ready(page);
  await pause(page, 300);
};
const panelReady = async (page) => {
  await page.locator('[data-git-pane="panel"]').waitFor({ timeout: 10_000 });
  await pause(page, 300);
};
/** Types the message the reference has; `then` runs on top. */
const drafted =
  (where, then = async () => {}) =>
  async (page) => {
    await (where === 'panel' ? panelReady : settled)(page);
    const box = page.locator(`[data-git-pane="${where}"] textarea[data-git-message]`);
    await box.fill('Update the README');
    await box.blur();
    await pause(page, 200);
    await then(page);
  };
/** A command of the command bar, by its name. */
const command = async (page, name) => {
  await openSearch(page, name);
  await page.getByRole('option', { name: new RegExp(`^${name}(?![\\p{L}])`, 'u') }).first().click();
  await pause(page, 300);
};
/** A tool of the graph's head. */
const tool = (page, id) => page.locator(`[data-git-toolbar] [data-git-tool="${id}"]`);
/** What a tool of the graph's head shows besides its icon: its words, and every element but the icon. */
const marks = (page, id) =>
  tool(page, id).evaluate((el) => [
    el.textContent?.trim() ?? '',
    [...el.querySelectorAll('*')].filter((child) => !child.closest('svg')).length,
  ]);
const press = async (page, ...keys) => {
  for (const key of keys) {
    await page.keyboard.press(key);
    await pause(page, 120);
  }
};
function same(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}
/** The words of the first element at `selector`, its spaces as one. */
const words = async (page, selector) =>
  (await page.locator(selector).first().textContent())?.replace(/\s+/gu, ' ').trim();
/**
 * The repository's picker: at the start of the graph's head in Git, at the Changes head's end beside a
 * chat.
 */
const REPO = ':is([data-git-toolbar]:visible, aside[data-panel="changes"]) [data-git-repository="picker"]';
/** Picks a repository of the menu by its name; the pointer leaves the refs it closed over. */
const pick = async (page, name) => {
  await page.locator(REPO).first().click();
  await page.getByRole('menuitemradio', { name: new RegExp(`^${name}(\\s|$)`, 'u') }).click();
  // The picture has no pointer: it leaves the selector for the graph's empty foot.
  await page.mouse.move(900, 760);
  await pause(page, 500);
};
const row = (page, n) => page.locator('[data-git-rows] [data-git-row]').nth(n);
const fileRow = (page, where, name) =>
  page.locator(`[data-git-pane="${where}"] [data-file-row]`, { hasText: name }).first();
/** The menu of an element. */
const menuOf = async (page, locator) => {
  await locator.click({ button: 'right' });
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 200);
};
const choose = async (page, name) => {
  await page.getByRole('menuitem', { name, exact: true }).click();
  await pause(page, 400);
};
/** Find, opened by Ctrl+F from the first row: the graph's head is its row. */
const findOpen = async (page) => {
  await settled(page);
  await row(page, 0).click();
  await press(page, 'Control+KeyF');
  await page.locator('[data-find-bar]').waitFor();
  await pause(page, 300);
};
const FILTER_NAMES = { author: 'Author', date: 'Date', branch: 'Branch' };
/** A filter's word typed at the end of Find's field: its list opens at it. */
const wordList = async (page, id) => {
  const field = page.locator('input[data-find-text]');
  await field.click();
  await field.press('End');
  await page.keyboard.type(`${id}:`);
  const list = page.locator(`[data-find-list="${id}"]`);
  await list.waitFor();
  await pause(page, 250);
  return list;
};
/**
 * The menu of a filter of Find: its chip's where it is set; else Date's from `date:`'s Pick days,
 * and the list at its word for the others.
 */
const chipMenu = async (page, id) => {
  const chip = page.locator(`button[data-find-chip="${id}"]`);
  if ((await chip.count()) > 0) await chip.click();
  else if (id === 'date') await (await wordList(page, 'date')).locator('[data-pick-row][data-value="days"]').click();
  else return wordList(page, id);
  const menu = page.locator(`[data-find-menu="${id}"]`);
  await menu.waitFor();
  await pause(page, 250);
  return menu;
};
/** A row of a filter's list at its word picked: the word goes, a chip stands for it. */
const chipPick = async (page, id, value) => {
  const list = await wordList(page, id);
  await list.locator(`[data-pick-row][data-value="${value}"]`).click();
  await pause(page, 300);
};
/** What a filter's chip says: "Author: Kim"; its name while it has none. */
const chipLabel = async (page, id) => {
  const chip = page.locator(`button[data-find-chip="${id}"]`);
  return (await chip.count()) > 0 ? chip.getAttribute('aria-label') : FILTER_NAMES[id];
};
/** A day of the Date chip's calendar. */
const dayCell = (menu, year, month, date) =>
  menu.locator(`[data-day="${new Date(year, month - 1, date).getTime()}"]`);
/** What a date field holds, and what stands pale in it. */
const dateField = async (menu, side) => {
  const input = menu.locator(`input[data-find-${side}]`);
  return [await input.inputValue(), await input.getAttribute('placeholder')];
};
/** The months the calendar shows: "October 2026". */
const shownMonths = (menu) =>
  menu.locator('[data-calendar-month]').evaluateAll((all) => all.map((m) => m.dataset.calendarMonth));
/** The days on the band of a range, as their dates. */
const banded = (menu) =>
  menu
    .locator('.cell:is(.from, .in, .to, .one) [data-day]')
    .evaluateAll((all) => all.map((d) => new Date(Number(d.dataset.day)).toDateString().slice(4, 10)));
/** The element that has the focus, by what marks it. */
const focusedMark = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return '';
    if (el.hasAttribute('data-day')) return `day ${new Date(Number(el.getAttribute('data-day'))).getDate()}`;
    const marks = ['data-find-from', 'data-find-to', 'data-find-last-count'];
    return marks.find((a) => el.hasAttribute(a)) ?? el.tagName;
  });
/** "Check out a branch" from Search: the branches' list opens at the refs' filter. */
const checkOut = async (page) => {
  await ready(page);
  await openBranches(page);
};
/** The remotes' menu: a right click on a remote's name over its branches in Filters' Remote. */
const remotesMenu = async (page) => {
  await openRefs(page, 'remote');
  await menuOf(page, page.locator('[data-ref-remote]').first());
};
/** Add a remote from the Remote group's menu, once its lists are there. */
const addRemote = async (page) => {
  await remotesMenu(page);
  await choose(page, 'Add a remote');
  await page.locator('[data-remote-repo]').first().waitFor({ timeout: 5000 });
  await pause(page, 300);
};

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';
/** A failure, told at the pill or the node it failed on, or by the card where it has none on screen. */
const FAILED = ':is([data-git-card] [data-git-strip="failed"], [data-git-live-failure])';
const PANELS = 'ref,open:done,tabs:git=atlas+chat,panel:changes';
/** A scene of the Git tab. */
const tab = (flags, run = async () => {}) =>
  mock([TABS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await run(page, tools);
  });
/** A scene of the Git tab with its refs open, the head's Filters. */
const refsTab = (flags, run = async () => {}, group = 'local') =>
  tab(flags, async (page, tools) => {
    await ready(page);
    await openRefs(page, group);
    await run(page, tools);
  });
/** A scene of the Changes panel. */
const panel = (flags, run = async () => {}) =>
  mock([PANELS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-panel="changes"]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await run(page, tools);
  });

/** One scene per value: `git-fail-behind`. */
const each = (prefix, values, scene) =>
  Object.fromEntries(values.map((value) => [`${prefix}-${value}`, scene(value)]));

const FAILURES = [
  'authNeeded',
  'authDenied',
  'hostNotConnected',
  'sshDenied',
  'hostKeyUnknown',
  'hostKeyChanged',
  'repoNotFound',
  'hostUnreachable',
  'tlsFailed',
  'behind',
  'refusedByRemote',
  'staleLease',
  'indexLocked',
  'lockLeft',
  'configLocked',
  'noIdentity',
  'signFailed',
  'hookFailed',
  'checkedOutElsewhere',
  'emptyPick',
  'unrelated',
  'conflictsLeft',
  'longPath',
  'badPath',
  'lfsMissing',
  'notDownloaded',
  'diskFull',
  'readOnly',
  'damaged',
  'notTrusted',
  'timeout',
  'tooMuchOutput',
  'gone',
  'protected',
  'failed',
];
// `overwritten` and `resetHard` have scenes of their own, of the operations that ask them.
const NEEDS = [
  'programs',
  'forcePush',
  'pushTarget',
  'pushHost',
  'chooseRemote',
  'unmerged',
  'discard',
  'remoteDelete',
  'mergeParent',
  'markers',
];
const STATES = [
  'none',
  'foreign',
  'bare',
  'damaged',
  'nogit',
  'oldgit',
  'gone',
  'refused',
  'load',
  'unreadable',
];

export const scenes = {
  // ---- The reference ----
  ...ref('changes', { run: drafted('panel'), sizes: PANEL }),
  ...ref('ch1', { run: drafted('panel'), sizes: PANEL }),
  ...ref('chr', {
    flags: 'git-repos',
    run: drafted('panel', async (page) => {
      await page.locator(REPO).first().click();
      await page.locator('[role="menu"]').waitFor();
      // The pointer leaves the button, as in the picture.
      await page.mouse.move(700, 600);
      await pause(page, 400);
    }),
    sizes: {
      'the menu of repositories': { at: '[data-overlay="menu"]', w: 340, radius: 14, pad: '8px' },
      // Each its name alone; the last, infra, over what is wrong with it.
      'a row': { at: '[role="menuitemradio"]:not(:last-child)', w: 324, h: 30, radius: 6 },
      'a row with a problem': { at: '[role="menuitemradio"]:last-child', w: 324, h: 48, radius: 6 },
    },
  }),
  ...ref('git', { run: drafted('tab'), sizes: TAB }),
  ...ref('git1', { run: drafted('tab'), sizes: TAB }),
  ...ref('gits', {
    flags: 'git-repos',
    run: drafted('tab', async (page) => {
      await page.locator(REPO).first().click();
      await page.locator('[role="menu"]').waitFor();
      // The picture has no pointer: it leaves the chip, whose plate stays while its menu is open.
      await page.mouse.move(900, 760);
      await pause(page, 400);
    }),
    sizes: {
      ...TOOLBAR,
      'the menu of repositories': { at: '[data-overlay="menu"]', w: 340, radius: 14, pad: '8px' },
    },
  }),
  ...ref('gitr', {
    flags: 'git-repos',
    run: async (page) => {
      await settled(page);
      await pick(page, 'billing-sdk');
    },
    sizes: TAB,
  }),
  // A commit clicked: Commit details in the right column, its button lit.
  ...ref('gitc', {
    run: async (page) => {
      await settled(page);
      await row(page, 1).click();
      await page.locator('aside[data-panel="commit"] [data-git-details] [data-file-row]').first().waitFor();
      await pause(page, 300);
    },
    sizes: {
      ...TOOLBAR,
      ...COLUMNS,
      ...GRAPH,
      ...HEAD,
      'git-commits': { w: 392 },
      // The column's rows reach 8 px from its edges: their counts end on its line, 16 px in. A
      // commit's files are compact rows.
      'git-file': { w: 376, h: 28, pad: '0px' },
      ...LETTER,
      'a file’s counts': {
        at: '[data-measure="git-file"] .whitespace-nowrap',
        of: '[data-measure="git-file"]',
        right: 8,
      },
      // Who: the author's face beside two lines; then the facts, a section 6 px from the column's sides
      // with no box of its own, each fact a row of 30 2 px in, its icon on the column's 16 px line.
      'the author’s mark': { at: '[data-git-who] > [data-identity]', w: 32, h: 32 },
      'the facts': { at: '[data-git-facts]', w: 380, radius: 0, pad: '2px' },
      'a fact': { at: '[data-git-facts] [data-git-fact="hash"]', h: 30 },
      'a fact’s icon': { at: '[data-git-fact="hash"] [role="img"]', of: 'aside[data-panel="commit"]', x: 16 },
    },
  }),
  ...ref('gitd', {
    run: drafted('tab', async (page) => {
      await fileRow(page, 'tab', 'session.rs').locator('button').first().click();
      await page.locator('[data-git-diff] [data-diff]').first().waitFor();
      // The pointer leaves the row, whose Edit shows only under it.
      await page.mouse.move(800, 600);
      await pause(page, 300);
    }),
    // A file in the graph's place takes the whole island, the head of tools too.
    sizes: { 'the graph’s island': COLUMNS['the graph’s island'], ...PANEL },
  }),
  ...ref('gitst', {
    run: async (page) => {
      await settled(page);
      await page.locator('[data-git-pane="tab"]').getByRole('button', { name: 'Stage all', exact: true }).click();
      await pause(page, 300);
      const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
      await box.fill('Clamp terminal resize');
      await box.blur();
      await pause(page, 200);
    },
    sizes: TAB,
  }),
  ...ref('gite0', {
    flags: 'git-repos',
    run: async (page) => {
      await settled(page);
      await pick(page, 'docs-site');
    },
    // No changes: the head's ⋯ stays, off.
    sizes: {
      ...IDLE,
      ...HEAD,
      ...COLUMNS,
      ...GRAPH,
      ...COMMIT,
    },
  }),
  // Its message and the open menu of profiles are git-profiles.mjs's part.
  ...ref('gitm', { sizes: TAB }),
  ...ref('gitl', { flags: 'git-local', run: drafted('tab'), sizes: NAMED }),
  ...ref('git0', { flags: 'git-none', run: (page) => pause(page, 600) }),
  ...ref('gite', { flags: 'git-foreign', run: (page) => pause(page, 600) }),
  ...ref('gitw', { flags: 'git-load', run: (page) => pause(page, 600) }),

  // ---- The states that are not drawn ----
  ...each('git-state', STATES, (state) => tab(`git-${state}`)),
  ...each(
    'git-panel-state',
    STATES.filter((state) => state !== 'none'),
    (state) => panel(`git-${state}`),
  ),
  // Without any repository there is no Changes panel, nor its button.
  'git-panel-state-none': checked('git-panel-state-none', `${PANELS},git-none`, async (page) => {
    await page.locator('[data-panel-button="files"]').first().waitFor({ timeout: 10_000 });
    await pause(page, 700);
    if ((await page.locator('[data-panel-button="changes"], [data-panel="changes"]').count()) > 0)
      throw new Error('the Changes panel shows outside a repository');
  }),
  // A folder that is no repository but holds some in its subfolders has it, on the first of them,
  // its name a picker of the others.
  'git-panel-state-nested': checked('git-panel-state-nested', `${PANELS},git-nested`, async (page) => {
    await page.locator('aside[data-panel="changes"] [data-git-pane="panel"]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    same('its button', await page.locator('[data-panel-button="changes"]').count(), 1);
    same('the repository', (await page.locator(`${REPO} [data-git-repo-name]`).first().innerText()).trim(), 'core');
  }),
  'git-unborn': tab('git-unborn'),
  'git-detached': tab('git-detached'),
  // Behind and ahead: Pull and Push are their icons alone, no count, dot or mark over them.
  'git-behind': tab('git-behind', async (page) => {
    same('Pull, its icon alone', await marks(page, 'pull'), ['', 0]);
    same('Push, its icon alone', await marks(page, 'push'), ['', 0]);
    same('nothing marked due', await page.locator('[data-git-toolbar] [data-git-due]').count(), 0);
  }),
  'git-submodules': tab('git-submodules'),
  // While the merge waits no sync tool is filled, and Push waits too.
  'git-conflict': tab('git-conflict', async (page) => {
    same('Push waits', await tool(page, 'push').getAttribute('data-why'), '');
  }),
  'git-conflict-panel': panel('git-conflict'),
  'git-rebase': tab('git-rebase'),
  'git-rebase-panel': panel('git-rebase'),
  'git-graph-loading': tab('git-graph-load'),
  'git-graph-failed': tab('git-graph-failed'),
  // The first load of a connected host's list: its row with a spinner, or the scene fails.
  'git-prs-loading': refsTab(
    'git-prs:loading',
    async (page) => {
      await page.locator('[data-ref-row="prsLoading"]').waitFor({ timeout: 5000 });
    },
    'prs',
  ),
  'git-prs-error': refsTab('git-prs:error', undefined, 'prs'),
  'git-prs-none': refsTab('git-prs:none'),
  'git-prs-signin': refsTab('git-prs:signin', undefined, 'prs'),
  'git-prs-scope': refsTab(
    'git-prs:scope',
    async (page) => {
      await page.locator('[data-ref-row="prsSignIn"]').hover();
      await pause(page, 900);
    },
    'prs',
  ),
  // The row signs in to the host of the requests for the repository's profile.
  'git-prs-signin-click': refsTab(
    'git-prs:signin',
    async (page) => {
      await page.locator('[data-ref-row="prsSignIn"]').click();
      const dialog = page.locator('[role="dialog"]');
      await dialog.waitFor({ timeout: 5000 });
      await pause(page, 500);
      const text = await dialog.innerText();
      if (!/Sign in to GitHub/u.test(text)) throw new Error(`the dialog says ${text}`);
    },
    'prs',
  ),
  'git-clean-panel': panel('git-clean'),
  'git-local-panel': panel('git-local'),
  'git-worktree-panel': panel('git-worktree'),
  'git-unborn-panel': panel('git-unborn'),
  // A fetch turns the clouds of the pills it reads; the card says nothing of it.
  'git-running': tab('git-running', async (page) => {
    await tool(page, 'fetch').click();
    await page.locator('[data-ref-live="running"] [data-ref-places] [data-spinner]').first().waitFor({ timeout: 5000 });
    await pause(page, 300);
    same('no card', await page.locator('[data-git-card]').count(), 0);
  }),
  // What runs where no pill or node of it is on screen (HEAD's pill scrolled away) is a card in the
  // graph's corner (9 C): its phase as git prints it, its figure and bar, and Cancel at its corner.
  // Nothing above the graph moves.
  'git-push-running': tab('git-running,git-history', async (page) => {
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 400);
    const head = () => page.locator('[data-git-rows] [data-git-row]').first().boundingBox();
    const before = await head();
    await tool(page, 'push').click();
    const card = page.locator('[data-git-card] [data-git-strip="running"]');
    await card.waitFor({ timeout: 5000 });
    await pause(page, 300);
    same('the graph stays', (await head())?.y, before?.y);
    same('what it says', (await card.innerText()).split('\n'), [
      'Pushing to origin/main',
      'Resolving deltas',
      '87%',
    ]);
    same('its bar', await card.getByRole('progressbar').getAttribute('aria-valuenow'), '87');
    same('its corner', await card.getByRole('button', { name: 'Cancel' }).count(), 1);
    same('the strip is gone', await page.locator('[data-git-tab] > [data-git-strip]').count(), 0);
    // The card stands in the graph's bottom right corner, 14 px in, under the head's tools.
    const [middle, placed] = await Promise.all(
      ['[data-git-middle]', '[data-git-card]'].map((at) => page.locator(at).boundingBox()),
    );
    same(
      'in the corner',
      [middle.x + middle.width - placed.x - placed.width, middle.y + middle.height - placed.y - placed.height].map(Math.round),
      [14, 14],
    );
    // The rows end below it with room for it: scrolled to their end, the last one is above it.
    await page.setViewportSize({ width: 1440, height: 600 });
    await pause(page, 300);
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    const last = await page.locator('[data-git-rows] [data-git-row]').last().boundingBox();
    const over = await page.locator('[data-git-card]').boundingBox();
    same('the last row above the card', Boolean(last && over && last.y + last.height <= over.y), true);
  }),
  // A failure stays at HEAD's pill, with what can be done about it, until it is closed.
  'git-push-failed': tab('git-error:behind', async (page) => {
    await tool(page, 'push').click();
    const popup = page.locator('[data-git-live-failure]');
    await popup.waitFor({ timeout: 5000 });
    await pause(page, 300);
    same('its line', (await popup.getByRole('alert').innerText()).split('\n')[0], 'Pushing to origin/main failed');
    for (const name of ['Close', 'Pull', 'Show output'])
      same(name, await popup.getByRole('button', { name, exact: true }).count(), 1);
    same('no card', await page.locator('[data-git-card]').count(), 0);
  }),
  // A push that took its time and went well rings on HEAD's pill.
  'git-push-done': tab('git-slow', async (page) => {
    await tool(page, 'push').click();
    await page.locator('[data-git-names] [data-ref-live="running"]').waitFor({ timeout: 5000 });
    await page.locator('[data-git-names] [data-ref-live="done"]').waitFor({ timeout: 5000 });
    await pause(page, 200);
  }),
  // The Changes window has no Pull of its own: Pull from the command bar runs, and the window says so
  // at its top.
  // The panel's notice of what runs: its phase on a line of its own under it, as the card has it, so
  // that a phase that changes its length never moves what runs.
  'git-running-panel': panel('git-running,git-behind', async (page) => {
    await command(page, 'Pull');
    const notice = page.locator('aside[data-panel] [data-git-strip="running"]');
    await notice.waitFor({ timeout: 5000 });
    await pause(page, 300);
    const phase = notice.locator('[data-git-strip-phase]');
    same('the phase', ((await phase.textContent()) ?? '').trim(), 'Receiving objects, 45%');
    same(
      'under what runs',
      await phase.evaluate((el) => el.getBoundingClientRect().top >= el.previousElementSibling.getBoundingClientRect().bottom),
      true,
    );
  }),
  // A file of the panel opens beside the chat; the panel stays, with the row selected (2.1).
  'git-panel-file': panel('', async (page) => {
    const file = fileRow(page, 'panel', 'session.rs');
    await file.locator('button').first().click();
    await page
      .locator('[data-center-view="file"]:not([inert]), [data-center-view="preview"]:not([inert])')
      .first()
      .waitFor({ timeout: 5000 });
    await pause(page, 400);
    same('the panel', await page.locator('[data-panel="changes"]').count(), 1);
    same('the Git tab stays behind', await page.locator('[data-git-tab]:visible').count(), 0);
    same('the row', await file.getAttribute('aria-selected'), 'true');
  }),
  'git-amend': tab('git-clean', async (page) => {
    await page.locator('[data-git-pane="tab"] [data-split-more]').click();
    await page.getByRole('menuitemcheckbox', { name: /^Amend last commit/ }).click();
    await page.keyboard.press('Escape');
    await pause(page, 300);
  }),
  // The commit button's menu: what the button does (kept for the checkout), and the switches of one
  // commit. Nothing in it runs: the button says Commit and push, no hooks.
  ...Object.fromEntries(
    [
      ['git-commit-menu', ''],
      ['git-commit-menu-light', 'theme:light'],
    ].map(([name, look]) => [
      name,
      panel(
        look,
        drafted('panel', async (page) => {
          const more = page.locator('[data-git-pane="panel"] [data-split-more]');
          await more.click();
          await page.getByRole('menuitemradio', { name: /^Commit and push/ }).click();
          await more.click();
          await page.getByRole('menuitemcheckbox', { name: /^Skip hooks/ }).click();
          same('nothing ran', await page.locator('[data-git-strip]').count(), 0);
          await page.mouse.move(700, 300);
          await pause(page, 400);
        }),
      ),
    ]),
  ),
  // The core holds Undo back: the tool says why, and neither it nor Ctrl+Z runs anything.
  ...Object.fromEntries(
    [
      ['pushed', 'This commit is already pushed. Revert it instead.'],
      ['changed', 'Files changed since'],
    ].map(([off, why]) => [
      `git-undo-${off}`,
      tab(`git-undo-${off}`, async (page) => {
        await ready(page);
        const undo = tool(page, 'undo');
        same('Undo is off', await undo.getAttribute('aria-disabled'), 'true');
        same('its reason', await undo.getAttribute('aria-description'), why);
        const before = await row(page, 1).innerText();
        await row(page, 0).click();
        await press(page, 'Control+KeyZ');
        await pause(page, 400);
        same('nothing was undone', await row(page, 1).innerText(), before);
        same('nothing failed', await page.locator('[data-git-strip="failed"]').count(), 0);
        await undo.hover();
        await pause(page, 600);
      }),
    ]),
  ),
  // A tab that opens again shows the graph with the uncommitted changes selected (2.5).
  'git-reopen': tab('', async (page) => {
    const selected = () => page.locator('[data-git-rows] [aria-selected="true"]').getAttribute('data-git-row');
    await ready(page);
    await row(page, 2).click();
    await pause(page, 300);
    same('a commit', (await selected())?.length, 40);
    await press(page, 'Control+KeyW');
    await page.locator('[data-git-tab]').waitFor({ state: 'detached', timeout: 5000 });
    await press(page, 'Control+Shift+KeyG');
    await ready(page);
    await pause(page, 300);
    same('the uncommitted changes', await selected(), 'work');
    same('the graph', await page.locator('[data-git-rows]').count(), 1);
  }),
  'git-stash-details': refsTab('', async (page) => {
    await page.locator('[data-ref-row^="stash"]').click();
    await page.locator('[data-git-stash] [data-file-row]').first().waitFor();
    // The refs give way to what the row showed.
    await press(page, 'Escape');
    await pause(page, 300);
  }, 'stashes'),
  // A stash's actions in the column's head, after its title, worded as the graph's tools: Apply a
  // ghost, Pop the main button, then More actions, whose menu has Drop (red), Rename and the rest;
  // the same in Fog and in the narrowest window, where the graph's row picks the stash.
  ...Object.fromEntries(
    [
      ['git-stash-actions', ''],
      ['git-stash-actions-fog', 'theme:light'],
      ['git-stash-actions-narrow', 'narrow'],
    ].map(([name, flags]) => [
      name,
      tab(flags, async (page, { shot }) => {
        await page.locator('[data-git-stash-row]').first().click();
        await page.locator('[data-git-stash] [data-file-row]').first().waitFor();
        const head = page.locator('[data-git-column-head]');
        same('the title', (await head.locator('[data-cut-text]').first().innerText()).trim(), 'Stash');
        const acts = await head
          .locator('[data-git-stash-act], [data-git-column-more]')
          .evaluateAll((els) => els.map((el) => el.dataset.gitStashAct ?? 'more'));
        same('Apply, Pop, More actions', acts, ['apply', 'pop', 'more']);
        for (const act of ['apply', 'pop']) {
          const box = await head.locator(`[data-git-stash-act="${act}"]`).boundingBox();
          same(`${act} 32 high`, Math.round(box.height), 32);
        }
        same(
          'Pop the main button',
          await head.locator('[data-git-stash-act="pop"]').evaluate((el) => el.className.includes('bg-primary')),
          true,
        );
        same('none under the title', await page.locator('[data-git-stash] [data-git-stash-act]').count(), 0);
        await page.mouse.move(0, 450);
        await pause(page, 300);
        await shot(`${name}-1-rest`);
        await head.locator('[data-git-column-more]').click();
        const drop = page.getByRole('menuitem', { name: 'Drop', exact: true });
        await drop.waitFor();
        await drop.hover();
        await pause(page, 400);
        const [red, want] = await drop.evaluate((el) => {
          const probe = document.createElement('span');
          probe.style.color = 'var(--error-text)';
          document.body.append(probe);
          const error = getComputedStyle(probe).color;
          probe.remove();
          return [getComputedStyle(el).color, error];
        });
        same('Drop in red', red, want);
      }),
    ]),
  ),
  // The refs in the head's Filters: one panel under the tool, its left edge under the tool's, or its
  // right edge where it would pass the head's end, its find line and + across its top, the groups'
  // rail beside the local branches' list; in Dusk, in Fog and in the narrowest window, where the list is as
  // high as the window lets it and scrolls in itself.
  'git-refs-open': { ...refsTab(''), sizes: REFS },
  'git-refs-open-light': { ...refsTab('theme:light'), sizes: REFS },
  'git-refs-open-narrow': refsTab('narrow,git-refs-many', async (page) => {
    const [pop, filters, side, head] = await Promise.all(
      ['[data-git-refs-pop]', '[data-git-tool="filters"]', '[data-git-refs-side]', '[data-git-toolbar]'].map((s) =>
        page.locator(s).boundingBox(),
      ),
    );
    const start = filters.x + pop.width <= head.x + head.width;
    same(
      'an edge under the tool’s, inside the head',
      Math.round(start ? pop.x : pop.x + pop.width),
      Math.round(start ? filters.x : filters.x + filters.width),
    );
    same('the list inside the window', side.y + side.height <= 560 - 8, true);
    const scroller = page.locator('[data-git-refs] [data-menu-scroll]');
    same('it scrolls in itself', await scroller.evaluate((el) => el.scrollHeight > el.clientHeight), true);
  }),
  // Long lists of refs: a group's list beside its row draws its first rows, and more as its end comes
  // into sight; the keys draw the rows they go to.
  'git-refs-many': refsTab('git-refs-many', async (page) => {
    const count = (id) => page.locator(`[data-ref-rows="${id}"] [data-ref-row]`).count();
    same('Local at first', await count('local'), 40);
    await page.locator('[data-git-refs-side] [data-menu-scroll]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 400);
    same('Local after its end came near', await count('local'), 80);
    await openRefs(page, 'tags');
    await page.locator('[data-git-refs-side="tags"] [data-ref-row]').first().click();
    await press(page, 'End');
    same('Tags at the last one', await count('tags'), 401);
    same('the last tag is seen', await page.locator('[data-ref-row="tag v0.3.399"]').isVisible(), true);
    await page.getByText('More tags are not listed').waitFor();
    await pause(page, 300);
  }),
  // A long card of changes scrolls on its own while Staged stands under it, which stays in sight.
  'git-files-capped': tab('git-many', async (page) => {
    await ready(page);
    await fileRow(page, 'tab', 'part_0001.rs').getByRole('button', { name: 'Stage', exact: true }).click();
    await pause(page, 400);
    const pane = page.locator('[data-git-pane="tab"]');
    same('Changes scroll on their own', await pane.locator('[data-git-files="Changes"] [data-git-capped]').count(), 1);
    const staged = await pane.locator('[data-git-files="Staged"]').boundingBox();
    same('Staged in sight', staged !== null && staged.y + staged.height < 820, true);
    same('Changes draw what is seen', (await pane.locator('[data-git-files="Changes"] [data-file-row]').count()) < 40, true);
    // Scrolled to its end, the card draws its last rows.
    await pane.locator('[data-git-files="Changes"] [data-git-capped]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    same('the last change is drawn', await fileRow(page, 'tab', 'part_2999.rs').count(), 1);
    same('Changes still draw what is seen', (await pane.locator('[data-git-files="Changes"] [data-file-row]').count()) < 40, true);
  }),
  // The branch popup draws its first rows, and more as its end comes into sight.
  'git-branches-many': tab('git-refs-many', async (page, { shot }) => {
    await checkOut(page);
    const menu = page.locator('[data-git-branches]');
    await menu.locator('[data-pick-row]').first().waitFor();
    const rows = () => menu.locator('[data-pick-row]').count();
    // The four checked out last, then the first 40 of the rest.
    same('at first', await rows(), 4 + 40);
    // What scrolls in the list box: the row that makes a branch stands under it.
    const list = menu.locator('[role="listbox"] [data-pick-scroll]');
    await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 400);
    same('after its end came near', (await rows()) >= 80, true);
    // It stays where it was scrolled while it grows.
    same('still scrolled', (await list.evaluate((el) => el.scrollTop)) > 300, true);
    await shot('git-branches-many-1-more');
  }),
  'git-filter': refsTab('', async (page) => {
    await page.getByPlaceholder('Find a branch').fill('usage');
    await pause(page, 300);
  }),
  'git-filter-nothing': refsTab('', async (page) => {
    await page.getByPlaceholder('Find a branch').fill('no such ref');
    await pause(page, 300);
  }),
  // The edge of the right column moves, its head with it, and is kept.
  'git-resize': tab('', async (page) => {
    // The reference's window: the column as the content gives it is 392 px.
    await page.setViewportSize({ width: 1440, height: 900 });
    await ready(page);
    await pause(page, 300);
    const width = (selector) =>
      page.locator(selector).first().evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const edges = {
      column: page.getByRole('separator', { name: 'Width of the panel', exact: true }),
    };
    const drag = async (edge, dx) => {
      const box = await edges[edge].boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 8 });
      await page.mouse.up();
      await pause(page, 400);
    };
    await drag('column', -80);
    same('the column', await width('aside[data-panel]'), 472);
    same('the graph beside it', await width('[data-git-graph-island]'), 776 - 80);
    // An island has no line of its own: its head is as wide as it.
    same('the column’s head', await width('aside[data-panel] [data-measure="panel-header"]'), 472);
    const kept = await page.evaluate(() => {
      const layout = JSON.parse(localStorage.getItem('monolith.layout') ?? 'null');
      return [layout?.panes, layout?.panelWidth];
    });
    same('kept', kept[1], 472);
    // A double click puts an edge back where the window has it.
    await edges.column.dblclick();
    await pause(page, 400);
    same('the column put back', await width('aside[data-panel]'), 392);
    // A wide window gives the column a fifth of its content: 443 of the 2216 px at 2480, beside a
    // chat as beside Git.
    await page.setViewportSize({ width: 2480, height: 1484 });
    await pause(page, 400);
    same('the content at 2480', await width('[data-measure="main"]') + 8 + (await width('aside[data-panel]')), 2216);
    same('the column of a wide window', await width('aside[data-panel]'), 443);
    same('its head', await width('aside[data-panel] [data-measure="panel-header"]'), 443);
  }),
  // The edge between the two sides of a split diff moves and is kept; a double click puts it back.
  'git-diff-split-edge': tab('', async (page, { shot }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await ready(page);
    await fileRow(page, 'tab', 'session.rs').locator('button').first().click();
    await page.locator('[data-git-diff] [data-diff]').first().waitFor();
    await page.locator('[data-git-tab]').getByRole('radio', { name: 'Split', exact: true }).click();
    await page.locator('[data-git-diff-edge]').waitFor();
    await pause(page, 300);
    const old = () =>
      page
        .locator('[data-diff-half="old"]')
        .first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const half = await old();
    const box = await page.locator('[data-git-diff-edge]').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 120, y, { steps: 8 });
    await page.mouse.up();
    await pause(page, 400);
    const less = await old();
    same('the old side is less', Math.abs(half - 120 - less) <= 2, true);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('monolith.layout') ?? 'null')?.panes);
    same('kept', typeof kept?.diffSplit === 'number' && kept.diffSplit < 500, true);
    await shot('git-diff-split-edge-1-moved');
    await page.locator('[data-git-diff-edge]').dblclick();
    await pause(page, 400);
    same('the old side put back', await old(), half);
  }),
  // Find: the graph's head is its row, its filters chips in its field. Kim's commits of the last 7
  // days, only they shown (each run of the others one row, which shows Show under the pointer); the
  // search goes to the first of them, Enter from one to the next, the count says where.
  'git-find': tab('', async (page) => {
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await chipPick(page, 'date', '7');
    await page.locator('[data-find-only]').click();
    await pause(page, 600);
    same('kept', await page.locator('[data-git-rows] [data-git-row]:not([data-git-off])').count(), 5);
    same('the changes stay', await row(page, 0).textContent().then((t) => t.includes('Uncommitted')), true);
    same('the filters set', await page.locator('[data-find-chip][data-find-set]').count(), 2);
    same('at the first', (await page.locator('[data-find-count]').textContent()).trim(), '1 of 5');
    await page.locator('input[data-find-text]').click();
    await press(page, 'Enter');
    same('where', (await page.locator('[data-find-count]').textContent()).trim(), '2 of 5');
    same(
      'the second of them',
      await page.locator('[aria-selected="true"] [data-git-subject]').textContent(),
      'Commit box keeps the draft',
    );
    same('the tools out of sight', await page.locator('[data-git-toolbar] [data-git-tool]:visible').count(), 0);
    // The list under the empty field goes first.
    await press(page, 'Escape');
    same('Find stays', await page.locator('[data-find-bar]').count(), 1);
    await page.locator('[data-git-gap]').nth(1).hover();
    await pause(page, 200);
  }),
  // Opened: the field from the head's one edge to the other, under it what narrows (Author, Date,
  // Branch with their words, Only matches); no chip, no count yet, the steps off.
  'git-find-empty': tab('', async (page) => {
    await findOpen(page);
    same('the field has the focus', await page.evaluate(() => document.activeElement?.hasAttribute('data-find-text')), true);
    same('no count', (await page.locator('[data-find-count]').textContent()).trim(), '');
    same('the steps off', await page.locator('[data-find-steps] button:disabled').count(), 2);
    same('no chip', await page.locator('[data-find-chip]').count(), 0);
    same(
      'what narrows',
      await page.locator('[data-find-list="hint"] [data-pick-row]').evaluateAll((all) => all.map((r) => r.dataset.value)),
      ['author', 'date', 'branch', 'only'],
    );
  }),
  // Words nothing has: the count says so in red, the field's words too; the steps off.
  'git-find-none': tab('', async (page) => {
    await findOpen(page);
    await page.keyboard.type('zzzz');
    await pause(page, 700);
    same('no matches', (await page.locator('[data-find-count]').textContent()).trim(), 'No matches');
    same('the steps off', await page.locator('[data-find-steps] button:disabled').count(), 2);
    same('invalid', await page.locator('input[data-find-text]').getAttribute('aria-invalid'), 'true');
  }),
  // A word in the messages: the commits that have it, the word marked, the first of them selected;
  // Enter to the next.
  'git-find-text': tab('', async (page) => {
    await findOpen(page);
    await page.keyboard.type('resize');
    await pause(page, 700);
    same('marked', await page.locator('[data-git-subject] mark').count(), 2);
    same('kept', await page.locator('[data-git-row]:not([data-git-off]):not([data-git-stash-row])').count(), 2);
    // The stash between them is not kept with them: its words are not what was found, nor counted.
    same('the stash between them', await page.locator('[data-git-row][data-git-stash-row]:not([data-git-off])').count(), 0);
    same('how many', (await page.locator('[data-find-count]').textContent()).trim(), '1 of 2');
    await press(page, 'Enter');
    same('where', (await page.locator('[data-find-count]').textContent()).trim(), '2 of 2');
  }),
  // The rows Find does not keep lose their colour, not their density: their lines and nodes one solid
  // grey, nothing see-through, their words the disabled ones; the kept ones as ever. Kim's commits,
  // the others' rows between them (one chosen, kept, then one grey); then today's, the older ones at
  // the foot grey.
  'git-find-grey': tab('', async (page, tools) => {
    await findOpen(page);
    // What would be see-through: a row's columns, its lines and its node.
    const faint = () =>
      page.locator('[data-git-rows] [data-git-row]').evaluateAll((rows) =>
        rows
          .flatMap((r) => [...r.children, ...r.querySelectorAll('[data-git-lanes] path, [data-git-node]')])
          .filter((el) => getComputedStyle(el).opacity !== '1').length,
      );
    /** The grey rows' nodes and grey lines that are drawn in something else than the grey. */
    const notGrey = () =>
      page.locator('[data-git-rows] [data-git-row][data-git-off]').evaluateAll((rows) => {
        // Under forced colours the system's grey stands for it.
        if (matchMedia('(forced-colors: active)').matches) return 0;
        const grey = getComputedStyle(document.documentElement).getPropertyValue('--lane-off').trim();
        const probe = document.createElement('i');
        probe.style.color = grey;
        document.body.append(probe);
        const want = getComputedStyle(probe).color;
        probe.remove();
        return rows
          .flatMap((r) => [...r.querySelectorAll('[data-git-node], [data-git-lanes] path[data-git-tone="off"]')])
          .filter((el) => {
            const style = getComputedStyle(el);
            return (el.tagName === 'path' || el.tagName === 'circle' ? style.stroke : style.borderTopColor) !== want;
          }).length;
      });
    const off = () => page.locator('[data-git-rows] [data-git-row][data-git-off]').count();
    await chipPick(page, 'author', 'k.kim@work.example');
    await pause(page, 400);
    const kept = page.locator('[data-git-rows] [data-git-row]:not([data-git-off])');
    same('kept', (await kept.count()) > 0, true);
    same('grey', (await off()) > 0, true);
    same('nothing see-through', await faint(), 0);
    same('one grey', await notGrey(), 0);
    await kept.nth(1).click();
    await pause(page, 300);
    await tools.shot('git-find-grey-1-author');
    await page.locator('[data-git-rows] [data-git-row][data-git-off]').nth(2).click();
    await page.mouse.move(5, 5);
    await pause(page, 300);
    await tools.shot('git-find-grey-2-chosen-grey');
    await page.locator('[data-find-chip-clear="author"]').click();
    await chipPick(page, 'date', 'today');
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 400);
    same('the older ones grey', (await off()) > 0, true);
    same('nothing see-through at the foot', await faint(), 0);
  }),
  // The lists of the filters: `author:` opens the authors at the word, with their counts, the word
  // gone once one is picked; the chip's menu then has them with a field of their own, the chosen one
  // checked. Date with the whole history, Branch found by typing (Solo).
  'git-find-author': tab('', async (page, tools) => {
    await findOpen(page);
    const list = await chipMenu(page, 'author');
    same('Me under them', await list.locator('[data-find-me-line]').count(), 1);
    await tools.shot('git-find-author-1-list');
    await list.locator('[data-pick-row][data-value="k.kim@work.example"]').click();
    await pause(page, 500);
    same('the word gone', await page.locator('input[data-find-text]').inputValue(), '');
    same('the chip', await chipLabel(page, 'author'), 'Author: Kim');
    const menu = await chipMenu(page, 'author');
    same('checked', await menu.locator('[data-pick-row][aria-checked="true"]').count(), 1);
    same('its own field', await menu.locator('input').count(), 1);
    // The line over Me meets the panel's border at both ends, as a menu's line does (under glass the
    // inner side of the rim, the panel's 1 px ring inside its box), and the list does not scroll
    // sideways for it.
    const ends = await menu.evaluate((panel) => {
      const line = panel.querySelector('[data-find-me-line]')?.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const list = panel.querySelector('[data-find-authors-list]');
      const edge = parseFloat(getComputedStyle(panel).borderLeftWidth) || 1;
      return line && list
        ? [line.left - box.left - edge, box.right - edge - line.right, list.scrollWidth - list.clientWidth]
        : null;
    });
    same('the line short of the edges, and the list wider', ends, [0, 0, 0]);
  }),
  // The Date chip over a long history: From and To to type a date in, two months of the app's own
  // calendar (a day without commits paler, today ringed, the days after it off), and Rolling.
  // Opened with nothing chosen, the focus in From.
  'git-find-date-open': tab('git-history', async (page) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    same('the focus', await focusedMark(page), 'data-find-from');
    same('two months, the second this one', await shownMonths(menu), ['October 2026', 'November 2026']);
    same('the fields', [await dateField(menu, 'from'), await dateField(menu, 'to')], [
      ['', 'Pick the first day'],
      ['', 'Pick the last day'],
    ]);
    same('no browser calendar', await page.locator('input[type="date"]').count(), 0);
    same('days without commits', await menu.locator('.num.faint').count(), 22);
    same('today', await menu.locator('[aria-current="date"]').textContent().then((t) => t.trim()), '24');
    same('after today, off', await menu.locator('[data-day]:disabled').count(), 6);
    const rolling = menu.locator('[data-find-rolling] [data-pick-row]');
    same('Rolling', await rolling.evaluateAll((all) => all.map((r) => r.dataset.value)), [
      'today',
      'yesterday',
      '7',
      '30',
      'year',
      'tag',
    ]);
    same('nothing rolls yet', await menu.locator('[data-find-rolling] svg.lucide-check').count(), 0);
  }),
  // A range in two clicks: the first is From, the focus goes to To; under the pointer the band runs
  // lighter across both months to the day it is at, which To shows pale. The filter is the same.
  'git-find-date-picking': tab('git-history', async (page) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await dayCell(menu, 2026, 10, 26).click();
    await pause(page, 200);
    same('From', await dateField(menu, 'from'), ['Oct 26, 2026', 'Pick the first day']);
    same('the focus', await focusedMark(page), 'data-find-to');
    same('the filter waits', await chipLabel(page, 'date'), 'Date');
    await dayCell(menu, 2026, 11, 13).hover();
    await pause(page, 200);
    same('To, pale', await dateField(menu, 'to'), ['', 'Nov 13, 2026']);
    same('the band', (await banded(menu)).length, 19);
    same('lighter', await menu.locator('.cell.lighter').count() > 0, true);
    same('the end it would be', await menu.locator('.num.dashed').count(), 1);
  }),
  // The second click: the range is set, the graph and the chip follow at once; the menu stays.
  'git-find-between': tab('git-history', async (page) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await dayCell(menu, 2026, 10, 26).click();
    await dayCell(menu, 2026, 11, 13).click();
    await pause(page, 600);
    same('the chip', await chipLabel(page, 'date'), 'Date: Oct 26 – Nov 13');
    same('the fields', [await dateField(menu, 'from'), await dateField(menu, 'to')].map(([v]) => v), [
      'Oct 26, 2026',
      'Nov 13, 2026',
    ]);
    same('the ends', await menu.locator('.num.edge').count(), 2);
    same('still open', await menu.isVisible(), true);
    same(
      'the recent ones grey',
      (await page.locator('[data-git-rows] [data-git-row][data-git-off]').count()) > 5,
      true,
    );
    // A third day starts another range.
    await dayCell(menu, 2026, 11, 2).click();
    await pause(page, 200);
    same('another one waits', await dateField(menu, 'to'), ['', 'Pick the last day']);
    same('the filter as it was', await chipLabel(page, 'date'), 'Date: Oct 26 – Nov 13');
    await dayCell(menu, 2026, 11, 2).click();
    await pause(page, 400);
    same('one day', await chipLabel(page, 'date'), 'Date: Nov 2');
    await dayCell(menu, 2026, 11, 9).click();
    await dayCell(menu, 2026, 11, 20).click();
    await pause(page, 400);
    same('in one month', await chipLabel(page, 'date'), 'Date: Nov 9 – 20');
    await press(page, 'Escape');
    same('closed', await menu.isVisible(), false);
    await page.locator('button[data-find-chip="date"]').click();
    await pause(page, 300);
    await dayCell(menu, 2026, 10, 26).click();
    await dayCell(menu, 2026, 11, 13).click();
    await pause(page, 600);
  }),
  // Rolling: a time that moves with today. Last 7 days closes the menu; open again it is ticked,
  // its days on the band up to today, From pale, To "Today".
  'git-find-date': tab('git-history', async (page) => {
    await findOpen(page);
    await chipPick(page, 'date', '7');
    same('the chip', await chipLabel(page, 'date'), 'Date: 7 days');
    const menu = await chipMenu(page, 'date');
    same('ticked', await menu.locator('[data-pick-row][data-value="7"] svg.lucide-check').count(), 1);
    same('the fields', [await dateField(menu, 'from'), await dateField(menu, 'to')], [
      ['', 'Nov 18, 2026'],
      ['', 'Today'],
    ]);
    same('the band', (await banded(menu)).length, 7);
  }),
  // A period of the long history: the rows inside it as ever, those above and below it grey, solid,
  // nothing see-through; a line that leaves it turns grey over one row. A commit chosen inside it,
  // one hovered, then one chosen outside it.
  'git-find-period': tab('git-history', async (page, tools) => {
    await findOpen(page);
    await chipPick(page, 'date', '7');
    await pause(page, 400);
    const rows = page.locator('[data-git-rows] [data-git-row]');
    same('the changes grey above it', await row(page, 0).getAttribute('data-git-off'), '');
    // Down to its end: its last rows and the grey ones under it in view.
    await page.locator('[data-git-rows]').evaluate(async (el) => {
      for (let i = 0; i < 60; i++) {
        const all = [...el.querySelectorAll('[data-git-row]')];
        const end = all.findLastIndex((r) => !r.hasAttribute('data-git-off'));
        if (end >= 0 && end < all.length - 3) {
          el.scrollTop = all[end].offsetTop + all[end].parentElement.offsetTop - el.clientHeight / 2;
          return;
        }
        el.scrollTop += 160;
        await new Promise((done) => setTimeout(done, 60));
      }
    });
    await pause(page, 400);
    const kept = await rows.evaluateAll((all) => all.map((r) => !r.hasAttribute('data-git-off')));
    const first = kept.indexOf(true);
    const last = kept.lastIndexOf(true);
    same('a period kept', first >= 0 && last > first + 4, true);
    same('one run, no gaps in it', kept.slice(first, last + 1).every(Boolean), true);
    same(
      'nothing see-through',
      await rows.evaluateAll(
        (all) =>
          all
            .flatMap((r) => [...r.children, ...r.querySelectorAll('[data-git-lanes] path, [data-git-node]')])
            .filter((el) => getComputedStyle(el).opacity !== '1').length,
      ),
      0,
    );
    // Its lines out of it turn grey in the row under it, along their stroke.
    const below = await rows.nth(last + 1).evaluate((r) =>
      [...r.querySelectorAll('[data-git-lanes] path')].map((p) => p.getAttribute('data-git-tone') ?? 'on'),
    );
    same('a line leaving it turns grey', below.includes('fade'), true);
    await rows.nth(last - 2).click();
    await page.mouse.move(5, 5);
    await pause(page, 300);
    same('chosen, kept', await page.locator('[data-git-row]:not([data-git-off])[aria-selected="true"]').count(), 1);
    await tools.shot('git-find-period-1-chosen');
    // Another row under the pointer: the chosen one is not taken for it. Sampled above the pills
    // and the words, in the names' column.
    await rows.nth(last - 4).hover();
    await pause(page, 300);
    const at = async (n, x) => {
      const box = await rows.nth(n).boundingBox();
      if (!box) throw new Error(`no row ${n}`);
      return pixel(page, box.x + x, box.y + 3);
    };
    const apart = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0);
    const [rest, chosen, hovered] = [await at(last - 3, 24), await at(last - 2, 24), await at(last - 4, 24)];
    same('a hovered row', apart(hovered, rest) > 0, true);
    same('the chosen one apart from it', apart(chosen, hovered) > 0 && apart(chosen, rest) > 0, true);
    await tools.shot('git-find-period-2-hovered');
    await rows.nth(last + 1).click();
    await page.mouse.move(5, 5);
    await pause(page, 300);
    same('chosen under it', await page.locator('[data-git-row][data-git-off][aria-selected="true"]').count(), 1);
    await tools.shot('git-find-period-3-chosen-grey');
  }),
  // Its own Last [n] [unit]: 2 weeks, then ↑ in the number; the chip names it.
  'git-find-date-rolling': tab('git-history', async (page, tools) => {
    await findOpen(page);
    let menu = await chipMenu(page, 'date');
    await menu.locator('[data-find-last-set]').click();
    await pause(page, 400);
    same('the chip', await chipLabel(page, 'date'), 'Date: 2 weeks');
    same('closed', await menu.isVisible(), false);
    menu = await chipMenu(page, 'date');
    same('ticked', await menu.locator('[data-find-last] svg.lucide-check').count(), 1);
    same('the fields', [await dateField(menu, 'from'), await dateField(menu, 'to')], [
      ['', 'Nov 11, 2026'],
      ['', 'Today'],
    ]);
    same('the band', (await banded(menu)).length, 14);
    await tools.shot('git-find-date-rolling-1-weeks');
    await menu.locator('input[data-find-last-count]').click();
    await press(page, 'ArrowUp');
    same('more', await chipLabel(page, 'date'), 'Date: 3 weeks');
    await menu.locator('[data-find-last-span]').click();
    await page.getByRole('menuitemradio', { name: 'months' }).click();
    await pause(page, 400);
    same('months', await chipLabel(page, 'date'), 'Date: 3 months');
    same('the menu stays', await menu.isVisible(), true);
    await menu.locator('input[data-find-last-count]').fill('18');
    await pause(page, 400);
    same('a year and a half', await chipLabel(page, 'date'), 'Date: 18 months');
  }),
  // A typed date: the months jump to it, Enter sets it and goes to To; there the range is set.
  'git-find-date-typed': tab('git-history', async (page, tools) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await page.keyboard.type('jun 2 2025');
    await pause(page, 300);
    same('June 2025 in sight', await shownMonths(menu), ['June 2025', 'July 2025']);
    await tools.shot('git-find-date-typed-1-from');
    await press(page, 'Enter');
    same('to To', await focusedMark(page), 'data-find-to');
    same('From', await dateField(menu, 'from'), ['Jun 2, 2025', 'Pick the first day']);
    same('the filter waits', await chipLabel(page, 'date'), 'Date');
    await page.keyboard.type('7/18/2025');
    await press(page, 'Enter');
    await pause(page, 400);
    same('the chip', await chipLabel(page, 'date'), 'Date: Jun 2 – Jul 18, 2025');
    same('the band', (await banded(menu)).length, 47);
  }),
  // What is no date says so, red; nothing changes. One after today neither.
  'git-find-date-invalid': tab('git-history', async (page, tools) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await page.keyboard.type('feb 31');
    await press(page, 'Enter');
    const why = async () => (await menu.locator('[data-find-wrong]').textContent()).trim();
    same('invalid', await menu.locator('input[data-find-from]').getAttribute('aria-invalid'), 'true');
    same('it says why', (await why()).startsWith('Not a date'), true);
    same('the focus stays', await focusedMark(page), 'data-find-from');
    same('nothing set', await chipLabel(page, 'date'), 'Date');
    await tools.shot('git-find-date-invalid-1-not-a-date');
    await menu.locator('input[data-find-from]').fill('');
    await page.keyboard.type('dec 3 2026');
    await press(page, 'Enter');
    same('after today', await why(), 'Dec 3, 2026 is after today');
  }),
  // The keys alone: ↓ into the days, the arrows, Enter twice; Tab to Rolling, ↓ and Enter.
  'git-find-date-keys': tab('git-history', async (page) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await press(page, 'ArrowDown');
    same('into the days, at today', await focusedMark(page), 'day 24');
    await press(page, 'ArrowUp', 'ArrowLeft', 'Enter');
    same('From', await dateField(menu, 'from'), ['Nov 16, 2026', 'Pick the first day']);
    await press(page, 'Home', 'Enter');
    same('a range back to its Sunday', await chipLabel(page, 'date'), 'Date: Nov 15 – 16');
    await press(page, 'PageUp');
    same('a month back', await focusedMark(page), 'day 15');
    same('October in sight', (await shownMonths(menu))[0], 'October 2026');
    await press(page, 'Shift+PageUp');
    same('a year back', await shownMonths(menu), ['October 2025', 'November 2025']);
    await press(page, 'Tab');
    await press(page, 'ArrowDown', 'ArrowDown', 'Enter');
    await pause(page, 300);
    same('Yesterday', await chipLabel(page, 'date'), 'Date: Yesterday');
    same('closed', await menu.isVisible(), false);
  }),
  // A month's title opens its year's months, their title the years; a month picked shows there.
  'git-find-date-months': tab('git-history', async (page, tools) => {
    await findOpen(page);
    const menu = await chipMenu(page, 'date');
    await menu.locator('[data-calendar-month="October 2026"] [data-calendar-title]').click();
    await pause(page, 200);
    const open = menu.locator('[data-calendar-cell]:not(:disabled)');
    same('the months of 2026', await menu.locator('[data-calendar-months="2026"] [data-calendar-cell]').count(), 12);
    same('December not yet', await menu.locator('[data-calendar-cell="11"]').isDisabled(), true);
    await tools.shot('git-find-date-months-1-year');
    await menu.locator('[data-calendar-title]').click();
    await pause(page, 200);
    same('the years from the first', await open.allTextContents(), [
      '2024',
      '2025',
      '2026',
    ]);
    await menu.locator('[data-calendar-cell]', { hasText: '2025' }).click();
    await menu.locator('[data-calendar-cell="5"]').click();
    await pause(page, 200);
    same('June 2025 where October was', await shownMonths(menu), ['June 2025', 'July 2025']);
    // Esc in the months goes back to the days; the menu stays.
    await menu.locator('[data-calendar-month="July 2025"] [data-calendar-title]').click();
    await press(page, 'Escape');
    same('the days again', await shownMonths(menu), ['June 2025', 'July 2025']);
    same('still open', await menu.isVisible(), true);
  }),
  // The window's least size: Date's chip stands while its menu is open, which stays inside the
  // window, 6 under the head's line.
  'git-find-date-narrow': tab('git-history', async (page, tools) => {
    await tools.resize(900, 560);
    await pause(page, 400);
    // From the keys: a click on a row would open the right column, which floats here.
    await settled(page);
    await page.locator('[data-git-rows]').focus();
    await press(page, 'Control+KeyF');
    await page.locator('[data-find-bar]').waitFor();
    await pause(page, 300);
    const menu = await chipMenu(page, 'date');
    const box = await menu.boundingBox();
    const head = await page.locator('[data-git-toolbar]').boundingBox();
    same('inside the window', box.x >= 8 && box.x + box.width <= 892 && box.y + box.height <= 552, true);
    same('6 under the head', Math.abs(box.y - (head.y + head.height) - 6) <= 1, true);
    same('its chip while it is open', await page.locator('button[data-find-chip="date"]').count(), 1);
  }),
  'git-find-branch': tab('', async (page) => {
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    const menu = await chipMenu(page, 'branch');
    await page.keyboard.type('task/');
    await pause(page, 200);
    same('remote ones too', (await menu.locator('[data-pick-row][data-value^="remote "]').count()) > 0, true);
    await menu.locator('[data-pick-row][data-value="local task/git-hunks"]').click();
    await pause(page, 500);
    same('the chip', await chipLabel(page, 'branch'), 'Branch: task/git-hunks');
    same('the word gone', await page.locator('input[data-find-text]').inputValue(), '');
    same(
      'the graph at its tip',
      await page.locator('[data-git-row][aria-selected="true"] [data-git-subject]').textContent(),
      'Stage by hunk in the Git panel',
    );
  }),
  // The head is Find's row: one field from its one edge to the other, as high as the tools and on
  // the same line under them; the magnifier, the chips (22, on the controls' middle), the words, the
  // count, Aa and .*, a hairline, ↑ ↓, Only matches and ×, the last in the head's corner (6 from its
  // end as from its top). Where the head is narrow (the right column open in the smallest window) the
  // chips fold into one with their number in the magnifier's place, and Aa, .* and Only matches are
  // rows of its list; the words keep some room. It keeps its height as it types.
  'git-find-row': tab('', async (page, tools) => {
    const boxes = () =>
      page.evaluate(() => {
        const box = (el) => {
          const r = el?.getBoundingClientRect();
          return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : null;
        };
        const one = (selector) => box(document.querySelector(selector));
        return {
          head: one('[data-git-toolbar]'),
          bar: one('[data-find-bar]'),
          heads: one('[data-git-graph-head]'),
          field: one('[data-find-bar] input[data-find-text]'),
          chips: [...document.querySelectorAll('[data-find-bar] [data-chip-frame], [data-find-folded]')].map(box),
          previous: one('[data-find-previous]'),
          close: one('[data-find-close]'),
          toggle: one('[data-find-bar] [data-find-toggle="regex"]'),
          only: one('[data-find-only]'),
        };
      });
    const near = (a, b) => Math.abs(a - b) <= 1;
    const middle = (b) => (b.top + b.bottom) / 2;
    const holds = (b, where) => {
      same(`${where}, the head as high as ever`, Math.round(b.head.height), 44);
      same(`${where}, from edge to edge`, [b.bar.left - b.head.left, b.head.right - b.bar.right].map(Math.round), [6, 6]);
      same(`${where}, × in the head's corner`, [b.head.right - b.close.right, b.close.top - b.head.top].map(Math.round), [6, 6]);
      same(`${where}, the tools' height`, [b.previous, b.close].map((c) => Math.round(c.height)), [32, 32]);
      same(`${where}, one line`, [b.previous, b.close, b.field, ...b.chips].every((c) => near(middle(c), middle(b.head))), true);
      same(`${where}, the chips 22`, b.chips.every((c) => Math.round(c.height) === 22), true);
      same(`${where}, the heads under it where they were`, near(b.heads.top, b.head.bottom), true);
    };
    await tools.resize(1600, 900);
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await chipPick(page, 'date', '7');
    await page.locator('input[data-find-text]').click();
    await press(page, 'Enter', 'Escape');
    same('the count', (await page.locator('[data-find-count]').textContent()).trim(), '2 of 5');
    let b = await boxes();
    holds(b, 'wide');
    same('wide, two chips', b.chips.length, 2);
    same('wide, Aa and .* and Only matches', [b.toggle !== null, b.only !== null], [true, true]);
    await page.mouse.move(5, 5);
    await tools.shot('git-find-row-1-wide');
    await tools.resize(1280, 820);
    await pause(page, 500);
    holds(await boxes(), '1280');
    await tools.shot('git-find-row-2-1280');
    // The smallest window with the right column open: the graph at its least beside it.
    await tools.resize(900, 560);
    await pause(page, 400);
    await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    b = await boxes();
    holds(b, 'narrow');
    same('narrow, one chip with their number', [b.chips.length, (await page.locator('[data-find-folded]').textContent()).trim()], [1, '2']);
    same('narrow, no Aa, .* nor Only matches in it', [b.toggle, b.only], [null, null]);
    same('narrow, room for the words', b.field.width >= 40, true);
    await tools.shot('git-find-row-3-narrow');
    await page.locator('[data-find-folded]').click();
    await pause(page, 300);
    same(
      'narrow, they are rows of its list',
      await page.locator('[data-find-list="hint"] [data-pick-row]').evaluateAll((all) => all.map((r) => r.dataset.value)),
      ['author', 'date', 'branch', 'case', 'regex', 'only', 'clear'],
    );
    await tools.shot('git-find-row-4-narrow-list');
    await press(page, 'Escape');
    const before = b.head.height;
    await page.locator('input[data-find-text]').click();
    await page.keyboard.type('r');
    await pause(page, 400);
    b = await boxes();
    same('narrow, as high as it types', near(b.head.height, before), true);
  }),
  // The filters' words in the field: `author:` opens the authors at the word, what follows finds
  // one, Enter picks it, the word goes and a chip stands for it; a word left in the field is not
  // looked for.
  'git-find-words': tab('', async (page, tools) => {
    await findOpen(page);
    await page.keyboard.type('draft author:ki');
    await pause(page, 600);
    const list = page.locator('[data-find-list="author"]');
    same('the authors at the word', await list.locator('[data-pick-row]').first().getAttribute('data-value'), 'k.kim@work.example');
    const field = await page.locator('input[data-find-text]').boundingBox();
    const panel = await list.boundingBox();
    same('at the word, not the field’s start', panel.x > field.x + 16, true);
    await tools.shot('git-find-words-1-author');
    await press(page, 'Enter');
    await pause(page, 600);
    same('the word gone', await page.locator('input[data-find-text]').inputValue(), 'draft ');
    same('the chip', await chipLabel(page, 'author'), 'Author: Kim');
    const count = (await page.locator('[data-find-count]').textContent()).trim();
    same('Kim’s with the word', count.endsWith(' of 1'), true);
    await page.keyboard.type('date:');
    await pause(page, 300);
    same('the times', await page.locator('[data-find-list="date"] [data-pick-row]').count() > 5, true);
    await tools.shot('git-find-words-2-date');
    await press(page, 'Escape');
    await pause(page, 600);
    same('a word left is not looked for', (await page.locator('[data-find-count]').textContent()).trim(), count);
    await page.mouse.move(5, 5);
    await tools.shot('git-find-words-3-chip');
  }),
  // The toolbar's Find, its icon alone with no count, opens the row in the head; the tools step aside
  // and come back where they were as Esc closes it.
  'git-find-tool': tab('', async (page, tools) => {
    const place = async () => {
      const b = await tool(page, 'find').boundingBox();
      return [b.x + b.width, b.y, b.height].map((n) => Math.round(n));
    };
    await settled(page);
    const before = await place();
    same('its name', await tool(page, 'find').getAttribute('aria-label'), 'Find');
    same('no count', await marks(page, 'find'), ['', 0]);
    await tool(page, 'find').click();
    await page.locator('[data-find-bar]').waitFor();
    same('the tools out of sight', await page.locator('[data-git-toolbar] [data-git-tool]:visible').count(), 0);
    await tools.shot('git-find-tool-1-open');
    await press(page, 'Escape', 'Escape');
    same('back', await place(), before);
  }),
  // Clear filters (the narrow list's): every filter goes, Find stays; ×: Find goes with them.
  'git-find-cleared': tab('', async (page, tools) => {
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await chipPick(page, 'date', '7');
    await page.locator('[data-find-chip-clear="date"]').click();
    await page.locator('[data-find-chip-clear="author"]').click();
    await pause(page, 400);
    same('no filter set', await page.locator('[data-find-chip][data-find-set]').count(), 0);
    same('still open', await page.locator('[data-find-bar]').count(), 1);
    same('nothing grey', await page.locator('[data-git-off]').count(), 0);
  }),
  'git-find-closed': tab('', async (page) => {
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await page.locator('[data-find-close]').click();
    await pause(page, 400);
    same('closed', await page.locator('[data-find-bar]').count(), 0);
    same('nothing grey', await page.locator('[data-git-off]').count(), 0);
    same('the tool', await tool(page, 'find').getAttribute('aria-label'), 'Find');
  }),
  // Only matches: only Kim's commits and the uncommitted changes; a run's click shows it, grey.
  'git-filter-hide': tab('', async (page) => {
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await page.locator('[data-find-only]').click();
    await pause(page, 500);
    same('kept', await page.locator('[data-git-rows] [data-git-row]:not([data-git-off])').count(), 5);
    same('runs', await page.locator('[data-git-gap]').count(), 4);
    same('older', await page.locator('[data-git-hidden-older]').count(), 1);
    await page.locator('[data-git-gap]').first().click();
    await pause(page, 400);
    same('runs left', await page.locator('[data-git-gap]').count(), 3);
  }),
  // A commit's menu filters nothing: its author and its day are Filters' (Find), and its author's row.
  'git-find-menu': tab('', async (page) => {
    await settled(page);
    await menuOf(page, page.locator('[data-git-row]', { hasText: 'Portability audit and plan' }));
    same('no filters', await page.getByRole('menuitem', { name: /^Filter/u }).count(), 0);
  }),
  'git-find-refs': refsTab('', async (page) => {
    await page.locator('[data-git-refs-head] input').fill('resize');
    await page.locator('[data-find-search-commits]').waitFor();
    await pause(page, 200);
  }),
  'git-find-refs-chosen': refsTab('', async (page) => {
    await page.locator('[data-git-refs-head] input').fill('resize');
    await press(page, 'Enter');
    await page.locator('[data-find-bar]').waitFor();
    await pause(page, 600);
    same('the text', await page.locator('input[data-find-text]').inputValue(), 'resize');
  }),
  // Each pane owns its head, 44 each side by side: the graph's path and tools, and beside the tab the
  // right column's, Commit details' with a commit clicked; their tops on one line and their words and
  // icons on one middle. The graph's stands in its island's flow at its top, across it: no plate, no
  // rim, no frost; each ends on its line, as every pane's head does; what is under it starts at its foot.
  // The split runs from the top of the tab to its foot, no head across it.
  'git-heads': tab('', async (page) => {
    await settled(page);
    await row(page, 1).click();
    await page.locator('aside[data-panel="commit"] [data-git-column-head]').waitFor();
    await pause(page, 300);
    const box = (selector) => page.locator(selector).first().boundingBox();
    const heads = await Promise.all(
      ['[data-git-toolbar]', 'aside[data-panel] [data-git-column-head]'].map(box),
    );
    same('one height', heads.map((h) => Math.round(h.height)), [44, 44]);
    same('one top', new Set(heads.map((h) => Math.round(h.y))).size, 1);
    const middle = Math.round(heads[0].y + 22);
    const mid = async (selector) => {
      const b = await box(selector);
      return Math.round(b.y + b.height / 2);
    };
    same(
      'one middle',
      [
        await mid('[data-git-toolbar] [data-git-tool="filters"]'),
        await mid('[data-git-toolbar] [data-git-tool="fetch"]'),
        await mid('[data-git-toolbar] [data-git-tool="push"]'),
        await mid('[data-git-column-head] [data-cut-text]'),
      ],
      [middle, middle, middle, middle],
    );
    const tools = heads[0];
    const island = await box('[data-git-graph-island]');
    same(
      'the tools at the island’s top, across it',
      [tools.y - island.y, tools.x - island.x, island.width - tools.width].map(Math.round),
      [0, 0, 0],
    );
    const look = await page.locator('[data-git-toolbar]').evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.position === 'absolute', style.backdropFilter, style.borderRadius];
    });
    same('in the flow, no plate', look, [false, 'none', '0px']);
    const under = await box('[data-git-graph]');
    same('what is under it from its foot', Math.round(under.y), Math.round(tools.y + tools.height));
    const tab = await box('[data-git-tab]');
    for (const [name, selector] of [
      ['the graph', '[data-git-graph-island]'],
      ['the right column', 'aside[data-panel]'],
    ]) {
      const pane = await box(selector);
      same(`${name} from the top`, Math.round(pane.y), Math.round(tab.y));
      same(`${name} to the foot`, Math.round(pane.y + pane.height), Math.round(tab.y + tab.height));
    }
    const lines = await page
      .locator('[data-git-tab] [data-pane-head]')
      .evaluateAll((all) => all.map((el) => getComputedStyle(el).boxShadow));
    same('each on its line', lines.every((l) => /0px 1px 0px/.test(l)), true);
  }),
  // At 900 x 560 the graph has the whole tab, its head's first group in the island's corner (Pull and
  // Push carry the counts); the branch menu opens under the Branch tool (shot `git-narrow-branches`);
  // the column floats open beside the graph, which gives it room, its head the repository's chip.
  'git-narrow': mock(`${TABS},narrow`, async (page, tools) => {
    await pause(page, 1200);
    same('no refs beside the graph', await page.locator('[data-git-tab] [data-git-refs]').count(), 0);
    same('no path in the head', await page.locator('[data-git-toolbar] [data-git-where]').count(), 0);
    await page.locator('[data-panel-button="changes"]').click();
    await page.locator('aside[data-panel="changes"][data-panel-floating]').waitFor();
    await pause(page, 400);
    same('the branch in the column’s head', await page.locator('aside[data-panel="changes"] [data-git-branch]').count(), 1);
    same('Push carries no count', await marks(page, 'push'), ['', 0]);
    const head = await page.locator('[data-git-toolbar]').boundingBox();
    const first = await page.locator('[data-git-toolbar] [data-git-tools]').first().boundingBox();
    same('the first group leads the head, in the island’s corner', Math.round(first.x - head.x), 6);
    await page.locator('[data-git-rows]').focus();
    await page.keyboard.press('Alt+b');
    await page.locator('[data-git-branches]').first().waitFor();
    await pause(page, 300);
    await tools.shot('git-narrow-branches');
    await press(page, 'Escape');
    await pause(page, 300);
  }),
  // Narrow, with a repository to choose as well: the picker starts the graph's head, what makes and
  // the history (and where it is shortest the sync tools too) fold into the head's ⋯, and nothing
  // runs past the head's end.
  ...Object.fromEntries(
    [
      ['git-narrow-repos', 'narrow'],
      ['git-narrow-repos-1000', ''],
    ].map(([name, flags]) => [
      name,
      mock([TABS, 'git-repos', flags].filter(Boolean).join(','), async (page) => {
        if (!flags) await page.setViewportSize({ width: 1000, height: 700 });
        await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
        await pause(page, 1200);
        // Under 1100 px the right column is closed: open, at 900 x 560 it floats and the tab gives it
        // room, at 1000 it docks.
        await page.locator('[data-panel-button="changes"]').click();
        await pause(page, 400);
        const head = page.locator('[data-git-toolbar]');
        same('the picker in the head', await head.locator('[data-git-repository="picker"]').count(), 1);
        same('none in the column’s head', await page.locator('aside[data-panel="changes"] [data-git-repository]').count(), 0);
        const room = await head.evaluate((bar) => {
          const last = bar.querySelector('[role="toolbar"] > :last-child')?.getBoundingClientRect();
          return last ? Math.round(bar.getBoundingClientRect().right - last.right) : null;
        });
        // In the head, in the island's corner: 6 px from its end as from its top.
        same('the tools inside the head', room, 6);
      }),
    ]),
  ),
  // Without changes the graph starts at HEAD: no row of them, no line from it.
  'git-clean-graph': tab('git-clean', async (page) => {
    await ready(page);
    same('the first row', (await row(page, 0).getAttribute('data-git-row'))?.length, 40);
    same('no line of the changes', await page.locator('[data-git-node="work"]').count(), 0);
  }),
  // A stash on HEAD stands straight over it without changes, beside it where their line passes.
  'git-stash-head': tab('git-clean,git-stash-head', async (page) => {
    await ready(page);
    const middle = async (locator) => {
      const box = await locator.locator('[data-git-node]').boundingBox();
      return box ? Math.round(box.x + box.width / 2) : null;
    };
    const stash = page.locator('[data-git-stash-row]');
    const head = page.locator('[data-git-stash-row] + [data-git-row]');
    same('over HEAD', (await middle(stash)) === (await middle(head)), true);
  }),
  'git-stash-head-changes': tab('git-stash-head', async (page) => {
    await ready(page);
    const middle = async (locator) => {
      const box = await locator.locator('[data-git-node]').boundingBox();
      return box ? Math.round(box.x + box.width / 2) : 0;
    };
    const stash = page.locator('[data-git-stash-row]');
    const head = page.locator('[data-git-stash-row] + [data-git-row]');
    same('beside HEAD', (await middle(stash)) - (await middle(head)), 22);
  }),
  // HEAD a commit under main, a stash on main: without changes nothing moves aside, all in one lane;
  // with changes their line keeps lane 0 down to HEAD, main and its stash beside it.
  'git-stash-ahead': tab('git-clean,git-head-under', async (page) => {
    await ready(page);
    const x = async (n) => {
      const box = await row(page, n).locator('[data-git-node]').boundingBox();
      return box ? Math.round(box.x + box.width / 2) : null;
    };
    const [stash, main, head] = [await x(0), await x(1), await x(2)];
    same('one lane', [main === stash, head === stash], [true, true]);
  }),
  'git-stash-ahead-changes': tab('git-head-under', async (page) => {
    await ready(page);
    const x = async (n) => {
      const box = await row(page, n).locator('[data-git-node]').boundingBox();
      return box ? Math.round(box.x + box.width / 2) : 0;
    };
    // Row 0 is the changes', on HEAD's lane; the stash and main beside it, HEAD under them.
    same('beside the line of the changes', [(await x(1)) - (await x(0)), (await x(2)) - (await x(0))], [22, 22]);
    same('HEAD on it', await x(3), await x(0));
  }),
  // Sixteen lanes keep their pitch and scroll in their column, with the wheel and the bar under it;
  // the column is dragged narrower, every row with it, and a double click puts it back to nine lanes
  // at most. Narrower, the names keep a few letters, and When goes whole, never cut.
  'git-lanes': tab('git-lanes', async (page, { shot }) => {
    await ready(page);
    const scroll = page.locator('[data-git-lanes-scroll]');
    await scroll.waitFor();
    const column = await page.locator('[data-git-graph-head] [data-column="graph"]').boundingBox();
    const pinned = (side) => page.locator(`[data-git-rows] [data-git-pinned="${side}"]`);
    // The nodes the column cuts out stand pinned at its right edge, one under the other, each in its
    // column; the lines fade out under that edge.
    same('pinned at the right', (await pinned('right').count()) > 3, true);
    same('none at the left', await pinned('left').count(), 0);
    const xs = await pinned('right').evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect();
        return Math.round(box.left + box.width / 2);
      }),
    );
    same('one under the other', new Set(xs).size, 1);
    same('in the column', xs[0] <= column.x + column.width, true);
    // What is seen in the edge's room is the row's own ground: in a row at rest the pane's frost, as
    // just past the column's rule, and in the chosen one its band; never a tone laid over the lines.
    const edge = Math.round(column.x + column.width);
    for (const [what, n] of [
      ['at rest', 5],
      ['chosen', 0],
    ]) {
      const box = await row(page, n).boundingBox();
      if (!box) throw new Error(`no row ${n}`);
      const [inside, past] = [await pixel(page, edge - 14, box.y + 3), await pixel(page, edge + 3, box.y + 3)];
      if (inside.some((v, i) => Math.abs(v - (past[i] ?? 0)) > 3))
        throw new Error(`the edge's room ${what}: rgb(${inside}), past the rule rgb(${past})`);
    }
    await shot('pinned');
    const left = async () => (await row(page, 1).locator('[data-git-lanes]').boundingBox())?.x ?? 0;
    const before = await left();
    await page.locator('[data-git-row] [data-git-lanes-cell]').nth(3).hover();
    await page.keyboard.down('Shift');
    await page.mouse.wheel(0, 50);
    await page.keyboard.up('Shift');
    await pause(page, 200);
    same('the wheel moved the lanes', (await left()) < before, true);
    same('and the bar', (await scroll.evaluate((el) => el.scrollLeft)) > 0, true);
    // Scrolled half way: main's nodes stand pinned at the left edge, the last branches' at the right.
    same('pinned at both edges', [(await pinned('left').count()) > 0, (await pinned('right').count()) > 0], [true, true]);
    // Its bar shows under the column while the wheel moves them.
    const bar = page.locator('.scroll-layer .scroll-bar[data-axis="x"][data-shown]');
    same('the bar in sight', await bar.count(), 1);
    await shot('scrolled');
    // A swipe down that drifts sideways scrolls the rows and leaves the lanes.
    const moved = await left();
    await page.mouse.wheel(6, 120);
    await pause(page, 300);
    const down = await page.locator('[data-git-rows]').evaluate((el) => el.scrollTop);
    same('the rows scrolled', down > 0, true);
    same('the lanes stayed', Math.round(await left()), Math.round(moved));
    // Scrolled, the rows pass under nothing: the head of tools stands over them in the island's flow,
    // never frost, and the table's head under it, whose foot line closes them as at rest: the pane is
    // not marked for a line of its own. At the top the first row stands at the table head's foot.
    const frost = () => page.locator('[data-git-toolbar]').evaluate((el) => getComputedStyle(el).backdropFilter);
    same('scrolled, the head is no frost', await frost(), 'none');
    const head = page.locator('[data-git-graph-head]');
    const marked = () => page.locator('[data-git-middle]').evaluate((el) => el.hasAttribute('data-scrolled'));
    same('scrolled, no line of the pane', await marked(), false);
    await shot('scrolled-head');
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = 0));
    await pause(page, 200);
    const first = await page.locator('[data-git-row]').first().boundingBox();
    const top = await page.locator('[data-git-rows]').boundingBox();
    const foot = await head.boundingBox();
    same('the list at the head’s foot', Math.round(top.y), Math.round(foot.y + foot.height));
    same('the first row at the list’s top', Math.round(first.y - top.y), 0);
    await page.locator('[data-git-rows]').evaluate((el) => (el.scrollTop = 0));
    await pause(page, 200);
    // A row picked, or gone to with the keys, has its node in the column, on its lane: the lanes
    // scroll to it.
    const inView = async (locator) => {
      const node = locator.locator('[data-git-node]');
      const box = await node.boundingBox();
      const on = (await node.getAttribute('data-git-pinned')) === null;
      return on && box !== null && box.x >= column.x && box.x + box.width <= column.x + column.width;
    };
    await row(page, 1).click();
    await pause(page, 200);
    same('the merge’s node in the column', await inView(row(page, 1)), true);
    await press(page, ...Array.from({ length: 14 }, () => 'ArrowDown'));
    same('the last branch’s node in the column', await inView(row(page, 15)), true);
    same('the lanes scrolled to it', (await scroll.evaluate((el) => el.scrollLeft)) > 0, true);
    // A stash among the lines, picked among the names: its row and node come into view, in the first
    // lane free right of the commit it was made on (no line steps aside for it).
    await row(page, 1).click();
    await openRefs(page, 'stashes');
    await page.locator('[data-ref-row^="stash"]').first().click();
    const stash = page.locator('[data-git-stash-row][aria-selected="true"]');
    await stash.waitFor();
    // The refs give way to the graph they moved.
    await press(page, 'Escape');
    await pause(page, 400);
    same('the stash’s node in the column', await inView(stash), true);
    // Its commit, on the first lane, is cut out of the column: it stands pinned at the left edge.
    const base = page.locator('[data-git-stash-row][aria-selected="true"] + [data-git-row]');
    same('its commit pinned at the left', await base.locator('[data-git-node]').getAttribute('data-git-pinned'), 'left');
    await shot('stash');
    // Room enough, the column is as wide as nine lanes (the first rows have sixteen); dragged
    // narrower, every row with it.
    await page.setViewportSize({ width: 1600, height: 900 });
    await pause(page, 300);
    // Sixteen lanes in nine lanes' room: the nodes past it stand pinned.
    same('pinned at 1600', (await page.locator('[data-git-rows] [data-git-pinned]').count()) > 0, true);
    const width = () =>
      page.locator('[data-git-graph-head] [data-column="graph"]').evaluate((el) => el.getBoundingClientRect().width);
    // The lanes stop a pixel short of their column's edge, where its rule stands.
    const lanes = () =>
      page.locator('[data-git-lanes-cell]').first().evaluate((el) => el.getBoundingClientRect().width + 1);
    const fit = await width();
    // Nine lanes: 16 px to the first and after the last, 22 between.
    same('the column as wide as nine lanes', Math.round(fit), 208);
    // Dragged by its edge in the head.
    const handle = page.locator('[data-git-graph-head] [data-column-resize="graph"]');
    const box = await handle.boundingBox();
    if (!box) throw new Error('no line to drag');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await pause(page, 300);
    same('the column is narrower', Math.round(fit - (await width())), 80);
    same('every row with it', Math.round(await lanes()), Math.round(fit - 80));
    await handle.dblclick();
    await pause(page, 300);
    same('and back', Math.round(await width()), Math.round(fit));
    // Every age whole: When is as wide as its widest, or not there (a column left out has no head).
    const columnWidth = (id) =>
      page.evaluate(
        (id) =>
          Math.round(
            document.querySelector(`[data-git-graph-head] [data-column="${id}"]`)?.getBoundingClientRect().width ?? 0,
          ),
        id,
      );
    const agesCut = () => page.locator('[data-git-rows] [data-git-row] [data-git-when-cell] [data-cut]').count();
    same('When at 1600', await columnWidth('when'), 64);
    same('no age cut', await agesCut(), 0);
    // A little narrower, the names whole, the lanes at 30 % of the table.
    await page.setViewportSize({ width: 1520, height: 900 });
    await pause(page, 400);
    same('the names whole at 1520', await columnWidth('refs'), 140);
    const table = await page.locator('[data-git-rows]').evaluate((el) => el.clientWidth);
    same('the lanes at 1520', await columnWidth('graph'), Math.min(208, Math.round(0.3 * table)));
    same('When at 1520', await columnWidth('when'), 64);
    // Narrower, the names keep a few letters: HEAD's pill shows its check, "main" and where it is;
    // When goes whole. The narrowest window the column docks in: the table 444.
    await page.setViewportSize({ width: 1100, height: 820 });
    await pause(page, 400);
    const pill = page.locator('[data-git-rows] [data-ref="head"]').first();
    const headName = () =>
      pill.locator('[data-cut-text]').evaluate((el) => Math.round(el.getBoundingClientRect().width));
    same('the names at 1100', (await columnWidth('refs')) >= 112, true);
    same('the lanes at 1100', (await columnWidth('graph')) >= 56, true);
    same('When gone, not cut', await columnWidth('when'), 0);
    same('HEAD’s name shown', (await headName()) >= 24, true);
    await shot('narrower');
    // Dragged to its least, the column cuts the pill at its right edge: the check stays clear of
    // where the branch is.
    // Dragged by its edge over the rows, the pointer's.
    const refs = page.locator('[data-column-edges] [data-column-resize="refs"]');
    const at = await refs.boundingBox();
    if (!at) throw new Error('no line to drag');
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 - 200, at.y + at.height / 2, { steps: 5 });
    await page.mouse.up();
    await pause(page, 300);
    same('the names at their least', await columnWidth('refs'), 88);
    const [check, places] = await Promise.all(
      ['[role="img"]', '[data-ref-places]'].map((s) => pill.locator(s).first().boundingBox()),
    );
    const clear = check !== null && places !== null && check.x + check.width <= places.x;
    same('the check clear of the places', clear, true);
    await shot('names-least');
    await refs.dblclick();
    await pause(page, 300);
    same('the names back', (await columnWidth('refs')) >= 112, true);
  }),
  // Chosen rows are the chosen plate over the pane's frost, as a chosen row of any list in a pane:
  // a local branch's pill and a remote's, in their line's colour, keep their contrast; one of them
  // kept by Find too.
  'git-chosen': tab('', async (page, { shot }) => {
    await settled(page);
    const at = (name) =>
      page.locator('[data-git-rows] [data-git-row]', { has: page.locator(`[data-git-ref="${name}"]`) });
    await at('refs/remotes/origin/main').click();
    await page.keyboard.down('Control');
    await at('refs/heads/task/usage-ring').click();
    await page.keyboard.up('Control');
    await page.mouse.move(5, 5);
    await pause(page, 300);
    // A chosen row is the chosen plate (`band-chosen`), and nothing more: no bar of its line's colour.
    const chosen = await page
      .locator('[data-git-rows] [data-git-row][aria-selected="true"]')
      .evaluateAll((rows) =>
        rows.map((r) => {
          const probe = r.appendChild(document.createElement('span'));
          probe.style.color = 'var(--chosen-fill)';
          const plate = getComputedStyle(probe).color;
          probe.remove();
          return {
            bar: getComputedStyle(r, '::before').content !== 'none',
            plate: getComputedStyle(r).backgroundColor === plate,
          };
        }),
      );
    same('two chosen', chosen.length, 2);
    same('no bar', chosen.map((c) => c.bar), [false, false]);
    same('the chosen plate', chosen.map((c) => c.plate), [true, true]);
    // The table's rules stop at it: the band reads whole, as the pixel beside each rule (the pane's
    // grain shows through it, a step either way).
    const band = await page.locator('[data-git-rows] [data-git-row][aria-selected="true"]').first().boundingBox();
    const edges = await page
      .locator('[data-git-graph-head] > [data-column]')
      .evaluateAll((all) => all.slice(0, -1).map((el) => Math.round(el.getBoundingClientRect().right) - 1));
    for (const x of edges) {
      const [on, beside] = [await pixel(page, x, band.y + 6), await pixel(page, x - 3, band.y + 6)];
      if (on.some((v, i) => Math.abs(v - (beside[i] ?? 0)) > 2))
        throw new Error(`the band at ${x}: rgb(${on}), beside it rgb(${beside})`);
    }
    await shot('git-chosen-1-pills');
    await findOpen(page);
    await chipPick(page, 'author', 'k.kim@work.example');
    await at('refs/heads/task/usage-ring').click();
    await pause(page, 400);
    same('chosen, kept', await page.locator('[data-git-row]:not([data-git-off])[aria-selected="true"]').count(), 1);
  }),
  // The message keeps its room at every width of the window (2.15 #12); the picture is the last one.
  'git-widths': tab('', async (page) => {
    await ready(page);
    // A row without a name, and the first commit's: the room for the words of both (the columns give
    // way before the message does).
    const widths = {};
    for (const width of [1440, 1280, 1180, 1100, 1000, 900]) {
      await page.setViewportSize({ width, height: 820 });
      await pause(page, 300);
      widths[width] = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('[data-git-rows] [data-git-row]')];
        const room = (row) => {
          const subject = row?.querySelector('[data-git-subject]')?.getBoundingClientRect().width ?? 0;
          const pill = row?.querySelector('[data-ref]');
          const lanes = row?.querySelector('[data-git-lanes]')?.getBoundingClientRect().left ?? 0;
          const inline = pill && pill.getBoundingClientRect().left > lanes;
          return Math.round(subject + (inline ? pill.getBoundingClientRect().width : 0));
        };
        return [room(rows.find((r) => r.querySelector('[data-git-subject]') && !r.querySelector('[data-ref]'))), room(rows[1])];
      });
    }
    console.log(`ui-snapshot: git-widths: ${JSON.stringify(widths)}`);
    const narrow = Object.entries(widths).filter(([, rooms]) => rooms.some((w) => w < 190));
    if (narrow.length > 0) throw new Error(`the message is too narrow at ${JSON.stringify(narrow)}`);
  }),
  // The repository at the start of the graph's head: each of the project's by its name alone; just a
  // list, no marks of what is to commit, push or pull.
  'git-repos-menu': tab('git-repos', async (page) => {
    await page.locator(REPO).first().click();
    const menu = page.locator('[role="menu"]');
    await menu.getByRole('menuitemradio', { name: /^atlas$/u }).waitFor();
    await pause(page, 300);
    same('state marks', await menu.locator('[data-mark]').count(), 0);
    const repeated = await menu.locator('[role="menuitemradio"]').evaluateAll((rows) =>
      rows.filter((r) => {
        const [name, below] = [...r.querySelectorAll('.truncate')].map((s) => s.textContent?.trim());
        return name !== undefined && name === below;
      }).length,
    );
    same('a name said twice', repeated, 0);
  }),
  // No repository: one button makes it, how it is made under it.
  'git-create': tab('git-none', async (page) => {
    await page.locator('[data-git-create-how] input').waitFor();
    await pause(page, 300);
    same('its first branch', await page.locator('[data-git-create-how] input').inputValue(), 'main');
  }),
  'git-create-branch': tab('git-none', async (page) => {
    const field = page.locator('[data-git-create-how] input');
    await field.fill('develop');
    await page.locator('[data-git-create]').click();
    await page.locator('[data-git-rows], [data-git-graph]').first().waitFor();
    await pause(page, 600);
  }),
  'git-partial': tab('git-repos,git-partial', async (page) => {
    await page.locator(REPO).first().click();
    await page.locator('[role="menu"]').getByText('More repositories are not listed').waitFor();
    await pause(page, 300);
  }),

  // ---- Failures, questions, dialogs ----
  // A branch checked out in a worktree whose folder is gone: Enter on it checks it out here, git
  // refuses, and the card says why and offers to forget that worktree. Never nothing.
  'git-checkout-gone': refsTab('git-worktree-gone', async (page) => {
    await page.locator('[data-ref-row="local task/portability"]').click();
    await page.keyboard.press('Enter');
    const card = page.locator(FAILED);
    await card.getByText('whose folder is gone', { exact: false }).waitFor({ timeout: 5000 });
    await card.getByRole('button', { name: 'Forget the worktree' }).waitFor();
    await pause(page, 300);
  }),
  ...each('git-fail', FAILURES, (code) =>
    tab(`git-error:${code}`, async (page) => {
      await tool(page, 'fetch').click();
      await page.locator(FAILED).first().waitFor({ timeout: 5000 });
      await pause(page, 200);
    }),
  ),
  'git-fail-panel': panel('git-error:hookFailed,git-behind', async (page) => {
    await command(page, 'Pull');
    await page.locator('aside[data-panel] [data-git-strip="failed"]').waitFor({ timeout: 5000 });
    await pause(page, 200);
  }),
  ...each('git-need', NEEDS, (kind) =>
    tab(`git-need:${kind}`, async (page) => {
      await tool(page, 'fetch').click();
      await page
        .locator('[role="dialog"], [role="alertdialog"], [data-overlay="popover"]')
        .first()
        .waitFor({ timeout: 5000 });
      await pause(page, 900);
    }),
  ),
  // Changes in the way: the title names what was tried, three files and "37 more", Enter stashes.
  'git-need-overwritten': checked('git-need-overwritten', `${TABS},git-need:overwritten`, async (page) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await openRefs(page);
    await page.locator('[data-ref-row="local task/usage-ring"]').dblclick();
    await page.locator('[data-overwritten]').waitFor({ timeout: 5000 });
    await pause(page, 600);
    same('the files shown', await page.locator('[data-few-file]').count(), 3);
    same('the rest', (await page.locator('[data-few-more]').innerText()).trim(), '37 more');
    same('Enter', await page.evaluate(() => document.activeElement?.hasAttribute('data-stash')), true);
  }),
  // A hard reset asks first; with changes it would write over the core names them, and the question
  // names the commit the branch moves to.
  'git-need-resetHard': checked('git-need-resetHard', `${TABS},git-need:resetHard`, async (page) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await menuOf(page, row(page, 3));
    await page.getByRole('menuitem', { name: 'Reset main to this commit' }).hover();
    await page.getByRole('menuitem', { name: /^Hard…/ }).click();
    const ask = page.locator('[role="alertdialog"]');
    await ask.waitFor({ timeout: 5000 });
    await pause(page, 600);
    const text = await ask.innerText();
    if (!/A hard reset of main to [0-9a-f]{7} writes over what is changed in them\./u.test(text))
      throw new Error(`the question names no commit: ${text}`);
  }),
  'git-need-overwritten-more': refsTab('git-need:overwritten', async (page) => {
    await page.locator('[data-ref-row="local task/usage-ring"]').dblclick();
    await page.locator('[data-few-more]').click();
    await pause(page, 400);
  }),
  'git-need-overwritten-one': tab('git-need:overwrittenOne', async (page) => {
    await tool(page, 'pull').click();
    await page.locator('[data-overwritten]').waitFor({ timeout: 5000 });
    await pause(page, 600);
  }),
  'git-output': tab('git-error:hookFailed', async (page) => {
    await page.locator('[data-git-pane="tab"] textarea[data-git-message]').fill('Update the README');
    await page.locator('[data-git-pane="tab"] [data-git-commit]').click();
    await page.locator('[data-git-strip="failed"]').waitFor();
    await page.getByRole('button', { name: 'Show output' }).click();
    await page.locator('[data-git-output]').waitFor();
    await pause(page, 300);
  }),
  // Search's "Check out a branch" opens the branch menu at the Branch tool of the graph's head: the
  // branches checked out last first, the + of what can be made beside its field.
  'git-branch-menu': tab('', async (page) => {
    await checkOut(page);
    same('at the Branch tool', await page.locator('[data-git-branches]').count() > 0, true);
    same('Recent first', await words(page, '[data-git-branches] [role="group"] [id]'), 'Recent');
    same('the +', await page.locator('[data-git-branches] [data-git-refs-create]').count(), 1);
    await pause(page, 400);
  }),
  // A branch's › opens its menu beside it, as a submenu stands.
  'git-branch-menu-row': tab('', async (page) => {
    await checkOut(page);
    await page.locator('[data-git-branches] [data-pick-row]').nth(1).locator('[data-git-branch-more]').click();
    await page.locator('[data-overlay="menu"]').waitFor();
    await pause(page, 300);
    same('its menu', await page.getByRole('menuitem', { name: /^Check out/u }).count(), 1);
    const [row, menu] = await Promise.all(
      ['[data-git-branches] [data-pick-row] >> nth=1', '[data-overlay="menu"]'].map((s) => page.locator(s).boundingBox()),
    );
    same('beside the row', menu.x >= row.x + row.width, true);
  }),
  'git-branch-create': tab('', async (page) => {
    await checkOut(page);
    await pause(page, 300);
    await page.keyboard.type('fix the resize');
    await pause(page, 300);
  }),
  'git-new-branch': tab('', async (page) => {
    await tool(page, 'branch').click();
    await page.locator('[data-git-new-branch] input').fill('fix/resize-limits');
    await pause(page, 400);
    const switches = (await page.locator('[data-git-new-branch-switch]').innerText()).split('\n');
    same('the changes come along', switches, ['Switch to it', '4 changed files come along']);
    // At its tool: under it, from its start.
    const at = await tool(page, 'branch').boundingBox();
    const pop = await page.locator('[data-git-new-branch]').boundingBox();
    same('from the tool’s start', Math.round(pop.x - at.x), 0);
    same('6 under it', Math.round(pop.y - (at.y + at.height)), 6);
    // Its title's capitals as far under its top as its words stand from its side.
    await expectCapsAtPadding(page, '[data-git-new-branch]', 'its title');
  }),
  // From: where you are, the selected commit, the branches, the tags.
  'git-new-branch-from': tab('', async (page) => {
    // "Add a resize test": the selected commit is a start too.
    await row(page, 3).click();
    await tool(page, 'branch').click();
    await page.locator('[data-git-new-branch] input').fill('fix/resize-limits');
    await page.locator('[data-git-new-branch-from]').click();
    const list = page.locator('[data-git-new-branch-start]');
    await list.waitFor();
    await pause(page, 400);
    same('its groups', await list.locator('[role="group"] > div:first-child').allInnerTexts(), [
      'Where you are',
      'Branches',
      'Tags',
    ]);
    const here = list.locator('[role="group"]').first().locator('[data-pick-row]');
    same('where you are', await here.count(), 2);
    same('the popover is still there', await page.locator('[data-git-new-branch]').count(), 1);
  }),
  // Picked: the start on the button; not switching, the changes stay; Create makes only the branch.
  'git-new-branch-stay': tab('', async (page, { shot }) => {
    await tool(page, 'branch').click();
    await page.locator('[data-git-new-branch] input').fill('later');
    await page.locator('[data-git-new-branch-from]').click();
    await page.locator('[data-git-new-branch-start] [data-pick-row]', { hasText: 'v0.4.0' }).click();
    await page.locator('[data-git-new-branch-switch]').click();
    await pause(page, 400);
    same('the start', await page.locator('[data-git-new-branch-from]').innerText(), 'v0.4.0');
    const stays = (await page.locator('[data-git-new-branch-switch]').innerText()).split('\n')[1];
    same('the changes stay', stays, '4 changed files stay where they are');
    await shot('git-new-branch-stay-1-picked');
    await page.locator('[data-git-new-branch]').getByRole('button', { name: 'Create' }).click();
    await pause(page, 400);
    await openRefs(page);
    await page.locator('[data-ref-row="local later"]').waitFor();
    await pause(page, 400);
    same('HEAD stayed', (await page.locator('[data-git-refs] [data-ref-current]').innerText()).includes('main'), true);
  }),
  // The "+" at the end of the refs' find line makes what the chosen group holds: on Local a branch,
  // its popover hung from the +.
  'git-refs-create': refsTab('', async (page) => {
    await page.locator('[data-git-refs-create="local"]').click();
    await page.locator('[data-git-new-branch]').waitFor();
    await pause(page, 300);
  }),
  // A commit's actions are in its menu: a new branch there opens its popover at the row.
  'git-branch-here': tab('', async (page) => {
    await ready(page);
    await menuOf(page, row(page, 3));
    await choose(page, 'New branch here');
    await page.locator('[data-git-new-branch]').waitFor();
    await pause(page, 300);
  }),
  'git-pick-onto': tab('', async (page) => {
    await ready(page);
    await menuOf(page, row(page, 3));
    await choose(page, 'Cherry-pick commit');
    await page.locator('[data-git-branches]').waitFor();
    await pause(page, 300);
  }),
  'git-menu-commit': tab('', (page) => menuOf(page, row(page, 3))),
  'git-menu-work': tab('', (page) => menuOf(page, row(page, 0))),
  'git-menu-local': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row="local task/git-hunks"]'))),
  // A branch checked out in another worktree, as git has it: its pill in the graph is a worktree's,
  // its row says where it is, and its menu opens that worktree instead of switching to it.
  'git-worktree-branch': refsTab('', async (page) => {
    const pill = page.locator('[data-git-row]', { hasText: 'Stage by hunk' }).locator('[data-ref]').first();
    same('the pill', [await pill.getAttribute('data-ref'), (await pill.textContent())?.trim()], [
      'worktree',
      'task/git-hunks',
    ]);
    const local = page.locator('[data-ref-row="local task/git-hunks"]');
    same('the row’s mark', await local.getByRole('img', { name: 'Worktree' }).count(), 1);
    same('the plain branch', await page.locator('[data-ref-row="local task/usage-ring"] [role="img"]').count(), 0);
    await menuOf(page, local);
    same('no Delete for it', await page.getByRole('menuitem', { name: 'Delete' }).count(), 0);
  }),
  // A merge's details: its Merged fact says what it took in and where and how many commits came, its
  // parents are its two hashes, its own is the head's; one line between the facts and the files, on the
  // words' line; the files say what they are against. Few files: the card is as high as they are,
  // free room under it.
  'git-details-merge': tab('', async (page, tools) => {
    await ready(page);
    await page.locator('[data-git-row]', { hasText: 'Merge task/portability' }).click();
    await page.locator('[data-git-merge]').waitFor();
    await page.locator('[data-git-details] [data-file-row]').first().waitFor();
    same(
      'what into what',
      await page.locator('[data-git-merge] [data-git-merge-branch]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-git-merge-branch')),
      ),
      ['task/portability', 'main'],
    );
    same('no marks of the lines', await page.locator('[data-git-details] [style*="--lane-"]').count(), 0);
    same('its icon', await page.locator('[data-git-fact="merged"] [role="img"]').getAttribute('aria-label'), 'Merged');
    same('the fact', await words(page, '[data-git-merge]'), 'task/portability into main');
    same('how many came, at its end', await words(page, '[data-git-brought-in]'), '1 commit');
    same('two parents', await page.locator('[data-git-facts] [data-git-parent]').count(), 2);
    same('no hash in the head', await page.locator('[data-git-column-head] [data-git-hash]').count(), 0);
    same('its whole hash in its facts', await page.locator('[data-git-facts] [data-git-sha]').count(), 1);
    same('against', await words(page, '[data-git-files-against]'), 'Against main before the merge');
    // Its facts and its files are each a section, 6 from the column's sides, a line between them 6 px
    // under the one and 6 over the other (theme.css draws it, no rule of their own).
    const [column, facts, files] = await Promise.all(
      ['[data-git-column]', '[data-git-facts]', '[data-git-details] [data-git-files]'].map((at) =>
        page.locator(at).boundingBox(),
      ),
    );
    same('no rule', await page.locator('[data-git-details] hr, [data-git-rule]').count(), 0);
    same('the facts from the side', Math.round(facts.x - column.x), 6);
    same('the files 13 under them', Math.round(files.y - facts.y - facts.height), 13);
    same(
      'the line between, 16 px in from the column’s one side to 16 px before the other',
      await page.locator('[data-git-details] [data-git-files]').evaluate((el) => {
        const line = getComputedStyle(el, '::before');
        return [line.left, line.right, line.top, line.borderTopWidth];
      }),
      ['10px', '10px', '-7px', '1px'],
    );
    const pane = await page.locator('[data-git-details]').boundingBox();
    same('room under the files', (pane?.y ?? 0) + (pane?.height ?? 0) - (files?.y ?? 0) - (files?.height ?? 0) > 100, true);
    // The author's line has no Filter of its own (the graph's Filters and Find do that): "with"
    // follows the name, under the pointer too.
    const author = page.locator('[data-git-author]');
    const right = async (at) => {
      const box = await at.boundingBox();
      return Math.round((box?.x ?? 0) + (box?.width ?? 0));
    };
    const left = async (at) => Math.round((await at.boundingBox())?.x ?? 0);
    same('no Filter', await author.locator('button').count(), 0);
    same(
      'with after the name',
      await left(author.getByText('with', { exact: true })),
      (await right(author.locator('[data-cut-text]').first())) + 6,
    );
    await author.hover();
    await pause(page, 200);
    same('no Filter under the pointer', await author.locator('button').count(), 0);
    await tools.shot('git-details-merge-author');
    // Off every island, onto the frame at the window's left edge: no edge or row lit under it.
    await page.mouse.move(0, 450);
    await pause(page, 300);
  }),
  // An agent's merge: "Merge branch 'x': what it brought". What it brought is the title, the name is
  // in the line under it, faint: no branch has the name now, its tooltip says so. Its many files reach down
  // to the foot of the column and scroll there where the window has no room for all of them; on a
  // low window they keep seven rows and the column scrolls (shot `git-details-merge-agent-low`).
  'git-details-merge-agent': tab('git-merge-agent', async (page, tools) => {
    await ready(page);
    await page.locator('[data-git-row]', { hasText: 'Usage ring popover, tokens by model' }).click();
    await page.locator('[data-git-details] [data-file-row]').first().waitFor();
    await pause(page, 300);
    same('the title', (await page.locator('[data-git-details] h2').innerText()).startsWith('Usage ring popover'), true);
    same(
      'what it took in',
      await page.locator('[data-git-merge] [data-git-merge-branch]').first().getAttribute('data-git-merge-branch'),
      'worktree-agent-5f3c9e21b7d04a86',
    );
    same(
      'no branch has the name now',
      await page.locator('[data-git-no-branch]').getAttribute('data-git-merge-branch'),
      'worktree-agent-5f3c9e21b7d04a86',
    );
    same('where it went has its branch', await page.locator('[data-git-no-branch]').count(), 1);
    const pane = page.locator('[data-git-details]');
    const list = pane.locator('[data-git-files] [data-fill]');
    const scrolls = (at) => at.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
    // 1280 × 1000: three lines of facts leave the room for all its fourteen rows, nothing scrolls.
    await tools.resize(1280, 1000);
    await pause(page, 300);
    same('every row shows', await scrolls(list), false);
    same('the column does not scroll', await scrolls(pane), false);
    await tools.shot('git-details-merge-agent-tall');
    // 1280 × 820: the files' section ends 6 px over the column's foot and its rows scroll in it.
    await tools.resize(1280, 820);
    await pause(page, 300);
    const mid = { card: await pane.locator('[data-git-files]').boundingBox(), box: await pane.boundingBox() };
    same('the files reach the foot', Math.round(mid.box.y + mid.box.height - mid.card.y - mid.card.height), 6);
    same('its rows scroll', await scrolls(list), true);
    same('the column does not', await scrolls(pane), false);
    await tools.shot('git-details-merge-agent-mid');
    // 1280 × 580: seven rows at least, and the column scrolls.
    await tools.resize(1280, 580);
    await pause(page, 300);
    same('seven rows', Math.round((await list.boundingBox()).height), 7 * 28);
    same('the column scrolls', await scrolls(pane), true);
    await tools.shot('git-details-merge-agent-low');
    await pane.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 200);
    await tools.shot('git-details-merge-agent-low-end');
    await tools.resize(1280, 820);
    await pause(page, 300);
  }),
  // A branch's pill: Solo and Hide right after Check out.
  'git-menu-pill': tab('', async (page) => {
    await ready(page);
    const pill = page.locator('[data-git-row]', { hasText: 'Portability audit' }).locator('[data-ref]').first();
    // Its name is cut: under the pointer the whole one stands over it, where the click lands.
    await pill.click({ button: 'right', force: true });
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 200);
    same('Solo and Hide', await page.getByRole('menuitem', { name: /^(Solo|Hide)$/u }).count(), 2);
  }),
  // A pill that does something on a click answers the pointer as a control: the arrow, a veil over it.
  'git-pill-hover': tab('', async (page) => {
    await ready(page);
    const pill = page.locator('[data-git-row]', { hasText: 'One hash function everywhere' }).locator('[data-ref]');
    await pill.hover();
    await pause(page, 300);
    const look = await pill.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.cursor, style.backgroundImage !== 'none', el.hasAttribute('data-tip')];
    });
    // A tag's name alone: no tooltip repeats it.
    same('the arrow, a veil, no tooltip', look, ['default', true, false]);
  }),
  // In Solo nothing moves: what the branch does not reach is grey, Find's Branch chip says which.
  'git-solo': refsTab('', async (page) => {
    await ready(page);
    await menuOf(page, page.locator('[data-ref-row="local task/git-hunks"]'));
    await choose(page, 'Solo');
    await page.locator('button[data-find-chip="branch"][data-find-set]').waitFor();
    same('the chip', await chipLabel(page, 'branch'), 'Branch: task/git-hunks');
    same('kept', (await page.locator('[data-git-row]:not([data-git-off])').count()) > 0, true);
    same('grey', (await page.locator('[data-git-row][data-git-off]').count()) > 0, true);
    // Filters show one group at a time: the branch's mark in Local, its worktree's in Worktrees.
    same('the mark of the branch', await page.locator('[data-ref-focus="solo"]').count(), 1);
    await page.locator('[data-git-refs-group="worktrees"]').click();
    same(
      'the mark of its worktree',
      await page.locator('[data-git-refs-side="worktrees"] [data-ref-focus="solo"]').count(),
      1,
    );
    await pause(page, 300);
  }),
  // In Hide what only the hidden branch reaches is grey, the rest as ever.
  'git-hide': refsTab('', async (page) => {
    await ready(page);
    await menuOf(page, page.locator('[data-ref-row="local task/git-hunks"]'));
    await choose(page, 'Hide');
    await page.locator('button[data-find-chip="branch"][data-find-set]').waitFor();
    same('grey', (await page.locator('[data-git-row][data-git-off]').count()) > 0, true);
    await pause(page, 300);
  }),
  'git-menu-remote': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row="remote origin/main"]')), 'remote'),
  'git-menu-remotes': refsTab('', (page) => remotesMenu(page)),
  'git-menu-pr': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row^="pr"]').first()), 'prs'),
  'git-menu-worktree': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row^="worktree"]').first()), 'worktrees'),
  // A stash made on a commit no name reaches any more stands on that commit; picked among the names,
  // the graph goes to it.
  'git-stash-orphan': refsTab('git-stash-orphan', async (page) => {
    await ready(page);
    await page.locator('[data-ref-row^="stash"]', { hasText: 'spike/renderer' }).click();
    await page.locator('[data-git-stash] [data-file-row]').first().waitFor();
    await pause(page, 400);
    const picked = page.locator('[data-git-stash-row][aria-selected="true"]');
    same('the stash row is picked and drawn', await picked.count(), 1);
    await picked.scrollIntoViewIfNeeded();
  }, 'stashes'),
  // Sam's picture from the connected host stands in the ring of its line's colour; Kim, who has none
  // there, keeps the letters on her own colour.
  'git-avatars': tab('', async (page) => {
    await ready(page);
    await page.locator('[data-git-face]').first().waitFor({ timeout: 5_000 });
    const marks = (email) =>
      page
        .locator('[data-git-node="commit"]')
        .evaluateAll(
          (els, of) =>
            els.filter((el) => el.getAttribute('aria-label')?.includes(of)).map((el) => !!el.querySelector('img')),
          email,
        );
    const sam = await marks('sam@home.example');
    const kim = await marks('k.kim@work.example');
    same('Sam by a picture', sam.length > 0 && sam.every(Boolean), true);
    same('Kim by the letters', kim.length > 0 && !kim.some(Boolean), true);
    // A line of each node's row has the colour of the node's ring: its own line.
    const rings = await page.locator('[data-git-node="commit"]').evaluateAll((els) =>
      els.every((el) => {
        const lines = el.closest('[data-git-lanes-cell]')?.querySelectorAll('path') ?? [];
        return [...lines].some((line) => line.style.stroke === el.style.borderColor);
      }),
    );
    same('each ring in its line’s colour', rings, true);
  }),
  'git-menu-stash': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row^="stash"]')), 'stashes'),
  'git-menu-tag': refsTab('', (page) => menuOf(page, page.locator('[data-ref-row^="tag"]')), 'tags'),
  'git-menu-file': tab('', (page) => menuOf(page, fileRow(page, 'tab', 'session.rs'))),
  'git-menu-new-file': tab('', (page) => menuOf(page, fileRow(page, 'tab', 'resize.rs'))),
  'git-menu-ignore': tab('', async (page) => {
    await menuOf(page, fileRow(page, 'tab', 'resize.rs'));
    await page.getByRole('menuitem', { name: 'Ignore' }).hover();
    await page.locator('[role="menu"]').nth(1).waitFor();
    await pause(page, 300);
    same('its choices', await page.locator('[role="menu"]').nth(1).getByRole('menuitem').allInnerTexts(), [
      'This file',
      '*.rs',
      'This folder',
    ]);
  }),
  'git-menu-staged': tab('', (page) => menuOf(page, fileRow(page, 'tab', 'README.md'))),
  'git-menu-conflict': tab('git-conflict', (page) => menuOf(page, fileRow(page, 'tab', 'session.rs'))),
  'git-menu-commit-file': tab('', async (page) => {
    await row(page, 1).click();
    await page.locator('[data-git-details] [data-file-row]').first().waitFor();
    await menuOf(page, page.locator('[data-git-details] [data-file-row]').first());
  }),
  // A commit's files are compact rows with no Edit of their own (the uncommitted changes have it);
  // the menu of one the work tree has not (src/lib.rs of the older commits) has no Open file either.
  'git-commit-file-edit': tab('', async (page) => {
    const files = page.locator('[data-git-details] [data-file-row]');
    const edits = () =>
      files.evaluateAll((rows) => rows.filter((r) => r.querySelector('[data-row-extra]') !== null).length);
    await row(page, 1).click();
    await files.first().waitFor();
    await pause(page, 300);
    same('no Edit on a commit’s files', await edits(), 0);
    // The second row is the stash; the third a commit whose file the work tree has not.
    await row(page, 3).click();
    const gone = page.locator('[data-git-details] [data-file-row="staged src/lib.rs"]');
    await gone.waitFor();
    await pause(page, 300);
    await menuOf(page, gone);
    same('Open file in its menu', await page.getByRole('menuitem', { name: 'Open file' }).count(), 0);
  }),
  // The first tab's words and the foot's link start where the content does, 20 px inside the
  // dialog's 1 px edge; the row of tabs and its line reach the edges.
  'git-dialog-add-remote': {
    ...refsTab('git-local', async (page) => {
      await page.locator('[data-ref-row="addRemote"]').click();
      await page.locator('[data-remote-repo]').first().waitFor({ timeout: 5000 });
      await pause(page, 400);
    }, 'remote'),
    sizes: {
      'the row of tabs': { at: '[data-remote-tabs]', of: '[data-add-remote]', h: 41, x: 1, right: 1 },
      'the first tab': { at: '[data-remote-tabs] > :first-child', of: '[data-add-remote]', h: 40, x: 11 },
      'the foot’s link': { at: '[data-remote-options]', of: '[data-add-remote]', x: 21 },
    },
  },
  // Add a remote from the Remote group's menu: the parent of the fork origin is is suggested, and
  // stands chosen as upstream; sreed/atlas is origin already.
  'git-dialog-add-remote-pick': refsTab('', async (page) => {
    await addRemote(page);
    await page.locator('input[data-remote-search]').fill('atlas');
    await pause(page, 300);
    const name = await page.locator('input[data-remote-name]').inputValue();
    same('the name of the fork’s parent', name, 'upstream');
  }),
  // The integrations and their owners beside the search, in one menu.
  'git-dialog-add-remote-sources': refsTab('', async (page) => {
    await addRemote(page);
    await page.locator('[data-remote-sources]').click();
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 300);
  }),
  // The foot's line opened: the kind of address, the address, and the fetch after adding.
  'git-dialog-add-remote-options': refsTab('', async (page) => {
    await addRemote(page);
    await page.locator('[data-remote-options]').click();
    await page.locator('[data-remote-address]').waitFor();
    await pause(page, 300);
  }),
  // New repository for loontail-labs, the owner the list shows, which the host refuses.
  'git-dialog-add-remote-create': refsTab('git-error:cannotCreate', async (page) => {
    await addRemote(page);
    await page.locator('[data-remote-sources]').click();
    await page.getByRole('menuitemradio').filter({ hasText: 'loontail-labs' }).click();
    await page.getByRole('tab', { name: 'New repository' }).click();
    await page.locator('[data-remote-form]').waitFor();
    await page.locator('[data-remote-submit]').click();
    await page.locator('[data-remote-form] [role="alert"]').waitFor({ timeout: 5000 });
    await pause(page, 300);
  }),
  'git-dialog-add-remote-expired': refsTab('', async (page) => {
    await addRemote(page);
    await page.locator('[data-remote-sources]').click();
    await page.getByRole('menuitemradio').filter({ hasText: 'The sign-in has expired' }).click();
    await page.locator('[data-remote-state="signedOut"]').waitFor();
    await pause(page, 300);
  }),
  'git-dialog-add-remote-address': refsTab('', async (page) => {
    await addRemote(page);
    await page.getByRole('tab', { name: 'By address' }).click();
    await page.locator('[data-remote-address-pane] [data-git-address]').fill('git@git.example.org:infra/atlas.git');
    await page.locator('[data-remote-check]').click();
    await page.locator('[data-remote-access="failed"]').waitFor({ timeout: 5000 });
    await pause(page, 300);
  }),
  'git-dialog-add-remote-failed': refsTab('git-remotes:failed', async (page) => {
    await addRemote(page);
    const skipped = page.locator('[data-remote-skipped="h-personal-gitlab"]');
    await skipped.waitFor({ timeout: 5000 });
    await skipped.scrollIntoViewIfNeeded();
    await pause(page, 300);
  }),
  // Publish is Add a remote on New repository, the push of the branch ticked.
  'git-dialog-publish': tab('git-local', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-new-name]').waitFor({ timeout: 5000 });
    await page.locator('[data-remote-options]').click();
    await pause(page, 400);
    same('the push is ticked', await page.locator('[data-remote-push] [aria-checked="true"], [data-remote-push][aria-checked="true"]').count(), 1);
    same('it publishes', (await page.locator('[data-remote-submit]').textContent())?.trim(), 'Publish');
  }),
  'git-dialog-address': refsTab('', async (page) => {
    await remotesMenu(page);
    await choose(page, 'Edit address');
    await page.locator('[data-git-address]').fill('https://me:secret@github.com/sreed/atlas');
    await pause(page, 200);
  }),
  'git-dialog-remove-remote': refsTab('', async (page) => {
    await remotesMenu(page);
    await choose(page, 'Remove…');
  }),
  'git-dialog-rename': refsTab('', async (page) => {
    await page.locator('[data-ref-row="local task/git-hunks"]').click();
    await press(page, 'F2');
    await pause(page, 300);
  }),
  // Delete branch asks once: the core's question, which names commits only when some would go.
  'git-dialog-delete': refsTab('', async (page) => {
    await page.locator('[data-ref-row="local task/portability"]').click();
    await press(page, 'Delete');
    await page.locator('[role="alertdialog"]').waitFor();
    await pause(page, 300);
    same('one dialog', await page.locator('[role="alertdialog"]').count(), 1);
    same('no lost commits', await page.getByText('These commits are only on this branch.').count(), 0);
  }),
  'git-dialog-unmerged': refsTab('', async (page) => {
    await page.locator('[data-ref-row="local task/git-hunks"]').click();
    await press(page, 'Delete');
    await page.getByText('These commits are only on this branch.').waitFor();
    await pause(page, 300);
    same('one dialog', await page.locator('[role="alertdialog"]').count(), 1);
  }),
  'git-delete-branch': refsTab('', async (page) => {
    await page.locator('[data-ref-row="local task/portability"]').click();
    await press(page, 'Delete');
    await page.locator('[role="alertdialog"]').getByRole('button', { name: 'Delete' }).click();
    await page.locator('[role="alertdialog"]').waitFor({ state: 'detached', timeout: 5000 });
    await pause(page, 500);
    same('the branch is gone', await page.locator('[data-ref-row="local task/portability"]').count(), 0);
  }),
  'git-dialog-discard': tab('', async (page) => {
    await menuOf(page, row(page, 0));
    await choose(page, 'Discard all');
  }),
  'git-dialog-stash': tab('', async (page) => {
    await menuOf(page, row(page, 0));
    await choose(page, 'Stash with a message');
  }),
  'git-dialog-rename-stash': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row^="stash"]'));
    await choose(page, 'Rename');
  }, 'stashes'),
  'git-dialog-drop': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row^="stash"]'));
    await choose(page, 'Drop');
  }, 'stashes'),
  'git-dialog-tag': tab('', async (page) => {
    await menuOf(page, row(page, 3));
    await choose(page, 'New tag here');
  }),
  'git-dialog-delete-tag': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row^="tag"]'));
    await choose(page, 'Delete');
  }, 'tags'),
  // Reset main to this commit: beside its row, soft, mixed and hard, each with a line of its own.
  ...Object.fromEntries(
    [
      ['git-menu-reset', ''],
      ['git-menu-reset-light', 'theme:light'],
    ].map(([name, look]) => [
      name,
      tab(look, async (page) => {
        await menuOf(page, row(page, 3));
        await page.getByRole('menuitem', { name: 'Reset main to this commit' }).hover();
        await page.getByRole('menuitem', { name: /^Hard…/ }).waitFor();
        await pause(page, 300);
        same('the choices', await page.locator('[data-overlay="menu"]').count(), 2);
      }),
    ]),
  ),
  // A commit main does not contain: Revert stays where it was, off, its reason in its tooltip, also
  // after the commit's read comes back.
  'git-menu-revert-off': tab('', async (page) => {
    await ready(page);
    await menuOf(page, page.locator('[data-git-row]', { hasText: 'Stage by hunk in the Git panel' }));
    const revert = page.getByRole('menuitem', { name: 'Revert commit' });
    same('off', await revert.getAttribute('aria-disabled'), 'true');
    const at = await revert.boundingBox();
    await revert.hover();
    await pause(page, 1500);
    same('still there', (await revert.boundingBox())?.y, at?.y);
    same('its reason', await revert.getAttribute('aria-description'), 'main does not contain this commit: there is nothing to take back');
  }),
  // A commit no name is at: main rebases onto it, the row naming its first digits.
  'git-menu-rebase': tab('', async (page) => {
    await ready(page);
    await menuOf(page, page.locator('[data-git-row]', { hasText: 'Add a resize test' }));
    const rebase = page.getByRole('menuitem', { name: /^Rebase main onto [0-9a-f]{7}$/u });
    same('one row', await rebase.count(), 1);
    same('on', await rebase.getAttribute('aria-disabled'), 'false');
    await rebase.hover();
    await pause(page, 300);
  }),
  // Several commits, by Ctrl+click: the right column lists them under how many they are, their menu
  // has what applies, the same in the head's More actions.
  'git-several': tab('', async (page) => {
    await row(page, 1).click();
    await pause(page, 200);
    await row(page, 3).click({ modifiers: ['Control'] });
    await page.locator('[data-git-column] [data-git-several]').waitFor();
    same('how many', await words(page, '[data-git-column-head] [data-cut-text]'), '2 commits');
    const names = () => page.locator('[data-overlay="menu"] [role="menuitem"]').allInnerTexts();
    await page.locator('[data-git-column-head] [data-git-column-more]').click();
    await page.locator('[role="menu"]').waitFor();
    const own = await names();
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await menuOf(page, row(page, 3));
    same('what applies to both', await page.getByRole('menuitem', { name: 'Squash 2 commits…' }).count(), 1);
    same('the head’s menu', own, await names());
  }),
  // A commit of three people over many folders (13 A): the names at it among its facts, its author
  // with its co-authors on one line, its files as a list with their folders, or as their tree (kept).
  ...Object.fromEntries(
    ['list', 'tree'].map((shape) => [
      `git-commit-${shape}`,
      tab('', async (page) => {
        await page.locator('[data-git-rows] [data-git-row]', { hasText: 'Portability audit and plan' }).click();
        const pane = page.locator('[data-git-column] [data-git-details]');
        await pane.locator('[data-git-files] [data-file-row]').first().waitFor();
        const words = async (at) => (await pane.locator(at).textContent())?.replace(/\s+/gu, ' ').trim();
        same('who with', await words('[data-git-co-authors]'), 'Lee Park and Sam Reed');
        // Short of room the co-authors' names give way first: the author's stays whole.
        same(
          'the author cut',
          await pane.locator('[data-git-author] [data-cut-text]').first().getAttribute('data-cut'),
          null,
        );
        same(
          'the names at it, whole',
          await pane
            .locator('[data-git-fact="refs"] [data-ref]')
            .evaluateAll((all) => all.map((el) => el.textContent?.trim())),
          ['task/portability'],
        );
        await pane.getByRole('radio', { name: shape === 'tree' ? 'Tree' : 'List' }).click();
        await pause(page, 300);
        same('the shape', await pane.locator('[data-git-tree]').count(), shape === 'tree' ? 1 : 0);
        if (shape === 'tree') {
          const tree = pane.locator('[data-git-tree]');
          same(
            'the folders',
            await tree.locator('[data-tree-folder]').evaluateAll((all) => all.map((el) => el.textContent?.trim())),
            ['apps/desktop/src-tauri/src/platform', 'crates', 'adapter/src', 'pty/src', 'docs/portability', 'scripts'],
          );
          // The keys go down the rows; Left folds the folder of the row.
          await tree.focus();
          await press(page, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft');
          same('folded', await tree.locator('[data-tree-folder="crates"]').getAttribute('aria-expanded'), 'false');
          await press(page, 'ArrowRight');
        }
        await page.locator('[data-measure="git-toolbar"]').hover({ position: { x: 400, y: 22 } });
        await pause(page, 300);
      }),
    ]),
  ),
  // A commit's file whose diff shows: its row a plate 6 round across the files' card, which is no
  // card (no border, 8 px from the column's edges), as a selected row of Files and Search; a row the
  // pointer is on, and in the tree a folder's. In the list the first file, in the tree the first
  // file under the first folder, which the pointer is on.
  ...Object.fromEntries(
    ['list', 'tree'].flatMap((shape) =>
      [
        ['', ''],
        ['-light', 'theme:light'],
      ].map(([suffix, flags]) => [
        `git-commit-${shape}-picked${suffix}`,
        tab(flags, async (page) => {
          await page.locator('[data-git-rows] [data-git-row]', { hasText: 'Portability audit and plan' }).click();
          const pane = page.locator('[data-git-column] [data-git-details]');
          await pane.locator('[data-git-files] [data-file-row]').first().waitFor();
          await pane.getByRole('radio', { name: shape === 'tree' ? 'Tree' : 'List' }).click();
          await pause(page, 300);
          const file = pane.locator('[data-git-files] [data-file-row]').first();
          await (shape === 'tree' ? file : file.locator('button').first()).click();
          await page.locator('[data-git-file]').waitFor({ timeout: 10_000 });
          same('the file shows', await file.getAttribute('aria-selected'), 'true');
          const card = await pane.locator('[data-git-files] [data-card]').boundingBox();
          const box = await file.boundingBox();
          same('across the card', [Math.round(box?.x ?? 0), Math.round(box?.width ?? 0)], [
            Math.round(card?.x ?? 0),
            Math.round(card?.width ?? 0),
          ]);
          const other =
            shape === 'tree'
              ? pane.locator('[data-git-files] [data-tree-folder]').first()
              : pane.locator('[data-git-files] [data-file-row]').nth(2);
          await other.hover();
          await pause(page, 300);
        }),
      ]),
    ),
  ),
  // Several commits of one branch: how many, on what, by whom, when; their files together.
  'git-several-files': tab('', async (page) => {
    const pick = (subject) => page.locator('[data-git-rows] [data-git-row]', { hasText: subject });
    await pick('Stage by hunk in the Git panel').click();
    await pause(page, 200);
    await pick('Commit box keeps the draft').click({ modifiers: ['Control'] });
    const pane = page.locator('[data-git-column] [data-git-several]');
    await pane.locator('[data-git-files] [data-file-row]').first().waitFor();
    same('the facts', (await pane.locator('[data-git-several-facts]').innerText()).split('·')[0]?.trim(), 'on task/git-hunks');
    const hint = await pane.locator('[data-git-several-menu]').innerText();
    await menuOf(page, pick('Commit box keeps the draft'));
    const items = await page.locator('[role="menu"] [role="menuitem"]').allInnerTexts();
    same('the menu it names', hint, `Right-click a selected row: ${items.map((i) => i.trim()).join(', ')}.`);
    await page.keyboard.press('Escape');
    await pause(page, 300);
  }),
  // One run of a line (HEAD and the commit below it): its files and their diffs are the run's as a
  // whole, and the pane says so; commits of two lines are each file's newest change, said too.
  ...Object.fromEntries(
    [
      ['range', 'Add a resize test', 'range'],
      ['apart', 'Stage by hunk in the Git panel', 'commit'],
    ].map(([shape, other, kind]) => [
      `git-several-${shape}`,
      tab('', async (page) => {
        const pick = (subject) => page.locator('[data-git-rows] [data-git-row]', { hasText: subject });
        await pick('Clamp terminal resize to the runtime limits').click();
        await pause(page, 200);
        await pick(other).click({ modifiers: ['Control'] });
        const pane = page.locator('[data-git-column] [data-git-several]');
        await pane.locator(`[data-git-several-diff="${shape}"]`).waitFor();
        await pane.locator('[data-git-files] [data-file-row] button').first().click();
        await page.locator(`[data-git-file-source="${kind}"]`).waitFor();
        await pause(page, 300);
      }),
    ]),
  ),
  // A branch that is not checked out and follows origin: Pull, what it follows, and that taken away.
  'git-menu-local-other': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row="local task/usage-ring"]'));
    for (const name of ['Pull', 'Set upstream…', 'Unset upstream'])
      same(name, await page.getByRole('menuitem', { name, exact: true }).count(), 1);
  }),
  // What a branch follows: the remotes' branches, found by what is typed, the one it follows marked.
  'git-dialog-upstream': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row="local task/usage-ring"]'));
    await choose(page, 'Set upstream…');
    const list = page.locator('[role="dialog"] [data-pick-row]');
    await list.first().waitFor();
    same('the branches', await list.evaluateAll((all) => all.map((r) => r.dataset.value)), [
      'origin/main',
      'origin/task/usage-ring',
    ]);
    await pause(page, 300);
  }),
  // Squash: their messages, oldest first, to change.
  'git-dialog-squash': tab('', async (page) => {
    await row(page, 1).click();
    await pause(page, 200);
    await row(page, 3).click({ modifiers: ['Control'] });
    await page.locator('[data-git-column] [data-git-several]').waitFor();
    await menuOf(page, row(page, 3));
    await choose(page, 'Squash 2 commits…');
    await page.locator('[data-git-squash] textarea').waitFor();
    await pause(page, 300);
  }),
  // Discard changes asks first while there are changes it would write over, and says how many.
  'git-dialog-move': tab('', async (page) => {
    await menuOf(page, row(page, 3));
    await page.getByRole('menuitem', { name: 'Reset main to this commit' }).hover();
    await page.getByRole('menuitem', { name: /^Hard…/ }).click();
    await page.locator('[role="alertdialog"]').waitFor();
    await pause(page, 300);
  }),
  // With nothing uncommitted a hard reset still asks: the commits after it leave the branch.
  'git-dialog-reset-hard': tab('git-clean', async (page) => {
    await ready(page);
    await menuOf(page, row(page, 2));
    await page.getByRole('menuitem', { name: 'Reset main to this commit' }).hover();
    await page.getByRole('menuitem', { name: /^Hard…/ }).click();
    const ask = page.locator('[role="alertdialog"]');
    await ask.waitFor();
    await pause(page, 300);
    same('the question', /^Reset main to [0-9a-f]{7}, hard\?/u.test(await ask.innerText()), true);
  }),
  'git-dialog-clone': tab('git-none', async (page) => {
    await page.getByRole('button', { name: 'Clone into this folder…' }).click();
    await page.locator('[data-git-address]').fill('https://github.com/sreed/atlas.git');
    await pause(page, 400);
  }),
  // The profile button shows the profile the core gives a clone of the address: only Work is
  // connected to the company's GitHub. Its ring stands in the column of Address.
  'git-dialog-clone-work': tab('git-none', async (page) => {
    await page.getByRole('button', { name: 'Clone into this folder…' }).click();
    await page.locator('[data-git-address]').fill('https://github.work.example/team/infra.git');
    await pause(page, 400);
    const chip = page.locator('[data-clone-profile] [data-identity-picker]');
    same('the profile', await chip.getAttribute('aria-label'), 'Commit and push as Work');
    const edges = await page.evaluate(() => {
      const label = [...document.querySelectorAll('[role="dialog"] label')].find(
        (l) => l.textContent?.trim() === 'Address',
      );
      const ring = document.querySelector('[data-clone-profile] [data-identity]');
      return [label, ring].map((el) => Math.round(el?.getBoundingClientRect().left ?? -1));
    });
    same('the ring’s left edge', edges[1], edges[0]);
  }),
  // Add a Git profile over Clone: New profile stands over it, and the profile made is the pick.
  'git-dialog-clone-new-profile': tab('git-none', async (page) => {
    await page.getByRole('button', { name: 'Clone into this folder…' }).click();
    await page.locator('[data-git-address]').fill('https://github.com/sreed/atlas.git');
    await pause(page, 300);
    await page.locator('[data-clone-profile] [data-identity-picker]').click();
    await page.getByRole('menuitem', { name: 'Add a Git profile' }).click();
    await page.locator('[data-new-profile="label"]').first().waitFor();
    await pause(page, 400);
    const top = await page.evaluate(() =>
      document.elementFromPoint(720, 450)?.closest('[role="dialog"]')?.getAttribute('aria-labelledby'),
    );
    const title = top ? await page.locator(`[id="${top}"]`).textContent() : null;
    same('the dialog on top', title?.trim(), 'New Git profile');
    await page.keyboard.type('Client');
    await press(page, 'Enter');
    await pause(page, 600);
    same(
      'the profile',
      await page.locator('[data-clone-profile] [data-identity-picker]').getAttribute('aria-label'),
      'Commit and push as Client',
    );
  }),
  'git-dialog-cloning': tab('git-none,git-running', async (page) => {
    await page.getByRole('button', { name: 'Clone into this folder…' }).click();
    await page.locator('[data-git-address]').fill('https://github.com/sreed/atlas.git');
    await page.getByRole('button', { name: 'Clone', exact: true }).click();
    await pause(page, 600);
  }),
  // ---- What reaches a remote ----
  ...each('git-prompt', ['passphrase', 'pin', 'host'], (kind) =>
    tab(`git-prompt:${kind}`, async (page) => {
      await tool(page, 'fetch').click();
      await page.locator('[role="dialog"], [role="alertdialog"]').waitFor({ timeout: 5000 });
      await pause(page, 900);
    }),
  ),
  'git-prompt-answered': tab('git-prompt:passphrase', async (page) => {
    await tool(page, 'fetch').click();
    await page.locator('[data-git-prompt]').fill('correct horse');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.locator('[data-git-prompt]').waitFor({ state: 'detached', timeout: 5000 });
    await pause(page, 600);
  }),
  'git-prompt-cancelled': tab('git-prompt:host', async (page) => {
    await tool(page, 'fetch').click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator(FAILED).first().waitFor({ timeout: 5000 });
    await pause(page, 300);
  }),
  'git-dialog-publish-hosts': tab('git-local', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-new-name]').waitFor({ timeout: 5000 });
    // Another integration that makes repositories: the form is of that one.
    await page.locator('[data-remote-on]').click();
    await page.getByRole('menuitemradio').filter({ hasText: 'GitLab' }).first().click();
    await page.locator('[data-remote-new-name]').waitFor({ timeout: 5000 });
    await pause(page, 400);
  }),
  'git-dialog-publish-owner': tab('git-local', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-owner-select]').click();
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 400);
  }),
  // No integration makes a repository: an address, pushed to; New repository says why.
  'git-dialog-publish-none': tab('git-local,git-remotes:none', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-pane="address"]').waitFor({ timeout: 5000 });
    await page.locator('[data-remote-options]').click();
    await pause(page, 400);
    same('the push is offered', await page.locator('[data-remote-push]').count(), 1);
    same(
      'New repository says why',
      await page.getByRole('tab', { name: 'New repository' }).getAttribute('aria-description'),
      'No integration of the profile can create repositories',
    );
  }),
  'git-dialog-publish-failed': tab('git-local,git-remotes:failed', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-new-name]').waitFor({ timeout: 5000 });
    await pause(page, 400);
  }),
  // The host has the name: it says so where it was typed, and offers the next one.
  'git-dialog-publish-taken': tab('git-local,git-error:repoExists', async (page) => {
    await tool(page, 'publish').click();
    await page.locator('[data-remote-new-name]').waitFor({ timeout: 5000 });
    await page.locator('[data-remote-submit]').click();
    await page.getByText('There is already a repository with this name').waitFor({ timeout: 5000 });
    await pause(page, 400);
    same('the next name', (await page.locator('[data-remote-free-name]').textContent())?.trim(), 'Use atlas-2');
  }),  'git-dialog-worktree': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row="local task/usage-ring"]'));
    await choose(page, 'New worktree from task/usage-ring');
    await pause(page, 600);
  }),
  // Without a name Create says what it waits for in its tooltip; the foot has no words of it.
  'git-dialog-worktree-empty': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row="local task/usage-ring"]'));
    await choose(page, 'New worktree from task/usage-ring');
    await page.locator('[data-worktree-branch]').fill('');
    const create = page.locator('[role="dialog"] button[type="submit"][data-why]');
    await create.waitFor();
    same('no words at the foot', await page.locator('[data-dialog-why]').count(), 0);
    await create.hover();
    await pause(page, 700);
  }),
  // An existing branch, and the new chat in it ticked (Git offers it; New chat starts in it anyway).
  'git-dialog-worktree-existing': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row="local task/usage-ring"]'));
    await choose(page, 'New worktree from task/usage-ring');
    await page.getByRole('radio', { name: 'Existing branch' }).click();
    await page.locator('[data-worktree-chat]').click();
    await pause(page, 400);
  }),
  // New chat on a Monolith worktree's row: New chat with that worktree picked on its branch plate.
  'git-worktree-new-chat': refsTab('git-worktree,worktree', async (page) => {
    await menuOf(page, page.locator('[data-ref-row^="worktree"][data-ref-row$="git-hunks"]'));
    await choose(page, 'New chat here');
    await page.locator('[data-new-chat]').waitFor();
    await pause(page, 600);
  }, 'worktrees'),
  // Changes beside that New chat shows the worktree it starts in, as Files and its branch plate do.
  'git-worktree-new-chat-changes': checked(
    'git-worktree-new-chat-changes',
    `${TABS},git-worktree`,
    async (page) => {
      await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
      await pause(page, 700);
      await openRefs(page, 'worktrees');
      await menuOf(page, page.locator('[data-ref-row^="worktree"][data-ref-row$="git-hunks"]'));
      await choose(page, 'New chat here');
      await page.locator('[data-new-chat]').waitFor();
      same(
        'the branch plate',
        await page.locator('[data-new-chat] [data-chip="start"]').getAttribute('aria-label'),
        'Starts in: git-hunks',
      );
      // The column is one for every tab: Changes, open beside Git, is there beside New chat too.
      const changes = page.locator('[data-panel-button="changes"]').first();
      if ((await changes.getAttribute('aria-pressed')) !== 'true') await changes.click();
      const repository = page.locator('[data-panel="changes"] [data-git-repository]');
      await repository.waitFor();
      await pause(page, 600);
      same('the checkout', (await repository.locator('[data-git-repo-name]').first().textContent())?.trim(), 'git-hunks');
    },
  ),
  'git-dialog-remove-worktree': refsTab('', async (page) => {
    await menuOf(page, page.locator('[data-ref-row^="worktree"][data-ref-row$="portability"]'));
    await choose(page, 'Remove…');
    await page.locator('[data-worktree-check]').first().waitFor();
    await pause(page, 300);
  }, 'worktrees'),
  // A worktree Monolith did not make: the core asks with its checks, and the click answers them.
  'git-remove-worktree': refsTab('', async (page) => {
    const rows = page.locator('[data-ref-row^="worktree"]');
    same('two worktrees', await rows.count(), 2);
    await menuOf(page, page.locator('[data-ref-row^="worktree"][data-ref-row$="git-hunks"]'));
    await choose(page, 'Remove…');
    await page.locator('[data-worktree-check="outsideSessions"] [role="checkbox"]').click();
    await page.locator('[data-worktree-remove]').waitFor();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator('[data-worktree-remove]').waitFor({ state: 'detached', timeout: 5000 });
    await pause(page, 500);
    await openRefs(page, 'worktrees');
    same('one worktree left', await rows.count(), 1);
  }, 'worktrees'),

  // ---- What the controls do ----
  'git-controls': tab('', async (page) => {
    const texts = (selector) => page.locator(selector).allInnerTexts();
    const names = async (group) =>
      (await texts(`[data-git-pane="tab"] [data-git-files="${group}"] [data-file-row] button:first-child`)).map(
        (text) => text.split('\n')[1],
      );
    await ready(page);
    // Staging moves the row at once, and back.
    await fileRow(page, 'tab', 'lib.rs').getByRole('button', { name: 'Stage', exact: true }).click();
    same('staged', (await names('Staged')).includes('lib.rs'), true);
    await pause(page, 300);
    await page.locator('[data-git-pane="tab"]').getByRole('button', { name: 'Unstage all' }).click();
    await pause(page, 300);
    same('nothing staged', await page.locator('[data-git-pane="tab"] [data-git-files="Staged"]').count(), 0);
    same('Commit is off', await page.locator('[data-git-pane="tab"] [data-git-commit]').getAttribute('aria-disabled'), 'true');
    await page.locator('[data-git-pane="tab"]').getByRole('button', { name: 'Stage all', exact: true }).click();
    await pause(page, 300);
    // A commit empties the box and stands first in the graph: a clean work tree has no row of its
    // own over HEAD.
    const changes = async () => (await row(page, 0).innerText()).startsWith('Uncommitted changes');
    const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
    await box.fill('Commit from the scene');
    await box.press('Control+Enter');
    await pause(page, 600);
    same('the box', await box.inputValue(), '');
    same('the graph', (await row(page, 0).innerText()).includes('Commit from the scene'), true);
    same('no row of changes', await changes(), false);
    // Undo takes it back, with its message, and Redo does it again.
    await tool(page, 'undo').click();
    await pause(page, 500);
    same('undone', await changes(), true);
    same('the commit is gone', (await row(page, 1).innerText()).includes('Commit from the scene'), false);
    same('its message', await box.inputValue(), 'Commit from the scene');
    await tool(page, 'redo').click();
    await pause(page, 500);
    same('redone', (await row(page, 0).innerText()).includes('Commit from the scene'), true);
    same('the box after Redo', await box.inputValue(), '');
    // A branch is made and checked out.
    await tool(page, 'branch').click();
    await page.locator('[data-git-new-branch] input').fill('scene/new');
    await press(page, 'Enter');
    await pause(page, 500);
    await openRefs(page);
    same('the branch', (await texts('[data-git-refs] [data-ref-current]'))[0].includes('scene/new'), true);
    // Stash and Pop. A double click checks out, and the refs give way.
    await page.locator('[data-ref-row="local main"]').dblclick();
    await pause(page, 500);
    same('the refs closed', await page.locator('[data-git-refs-pop]').count(), 0);
    await openRefs(page);
    same('back on main', (await texts('[data-git-refs] [data-ref-current]'))[0].includes('main'), true);
    await press(page, 'Escape');
    await tool(page, 'pop').click();
    await pause(page, 500);
    // Double-click picked the branch's commit: its changes show on the first row.
    await row(page, 0).click();
    await pause(page, 200);
    same('popped', (await names('Changes')).length + (await names('Staged')).length > 0, true);
    await tool(page, 'stash').click();
    await pause(page, 500);
    same('stashed', await changes(), false);
    // Push has nothing left to send: it stays a tool that acts, its tooltip says so.
    await tool(page, 'push').click();
    await pause(page, 500);
    same('pushed', await tool(page, 'push').getAttribute('data-tip-note'), 'Nothing to push: main is even with origin/main');
    same('Push still acts', await tool(page, 'push').getAttribute('aria-disabled'), null);
  }),
  'git-keys': tab('', async (page) => {
    // The right column beside the tab, whatever pane it shows, is `gitColumn`.
    const focus = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (el?.closest('aside[data-panel]')) return 'gitColumn';
        const part = el?.closest('[data-git-refs], [data-git-graph], [data-git-file]');
        return (
          el?.dataset.gitTool ??
          Object.keys(part?.dataset ?? {}).find((k) => /^git(Refs|Graph|File)$/u.test(k)) ??
          'nowhere'
        );
      });
    const selected = async () =>
      (await page.locator('[data-git-rows] [aria-selected="true"]').getAttribute('data-git-row')) ?? '';
    await ready(page);
    await row(page, 0).click();
    await page.locator('[data-git-rows]').focus();
    await press(page, 'ArrowDown', 'ArrowDown');
    const second = await selected();
    same('two rows down', second !== 'work' && second !== '', true);
    await press(page, 'Home');
    same('Home', await selected(), 'work');
    await press(page, 'End');
    same('the last commit', (await page.locator('[data-git-details] h2').innerText()) === 'Accounts per chat', true);
    const last = await selected();
    await press(page, 'Enter');
    same('Enter goes to the column', await focus(), 'gitColumn');
    // Esc in the column goes back to the graph's rows, the commit still selected; there Esc goes
    // back to the first row.
    await press(page, 'Escape');
    same('Esc goes back to the rows', [await selected(), await focus()], [last, 'gitGraph']);
    await press(page, 'Escape');
    same('Esc goes to the first row', [await selected(), await focus()], ['work', 'gitGraph']);
    // F6 goes round the graph and the column, from the column too; Shift+F6 back.
    await press(page, 'F6');
    same('F6', await focus(), 'gitColumn');
    await press(page, 'F6');
    same('F6 in the column goes on to the graph', await focus(), 'gitGraph');
    await press(page, 'Shift+F6');
    same('Shift+F6 in the graph to the column', await focus(), 'gitColumn');
    await press(page, 'Shift+F6');
    same('Shift+F6 in the column to the graph', await focus(), 'gitGraph');
    // Alt+F: Filters, its filter with the focus; ↓ goes into the local branches' list, the graph
    // following; ← to the rail, whose ↓ shows the next group, → back into its list.
    await press(page, 'Alt+KeyF');
    await page.locator('[data-git-refs-pop] [data-git-refs-side="local"]').waitFor();
    same('the filter has the focus', await page.evaluate(() => document.activeElement?.tagName), 'INPUT');
    await press(page, 'ArrowDown', 'ArrowDown');
    same('a ref selects its commit', (await selected()).length, 40);
    await press(page, 'ArrowLeft', 'ArrowDown');
    same('the rail shows Remote', await page.locator('[data-git-refs-side="remote"]').count(), 1);
    await press(page, 'ArrowRight');
    same('into its list', await page.evaluate(() => document.activeElement?.getAttribute('role')), 'listbox');
    await page.keyboard.type('tag');
    same('typing filters', await page.getByPlaceholder('Find a branch').inputValue(), 'tag');
    // Esc clears the filter, then closes Filters; the focus goes back to the graph.
    await press(page, 'Escape', 'Escape');
    same('the refs closed', await page.locator('[data-git-refs-pop]').count(), 0);
    // Alt+B: the branch menu at the Branch tool.
    await page.locator('[data-git-rows]').focus();
    await press(page, 'Alt+KeyB');
    await page.locator('[data-git-branches]').waitFor();
    await press(page, 'Escape');
    // The files of the first row: Space stages, Enter shows the diff, Esc goes back.
    await row(page, 0).click();
    const first = fileRow(page, 'tab', 'session.rs').locator('button').first();
    await first.focus();
    await press(page, 'Space');
    await pause(page, 300);
    same(
      'Space stages',
      await page.locator('[data-git-files="Staged"] [data-file-row]', { hasText: 'session.rs' }).count(),
      1,
    );
    await page.locator('[data-git-files="Changes"] [data-file-row] button').first().focus();
    await press(page, 'Enter');
    await page.locator('[data-git-diff]').waitFor();
    // Esc in the right column goes to what stands in the graph's place, the file; there it goes back
    // to the graph.
    await press(page, 'Escape');
    same('Esc to the file', [await page.locator('[data-git-diff]').count(), await focus()], [1, 'gitFile']);
    await press(page, 'Escape');
    same('back to the graph', await page.locator('[data-git-rows]').count(), 1);
    // The graph's head is one Tab stop, the arrows from tool to tool, Home and End to its ends: Fetch
    // first, Find last. Shift+Tab leaves it; after it the edges of the columns, each once, then the
    // rows, then the right column's edge and the column.
    await tool(page, 'fetch').focus();
    await press(page, 'ArrowRight');
    same('the next tool', await focus(), 'pull');
    await press(page, 'End');
    same('the last tool', await focus(), 'find');
    await press(page, 'Home');
    same('the first tool', await focus(), 'fetch');
    await press(page, 'Shift+Tab');
    same(
      'Shift+Tab leaves the head',
      await page.evaluate(() => Boolean(document.activeElement?.closest('[data-git-tool], [data-git-tools]'))),
      false,
    );
    await press(page, 'Tab');
    same('back on its tool', await focus(), 'fetch');
    const stops = [];
    for (let i = 0; i < 12 && stops.at(-1) !== 'gitColumn'; i++) {
      await press(page, 'Tab');
      stops.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          if (el?.hasAttribute('data-column-resize')) return `edge ${el.getAttribute('data-column-resize')}`;
          const gap = el?.closest('[data-git-edge]')?.getAttribute('data-git-edge');
          if (gap) return `gap ${gap}`;
          if (el?.closest('[data-island-gap]')) return 'gap column';
          if (el?.closest('[data-git-rows]')) return 'rows';
          if (el?.closest('aside[data-panel]')) return 'gitColumn';
          return el?.outerHTML.slice(0, 80) ?? 'nowhere';
        }),
      );
    }
    // Each edge of the columns once: with the table's head row, its edges before the rows.
    const edges = stops.filter((at) => at.startsWith('edge '));
    same('each edge once', new Set(edges).size, edges.length);
    const headed = (await page.locator('[data-git-graph-head]').count()) > 0;
    same(
      'then the rows, the right column’s edge and the column',
      stops,
      headed ? [...edges, 'rows', 'gap column', 'gitColumn'] : ['rows', ...edges, 'gap column', 'gitColumn'],
    );
  }),

  // The focus stays in the pane when its row or its group goes (2.13).
  'git-focus-moves': tab('', async (page) => {
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        const pane = el?.closest('[data-git-pane]');
        return pane ? (el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '') : 'nowhere';
      });
    await ready(page);
    await fileRow(page, 'tab', 'session.rs').getByRole('button', { name: 'Stage', exact: true }).focus();
    await press(page, 'Enter');
    await pause(page, 200);
    same('the next file’s Stage', await focused(), 'Stage');
    await page.locator('[data-git-pane="tab"]').getByRole('button', { name: 'Stage all', exact: true }).focus();
    await press(page, 'Enter');
    await pause(page, 200);
    same('the other group', await focused(), 'Unstage all');
    await press(page, 'Enter');
    await pause(page, 200);
    same('and back', await focused(), 'Stage all');
  }),

  // The end of a history read in two pages, the second one cut off by the core while its rows were
  // still on their way: every commit once, each line whole down to the first commit.
  'git-graph-end': tab('git-graph-cut', async (page) => {
    const commits = () =>
      page.evaluate(() => Number(document.querySelector('[data-git-graph]')?.dataset.gitCommits));
    const rows = page.locator('[data-git-rows]');
    await page.waitForFunction(
      () => Number(document.querySelector('[data-git-graph]')?.dataset.gitCommits) >= 20_000,
      undefined,
      { timeout: 15_000 },
    );
    for (let i = 0; i < 12; i++) {
      await rows.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await pause(page, 150);
    }
    // The rows of the read that was cut off come late.
    await pause(page, 800);
    await rows.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    same('every commit once', await commits(), 23_000);
  }),

  // ---- How long it takes (6.18) ----
  'git-perf': tab('git-big', async (page, { out }) => {
    const { writeFileSync } = await import('node:fs');
    await page.waitForFunction(
      () => Number(document.querySelector('[data-git-graph]')?.dataset.gitCommits) >= 20_000,
      undefined,
      { timeout: 15_000 },
    );
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const box = document.querySelector('[data-git-rows]');
      const times = [];
      let most = 0;
      let last = performance.now();
      for (let i = 0; i < 240; i++) {
        box.scrollTop += 100;
        const start = performance.now();
        // The page's own scroll event comes before the next frame: here at once, so that what it
        // costs (the rows that come in, their layout) is measured.
        box.dispatchEvent(new Event('scroll'));
        await Promise.resolve();
        void box.offsetHeight;
        times.push(performance.now() - start);
        await frame();
        most = Math.max(most, document.querySelectorAll('[data-git-row]').length);
        last = performance.now();
      }
      times.sort((a, b) => a - b);
      box.scrollTop = box.scrollHeight / 2;
      await frame();
      await frame();
      return { p95: times[Math.floor(times.length * 0.95)], most, last, rows: box.scrollHeight / 32 };
    });
    writeFileSync(out('git-perf.json'), JSON.stringify(result, null, 2));
    console.log(
      `ui-snapshot: git-perf: scroll p95 ${result.p95.toFixed(1)} ms, at most ${result.most} rows of ${Math.round(result.rows)}`,
    );
    if (result.p95 > 8 || result.most > 60) throw new Error(`scroll p95 ${result.p95} ms, ${result.most} rows`);
  }),
  'git-perf-files': tab('git-many', async (page) => {
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const box = document.querySelector('[data-git-pane="tab"]');
      const times = [];
      let most = 0;
      for (let i = 0; i < 200; i++) {
        box.scrollTop += 120;
        const start = performance.now();
        box.dispatchEvent(new Event('scroll'));
        await Promise.resolve();
        void box.offsetHeight;
        times.push(performance.now() - start);
        await frame();
        most = Math.max(most, document.querySelectorAll('[data-file-row]').length);
      }
      times.sort((a, b) => a - b);
      return { p95: times[Math.floor(times.length * 0.95)], most };
    });
    console.log(`ui-snapshot: git-perf-files: scroll p95 ${result.p95.toFixed(1)} ms, at most ${result.most} rows`);
    if (result.most > 80) throw new Error(`${result.most} file rows`);
  }),
};
