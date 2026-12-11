// Scenes of one file in Git: the diff with its line strip,
// folds, Split, picked lines and their bar, the menu of lines, pictures, submodules and binary files,
// Blame in the file's tab and its card, a file's history, the row that closes its diff, a row's diff
// in a narrow file tab, a merge that stopped on conflicts and its banners, the merge tool in the Git
// tab and in a file's tab, and how a 20 000-line diff scrolls.

import { mock, pause, ref } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';
const PANELS = 'ref,open:done,tabs:git=atlas+chat,panel:changes';

/** A scene of the Git tab. */
const tab = (flags, run) =>
  mock([TABS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-git-pane="tab"] [data-file-row]').first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await run(page, tools);
  });
/** A scene of the Changes panel beside a chat. */
const panel = (flags, run) =>
  mock([PANELS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-git-pane="panel"] [data-file-row]').first().waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await run(page, tools);
  });

const fileRow = (page, where, name) =>
  page.locator(`[data-git-pane="${where}"] [data-file-row]`, { hasText: name }).first();
/** Opens a changed file's diff from a pane. */
const open = async (page, where, name) => {
  await fileRow(page, where, name).locator('button').first().click();
  await page.locator('[data-git-diff]').first().waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
const lines = (page) => page.locator('[data-git-diff] [data-diff]');
/** Blame, History or Preview of the file's header: its pill, or in a narrow column its menu's row. */
const centre = async (page, name) => {
  const pill = page.locator(`[data-git-centre="${name.toLowerCase()}"]`);
  if ((await pill.count()) > 0) return pill.click();
  await page.locator('[data-git-centre="more"]').click();
  await page.locator('[role="menu"]').getByText(name, { exact: true }).click();
};
function same(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}
const groupOf = async (page, where, group) =>
  (
    await page
      .locator(`[data-git-pane="${where}"] [data-git-files="${group}"] [data-file-row]`)
      .allInnerTexts()
  ).map((t) => t.replace(/\s+/gu, ' ').trim());

/** The words of a text, its spaces as one. */
const words = (text) => text.replace(/\s+/gu, ' ').trim();
/** The names of the ways out a conflict's row shows where it is pointed at. */
const waysOf = async (page, name) => {
  const row = fileRow(page, 'tab', name);
  await row.hover();
  await pause(page, 150);
  return row.locator('button[data-row-extra]').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')));
};
/** The merge tool of a file in conflict, opened by its row, at its first conflict. */
const openTool = async (page, name) => {
  await fileRow(page, 'tab', name).locator('button').first().click();
  await page.locator(`[data-git-conflict$="${name}"] [data-merge-head]`).first().waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
/** The tool shows this file next. */
const showing = (page, name) =>
  page.locator(`[data-git-conflict$="${name}"][data-git-merge]`).waitFor({ timeout: 10_000 });
/** The box of a conflict's hunk in A or B. */
const tick = async (page, side, n) => {
  await page.locator(`[data-merge-pane="${side}"] [data-merge-hunk="${n}"] button`).first().click();
  await pause(page, 250);
};

export const scenes = {
  // The file's tab in Diff beside the panel, with the message the picture has (2.4).
  ...ref('chd', {
    run: async (page) => {
      const box = page.locator('[data-git-pane="panel"] textarea[data-git-message]');
      await box.fill('Update the README');
      await box.blur();
      await pause(page, 200);
    },
  }),
  // The line strip and the rows of the drawn diff (2.7).
  ...ref('gitd', {
    sizes: {
      // Its words on the diff's numbers, 18 px in; its last button 16 from the end.
      'git-linebar': { h: 39, pad: '6px 16px 6px 18px' },
      'a row of the diff': {
        at: '[data-git-tab] [data-git-diff] [data-diff]',
        h: 21,
        pad: '0px 18px',
      },
      'the header of the file': {
        at: '[data-git-tab] [data-measure="git-diff-head"]',
        h: 44,
        pad: '0px 18px',
      },
    },
  }),

  'git-diff-split': tab('', async (page) => {
    // Wide enough for both sides, and for the file's folders, each a step of the Files panel's tree.
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, 'tab', 'session.rs');
    const crumbs = page.locator('[data-git-tab] [data-git-file-folder] [data-file-crumb]');
    same('the folders', await crumbs.allInnerTexts(), ['crates', 'runtime', 'src']);
    await page.getByRole('radio', { name: 'Split' }).click();
    await pause(page, 500);
    same('pairs', await page.locator('[data-git-diff] [role="option"]').count(), 9);
  }),
  // The graph's place in a 1200 px window, beside the right column, with its pills of Blame and
  // History: the name whole and the folders that fit, the first ones given way to "…".
  'git-diff-folders': tab('', async (page) => {
    await page.setViewportSize({ width: 1200, height: 820 });
    await open(page, 'tab', 'session.rs');
    await pause(page, 300);
    const folders = await page
      .locator('[data-git-tab] [data-git-file-folder] > *')
      .evaluateAll((all) => all.map((el) => el.textContent.trim()).filter(Boolean));
    same('the folders', folders, ['…', 'src']);
    if (await page.locator('[data-git-tab] [data-git-file-name][data-cut]').count())
      throw new Error('the name is cut');
  }),
  'git-diff-fold': tab('', async (page, { shot }) => {
    await open(page, 'tab', 'lib.rs');
    same('folds', await page.locator('[data-git-fold]').count(), 3);
    await shot('shut');
    await page.locator('[data-git-fold]').first().click();
    await pause(page, 400);
    same('open', (await page.locator('[data-git-fold]').first().innerText()).trim(), 'Hide unchanged lines');
  }),
  // Lines picked on their numbers go to the index; the next run is current, the panel has both sides.
  'git-diff-pick': tab('', async (page, { shot }) => {
    await open(page, 'tab', 'session.rs');
    await lines(page).locator('[data-diff-number="old"]').first().click();
    await page
      .locator('[data-git-diff] [data-diff="add"]', {
        hasText: 'last_size.store',
      })
      .locator('[data-diff-number="new"]')
      .click({ modifiers: ['Shift'] });
    await pause(page, 300);
    same('picked', await page.locator('[data-git-diff] [aria-selected="true"]').count(), 3);
    same('the button counts them', (await page.locator('[data-git-lines="stage"]').innerText()).trim(), 'Stage 3 lines');
    await shot('picked');
    await page.locator('[data-git-lines="stage"]').click();
    await page
      .locator('[data-git-files="Staged"] [data-file-row]', {
        hasText: 'session.rs',
      })
      .waitFor();
    await pause(page, 600);
    same(
      'staged',
      (await groupOf(page, 'tab', 'Staged')).find((r) => r.includes('session.rs')),
      'M session.rs crates/runtime/src +2 −1',
    );
    same(
      'left',
      (await groupOf(page, 'tab', 'Changes')).find((r) => r.includes('session.rs')),
      'M session.rs crates/runtime/src +2 −1',
    );
  }),
  // Picked lines: their number cells filled. Without a pick nothing is marked, and a commit's diff,
  // which is only read, marks nothing at all.
  'git-diff-picked': tab('', async (page) => {
    await open(page, 'tab', 'session.rs');
    same('nothing marked', await page.locator('[data-git-diff] [data-diff-picked]').count(), 0);
    same('the strip', (await page.locator('[data-git-lines="stage"]').innerText()).trim(), 'Stage this change');
    await page
      .locator('[data-git-diff] [data-diff="add"]', { hasText: 'last_size.store' })
      .locator('[data-diff-number="new"]')
      .click();
    await page
      .locator('[data-git-diff] [data-diff="add"]', { hasText: 'self.pty.resize' })
      .locator('[data-diff-number="new"]')
      .click({ modifiers: ['Shift'] });
    await pause(page, 300);
    same('picked', await page.locator('[data-git-diff] [data-diff-picked]').count(), 2);
    same('counted', (await page.locator('[data-git-lines="stage"]').innerText()).trim(), 'Stage 2 lines');
  }),
  // The keys of a diff (2.13): J to the next run, Enter stages it, Esc back to the graph.
  'git-diff-keys': tab('', async (page) => {
    await open(page, 'tab', 'session.rs');
    await page.locator('[data-git-diff] [role="listbox"]').focus();
    await page.keyboard.press('j');
    await page.keyboard.press('Enter');
    await page
      .locator('[data-git-files="Staged"] [data-file-row]', {
        hasText: 'session.rs',
      })
      .waitFor();
    await pause(page, 400);
    await page.locator('[data-git-diff] [role="listbox"]').focus();
    await page.keyboard.press('Escape');
    await page.locator('[data-git-rows]').waitFor();
  }),
  // The file's own tab from the panel: a bar over the picked lines.
  'git-diff-bar': panel('', async (page, { shot }) => {
    await open(page, 'panel', 'session.rs');
    await page
      .locator('[data-git-diff] [data-diff="add"]', {
        hasText: 'last_size.store',
      })
      .locator('[data-diff-number="new"]')
      .click();
    await page.locator('[data-git-linebar-float]').waitFor();
    await shot('bar');
    await page.locator('[data-git-linebar-float] [data-git-lines="stage"]').click();
    await page
      .locator('[data-git-files="Staged"] [data-file-row]', {
        hasText: 'session.rs',
      })
      .waitFor();
    await pause(page, 400);
  }),
  'git-diff-menu': tab('', async (page) => {
    await open(page, 'tab', 'session.rs');
    await lines(page).nth(1).click({ button: 'right' });
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 300);
  }),
  'git-diff-image': tab('git-diff-states', async (page) => {
    await open(page, 'tab', 'logo.png');
    await page.locator('[data-git-image-side="new"] img').waitFor();
    await pause(page, 400);
  }),
  'git-diff-submodule': tab('git-diff-states', async (page) => {
    await fileRow(page, 'tab', 'proto').locator('button').first().click();
    await page.locator('[data-git-submodule]').waitFor();
    await pause(page, 300);
  }),
  'git-diff-binary': tab('git-diff-states', async (page) => {
    await fileRow(page, 'tab', 'build.bin').locator('button').first().click();
    await page.getByText('This file is not text.').waitFor();
    await pause(page, 300);
  }),

  // Blame opens the file's own tab: its editor with who wrote each run.
  'git-blame': tab('', async (page, { shot }) => {
    // A 1100 px window: the file's column is narrower than 480 px.
    await page.setViewportSize({ width: 1100, height: 820 });
    await open(page, 'tab', 'session.rs');
    await shot('head');
    // The narrow column keeps Edit; Blame is in the menu beside it.
    same('Edit in the narrow column', await page.locator('[data-git-centre="edit"]').count(), 1);
    same('Blame in its menu', await page.locator('[data-git-centre="blame"]').count(), 0);
    await centre(page, 'Blame');
    await page.locator('[data-file-tab] [data-git-blame-who]').first().waitFor({ timeout: 10_000 });
    await pause(page, 400);
    await shot('lines');
    await page.locator('[data-file-tab] [data-git-blame-who]').first().hover();
    await page.locator('[data-git-blame-card]').waitFor();
    await pause(page, 300);
  }),
  // The row of the file that shows, clicked again: the graph comes back.
  'git-diff-again': tab('', async (page) => {
    await open(page, 'tab', 'session.rs');
    await fileRow(page, 'tab', 'session.rs').locator('button').first().click();
    await page.locator('[data-git-diff]').waitFor({ state: 'detached', timeout: 10_000 });
    await fileRow(page, 'tab', 'session.rs').hover();
    await pause(page, 300);
  }),
  // Beside the chat: the file is open in Edit in a kept tab; its row shows the diff in that tab, and
  // the row again gives the tab its Edit back instead of closing it.
  'git-diff-again-kept': panel('', async (page, { shot }) => {
    const row = fileRow(page, 'panel', 'session.rs');
    await row.hover();
    await row.locator('[data-row-extra]').click();
    await page.locator('[data-file-tab][data-file-mode="edit"]').waitFor({ timeout: 10_000 });
    await row.locator('button').first().click();
    await page.locator('[data-file-tab][data-file-mode="diff"]').waitFor({ timeout: 10_000 });
    await pause(page, 300);
    await shot('diff');
    await row.locator('button').first().click();
    await page.locator('[data-file-tab][data-file-mode="edit"]').waitFor({ timeout: 10_000 });
    same('session.rs tabs', await page.getByRole('tab', { name: /session\.rs/u }).count(), 1);
    await pause(page, 300);
  }),
  // A row's diff in a narrow file tab: the one pill says Diff, and its menu has Diff checked.
  'git-diff-narrow': panel('', async (page, { resize }) => {
    await resize(640, 700);
    await open(page, 'panel', 'session.rs');
    await page.locator('[data-file-tab][data-file-mode="diff"]').waitFor({ timeout: 10_000 });
    const chip = page.locator('[data-file-tab] [data-chips-one]');
    await chip.waitFor({ timeout: 10_000 });
    same('the one pill', (await chip.innerText()).trim(), 'Diff');
    // The panel lies over the tab in a window this narrow.
    await page.keyboard.press('Control+Alt+KeyB');
    await page.locator('[data-git-pane="panel"]').waitFor({ state: 'hidden', timeout: 10_000 });
    same('the one pill without the panel', (await chip.innerText()).trim(), 'Diff');
    await chip.click();
    const checked = page.locator('[data-overlay="menu"] [role="menuitemradio"][aria-checked="true"]');
    same('the checked pick', (await checked.innerText()).trim(), 'Diff');
    await pause(page, 300);
  }),
  // A row's Edit: not on a clicked row, on the row the keys are on, where Tab reaches it.
  'git-row-edit-keys': tab('', async (page) => {
    const extra = (name) => fileRow(page, 'tab', name).locator('[data-row-extra]');
    // Out of sight it stands over the row's end, clipped away whole.
    const seen = (name) =>
      extra(name).evaluate((el) => {
        const style = getComputedStyle(el.closest('[data-row-extras]') ?? el);
        return style.clipPath === 'none' && Number(style.opacity) > 0;
      });
    await open(page, 'tab', 'session.rs');
    await page.mouse.move(5, 400);
    same('Edit on the clicked row', await seen('session.rs'), false);
    await page.keyboard.press('ArrowDown');
    same('Edit on the row the keys are on', await seen('resize.rs'), true);
    same('Edit on the row they left', await seen('session.rs'), false);
    await page.keyboard.press('Tab');
    same('Tab on Edit', await extra('resize.rs').evaluate((el) => el === document.activeElement), true);
    same('Edit seen', await seen('resize.rs'), true);
    await pause(page, 300);
  }),
  // History of a file shown in the Git tab: the file's own tab in History, the Git tab as it was; a
  // commit there opens in the Git tab, selected, with its details. In a 1100 px window the file's
  // column is narrow: History is in the menu beside Edit. Its list is a table as the graph is: a
  // ruled head of Graph, Message and When, a rule at the right edge of each but the last running
  // from the head's top line to the list's foot.
  'git-history': tab('', async (page, { shot }) => {
    await page.setViewportSize({ width: 1100, height: 820 });
    await open(page, 'tab', 'session.rs');
    same('History in the menu', await page.locator('[data-git-centre="history"]').count(), 0);
    await centre(page, 'History');
    const file = page.locator('[data-center-view="file"]:not([inert]) [data-file-tab][data-file-mode="history"]');
    const rows = file.locator('[data-file-history] [data-git-history-row]');
    await rows.first().waitFor({ timeout: 10_000 });
    await pause(page, 300);
    const head = file.locator('[data-file-history] [data-git-history-head]');
    same('a ruled head', await head.getAttribute('data-ruled'), '');
    same(
      'its columns',
      await head.locator(':scope > [data-column]').evaluateAll((all) => all.map((el) => el.dataset.column)),
      ['graph', 'message', 'when'],
    );
    same('rules on the head', await head.locator(':scope > .rule').count(), 2);
    // The list draws the same two rules down to its foot, at the head's.
    // One gradient: a line's colour from each rule's pixel to the next (columns.svelte.ts `ruledGround`).
    const [ruleXs, headXs] = await head.evaluate((el) => {
      const list = el.parentElement.querySelector('[data-ruled-rows]');
      const left = list.getBoundingClientRect().left;
      const at = [...list.style.getPropertyValue('--rules').matchAll(/var\(--line\) (\d+(?:\.\d+)?)px/gu)].map(
        (m) => Math.round(left + parseFloat(m[1])),
      );
      const cells = [...el.querySelectorAll(':scope > [data-column]')].slice(0, -1);
      return [at, cells.map((c) => Math.round(c.getBoundingClientRect().right) - 1)];
    });
    same('the list’s rules under the head’s', ruleXs, headXs);
    await shot('list');
    const id = await rows.nth(1).getAttribute('data-git-history-row');
    await rows.nth(1).click();
    const git = page.locator('[data-center-view="git"]:not([inert]) [data-git-tab]');
    await git.locator(`[data-git-row="${id}"][aria-selected="true"]`).waitFor({ timeout: 10_000 });
    await page.locator(`aside[data-panel="commit"] [data-git-details="${id}"]`).waitFor({ timeout: 10_000 });
    same('a file in place of the graph', await git.locator('[data-git-file]').count(), 0);
    await pause(page, 300);
  }),
  // History from a row's menu, of a changed file and of a commit's file: the file's own tab too. One
  // the work tree does not have (src/lib.rs of the older commits) shows it in place of the graph, and
  // a commit there is the graph again, at that commit.
  'git-history-menus': tab('', async (page) => {
    const history = async (row, name) => {
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'File history', exact: true }).click();
      const file = page.locator('[data-center-view="file"]:not([inert]) [data-file-tab][data-file-mode="history"]');
      await file.locator('[data-git-history-row]').first().waitFor({ timeout: 10_000 });
      same('the file of the tab', (await file.locator('[data-file-name]').first().innerText()).trim(), name);
      await pause(page, 300);
    };
    await history(fileRow(page, 'tab', 'session.rs'), 'session.rs');
    await page.keyboard.press('Control+Shift+KeyG');
    const git = page.locator('[data-center-view="git"]:not([inert]) [data-git-tab]');
    await git.locator('[data-git-rows] [data-git-row]').nth(1).click();
    const first = page.locator('aside[data-panel="commit"] [data-git-details] [data-file-row]').first();
    await first.waitFor({ timeout: 10_000 });
    // `<group> <path>`
    const key = (await first.getAttribute('data-file-row')) ?? '';
    await history(first, key.split('/').pop()?.split(' ').pop() ?? key);
    await page.keyboard.press('Control+Shift+KeyG');
    await git.locator('[data-git-rows] [data-git-row]', { hasText: 'Add a resize test' }).click();
    const gone = page.locator('aside[data-panel="commit"] [data-git-details] [data-file-row="staged src/lib.rs"]');
    await gone.waitFor({ timeout: 10_000 });
    await gone.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'File history', exact: true }).click();
    const rows = git.locator('[data-git-file="src/lib.rs"] [data-git-history-row]');
    await rows.nth(1).waitFor({ timeout: 10_000 });
    same('the names of branches in it', await git.locator('[data-git-file] [data-column="refs"]').count(), 0);
    await pause(page, 300);
    const id = await rows.nth(1).getAttribute('data-git-history-row');
    await rows.nth(1).click();
    await git.locator(`[data-git-row="${id}"][aria-selected="true"]`).waitFor({ timeout: 10_000 });
    await page.locator(`aside[data-panel="commit"] [data-git-details="${id}"]`).waitFor({ timeout: 10_000 });
    same('a file in place of the graph', await git.locator('[data-git-file]').count(), 0);
    await pause(page, 300);
  }),

  // ---- Conflicts and the merge tool ----

  // A merge that stopped on conflicts: the banner over the commit panel with Abort, the group of the
  // files in conflict with its mark and, where a row is pointed at, its ways out; the row of the
  // uncommitted changes counts them.
  'git-conflict-banner': tab('git-conflict', async (page) => {
    const banner = page.locator('[data-git-pane="tab"] [data-git-banner="merge"]');
    await banner.waitFor({ timeout: 10_000 });
    same('the banner', words(await banner.innerText()), 'Merging task/git-hunks into main 5 files in conflict Abort');
    same('the uncommitted changes', await page.locator('[data-git-row-conflicts]').innerText(), '5 conflicts');
    await fileRow(page, 'tab', 'README.md').hover();
    await pause(page, 300);
    same('its ways out', await waysOf(page, 'README.md'), [
      'Open in merge tool',
      'Take current, main',
      'Take incoming, task/git-hunks',
    ]);
    // A picture has no markers: Mark resolved is there.
    same('of a picture', (await waysOf(page, 'logo.png')).at(-1), 'Mark resolved');
  }),
  // A rebase stopped at its second step: the banner says where, and Skip is a way out too.
  'git-rebase-banner': tab('git-rebase', async (page) => {
    const banner = page.locator('[data-git-pane="tab"] [data-git-banner="rebase"]');
    await banner.waitFor({ timeout: 10_000 });
    same(
      'the banner',
      words(await banner.innerText()),
      'Rebasing task/git-hunks onto main · 2 of 3 “Commit box keeps the draft” 5 files in conflict Skip Abort',
    );
    // It says what it will do; why it waits is its tooltip.
    const button = page.locator('[data-git-pane="tab"] [data-git-commit]');
    same('the button', words(await button.innerText()), 'Continue rebase');
    same('why it waits', await button.getAttribute('aria-description'), 'Resolve the conflicts first');
  }),
  // The merge tool with nothing picked: A and B over the output, whose three conflicts are holes. At
  // the reference's window, in the graph's place beside the right column, it is wide enough for its
  // bar to say "Conflict 1 of 3" with the file's name whole.
  'git-merge-tool': tab('git-conflict', async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTool(page, 'session.rs');
    same('where it is', await page.locator('[data-merge-position]').innerText(), 'Conflict 1 of 3');
    same('the name', await page.locator('[data-merge-file]').evaluate((n) => n.scrollWidth <= n.clientWidth), true);
    same('the output', await page.locator('[data-merge-status]').innerText(), '3 conflicts wait');
    same('the heads', await page.locator('[data-merge-head]').count(), 6);
    same('Save waits', await page.locator('[data-merge-save]').getAttribute('aria-disabled'), 'true');
  }),
  // A's hunk of the first conflict ticked: its lines are the output's there.
  'git-merge-a': tab('git-conflict', async (page) => {
    await openTool(page, 'session.rs');
    await tick(page, 'a', 0);
    same('the output', await page.locator('[data-merge-status]').innerText(), '2 conflicts wait');
    same('its lines', await page.locator('[data-merge-pane="out"] .cm-mergeA').count(), 2);
  }),
  // B's hunk after A's in the first conflict, a line of B in the second, A's whole in the third: Save.
  'git-merge-ab': tab('git-conflict', async (page, { shot }) => {
    await openTool(page, 'session.rs');
    await tick(page, 'a', 0);
    await tick(page, 'b', 0);
    same('A then B', await page.locator('[data-merge-pane="out"] .cm-mergeB').count(), 1);
    await page.locator('[data-merge-next]').click();
    await pause(page, 300);
    // A line's own box shows where the pointer is; Space ticks the caret's line.
    const line = page.locator('[data-merge-pane="b"] .cm-line', { hasText: 'with_size' });
    await line.click();
    await pause(page, 200);
    same('its box', await page.locator('[data-merge-pane="b"] .cm-pickBox[data-shown]:not([data-on])').count(), 1);
    await page.keyboard.press('Space');
    await pause(page, 200);
    await tick(page, 'a', 2);
    same('the output', await page.locator('[data-merge-status]').innerText(), 'Every conflict is resolved');
    await shot('git-merge-ab-picked');
    await page.locator('[data-merge-save]').click();
    await showing(page, 'README.md');
  }),
  // What is typed into a hole is that conflict's; the head says so.
  'git-merge-typed': tab('git-conflict', async (page) => {
    await openTool(page, 'session.rs');
    await page.locator('[data-merge-pane="out"] .cm-mergeHole').first().click();
    await page.keyboard.type('        let (cols, rows) = fit(cols, rows);');
    await pause(page, 300);
    same('the output', await page.locator('[data-merge-status]').innerText(), '2 conflicts wait');
    same('its head', await page.locator('[data-merge-block-head]').first().innerText(), 'Conflict 1\ntyped');
  }),
  // A file deleted on one side, and a picture: a card with the two ways out.
  'git-merge-card': tab('git-conflict', async (page, { shot }) => {
    await fileRow(page, 'tab', '0030.md').locator('button').first().click();
    await page.locator('[data-merge-card="deletedByThem"]').waitFor({ timeout: 10_000 });
    same('its ways', await page.locator('[data-merge-way]').allInnerTexts(), ['Keep it', 'Delete it']);
    await shot('git-merge-card-deleted');
    await fileRow(page, 'tab', 'logo.png').locator('button').first().click();
    await page.locator('[data-git-conflict$="logo.png"] [data-merge-card]').waitFor({ timeout: 10_000 });
    same('a picture’s', await page.locator('[data-merge-way]').allInnerTexts(), ['Take A', 'Take B']);
    await pause(page, 300);
  }),
  // A merge with five files in conflict, resolved with clicks and keys only, then committed with the
  // button that says what it finishes.
  'git-conflict-resolve': tab('git-conflict', async (page, { shot }) => {
    await openTool(page, 'session.rs');
    await shot('merge-tool');
    // session.rs: all of A, but the second conflict B's (F7 goes there, Enter ticks its hunk in B).
    await page.locator('[data-merge-take-all]').click();
    await page.getByRole('menuitem', { name: /All from A/u }).click();
    await page.keyboard.press('F7');
    await pause(page, 200);
    await tick(page, 'a', 1);
    await tick(page, 'b', 1);
    await page.keyboard.press('Control+s');
    // README.md comes next: B's whole.
    await showing(page, 'README.md');
    await tick(page, 'b', 0);
    await page.locator('[data-merge-save]').click();
    // The picture has no text: one side.
    await showing(page, 'logo.png');
    await page.locator('[data-merge-way="current"]').click();
    // lifecycle.rs: all of B.
    await showing(page, 'lifecycle.rs');
    await page.locator('[data-merge-take-all]').click();
    await page.getByRole('menuitem', { name: /All from B/u }).click();
    await page.locator('[data-merge-save]').click();
    // The file deleted on one side is kept.
    await showing(page, '0030.md');
    await page.locator('[data-merge-way="keep"]').click();
    await page.locator('[data-git-rows]').waitFor({ timeout: 10_000 });
    same('conflicts left', await page.locator('[data-git-files="Conflicts"]').count(), 0);
    const button = page.locator('[data-git-pane="tab"] [data-git-commit]');
    same('the button', words(await button.innerText()), 'Commit and merge');
    await pause(page, 400);
    await shot('merge-commit');
    await button.click();
    await page.locator('[data-git-banner]').waitFor({ state: 'detached', timeout: 10_000 });
    await pause(page, 600);
  }),
  // A rebase that stopped: once its last file is resolved the button says Continue rebase, and it ends.
  'git-conflict-continue': tab('git-rebase', async (page, { shot }) => {
    for (const name of ['README.md', 'logo.png', 'lifecycle.rs', 'session.rs', '0030.md']) {
      await fileRow(page, 'tab', name).hover();
      await fileRow(page, 'tab', name).getByRole('button', { name: /^Take current/u }).click();
      const left = page.locator('[data-git-pane="tab"] [data-git-files="Conflicts"] [data-file-row]', { hasText: name });
      await left.waitFor({ state: 'detached', timeout: 10_000 });
    }
    const button = page.locator('[data-git-pane="tab"] [data-git-commit]');
    same('the button', words(await button.innerText()), 'Continue rebase');
    same('the banner', words(await page.locator('[data-git-banner-files]').innerText()), 'No conflicts left');
    await pause(page, 400);
    await shot('git-conflict-continue-ready');
    await button.click();
    await page.locator('[data-git-banner]').waitFor({ state: 'detached', timeout: 10_000 });
    await pause(page, 600);
  }),
  // In the file's tab beside the panel: its Merge pill shows the merge tool.
  'git-conflict-file': panel('git-conflict', async (page) => {
    await fileRow(page, 'panel', 'session.rs').locator('button').first().click();
    await page.locator('[data-git-merge="text"] [data-merge-head]').first().waitFor({ timeout: 10_000 });
    same('chip', await page.getByRole('tab', { name: 'Merge' }).count(), 1);
    await pause(page, 300);
  }),
  // What is picked and not saved waits in a draft: it is there again when the file's tab shows
  // Merge after Edit.
  'git-conflict-kept': panel('git-conflict', async (page) => {
    await fileRow(page, 'panel', 'session.rs').locator('button').first().click();
    await page.locator('[data-git-merge="text"] [data-merge-head]').first().waitFor({ timeout: 10_000 });
    await tick(page, 'a', 0);
    await pause(page, 700);
    same('after a tick', await page.locator('[data-merge-status]').innerText(), '2 conflicts wait');
    await page.getByRole('tab', { name: 'Edit' }).click();
    await page.locator('[data-file-mode="edit"] .cm-content').waitFor({ timeout: 10_000 });
    await page.getByRole('tab', { name: 'Merge' }).click();
    await page.locator('[data-git-merge="text"] [data-merge-head]').first().waitFor({ timeout: 10_000 });
    await pause(page, 400);
    same('when Merge shows again', await page.locator('[data-merge-status]').innerText(), '2 conflicts wait');
  }),

  // Code in the editor's colours, every line of it: a comment and a string that go on over the next
  // line are coloured there too, as in the editor; unified, then split; in Black and in Fog.
  ...Object.fromEntries(
    [
      ['', ''],
      ['-light', 'theme:light'],
    ].map(([suffix, look]) => [
      `git-diff-code${suffix}`,
      tab(['git-diff-code', look].filter(Boolean).join(','), async (page, { shot }) => {
        // At the reference's window, where the graph's place has Unified and Split in its head.
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, 'tab', 'session.rs');
        const diff = page.locator('[data-git-diff]');
        await diff.locator('.syn-keyword').first().waitFor({ timeout: 10_000 });
        const coloured = async (token, text) =>
          (await diff.locator(`.${token}`, { hasText: text }).count()) > 0;
        for (const [token, text] of [
          ['syn-comment', 'wider or taller ones are clamped'],
          ['syn-string', 'to the limits above'],
          ['syn-comment', 'A console of the runtime'],
          // A primitive type is a type, as every other.
          ['syn-type', 'u16'],
          ['syn-number', '500'],
          // A word that changed is on the strong tint, in the text's colour.
          ['bg-diff-add-strong', '1000'],
          ['bg-diff-del-strong', '500'],
          // A comment keeps its colour on a tint too.
          ['syn-comment', 'Zero would hang the console'],
        ])
          if (!(await coloured(token, text))) throw new Error(`“${text}” is not ${token}`);
        // An unchanged line of code is in the text's colour, not quiet.
        const line = diff.locator('[data-diff="context"]', { hasText: 'pub struct Session' });
        same('an unchanged line', await line.evaluate((el) => el.classList.contains('text-fg')), true);
        await page.mouse.move(800, 700);
        await pause(page, 300);
        await shot('unified');
        await page.locator('[data-git-layout]').getByText('Split', { exact: true }).click();
        await diff.locator('[data-diff-half="old"] .syn-keyword').first().waitFor({ timeout: 10_000 });
        await page.mouse.move(800, 700);
        await pause(page, 300);
      }),
    ]),
  ),

  // A diff of 20 000 lines (6.18): rows in the page, scrolling, tints as wide as the longest line; its
  // colours come while the frames go on (the sides are read a slice at a time), and scrolling
  // through coloured lines is as quick.
  'git-diff-perf': tab('git-diff-big', async (page, { out }) => {
    const { writeFileSync } = await import('node:fs');
    // From the click on: the frames, the moment the rows are there and the one their colours are.
    await page.evaluate(() => {
      const watch = { frames: [], rows: null, coloured: null, start: performance.now() };
      window.__diffWatch = watch;
      let last = watch.start;
      const tick = () => {
        const now = performance.now();
        const box = document.querySelector('[data-git-diff] [role="listbox"]');
        if (watch.rows !== null) watch.frames.push(now - last);
        last = now;
        if (watch.rows === null && Number(box?.dataset.gitDiffRows) >= 20_000) watch.rows = now - watch.start;
        if (box?.querySelector('.syn-keyword')) watch.coloured = now - watch.start;
        else if (now - watch.start < 15_000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await fileRow(page, 'tab', 'session.rs').locator('button').first().click();
    await page.waitForFunction(() => window.__diffWatch.coloured !== null, undefined, { timeout: 15_000 });
    const watch = await page.evaluate(() => window.__diffWatch);
    const longest = Math.max(0, ...watch.frames);
    const rows = watch.rows ?? watch.coloured;
    console.log(
      `ui-snapshot: git-diff-perf: rows in ${rows.toFixed(0)} ms, colours ${(watch.coloured - rows).toFixed(0)} ms later, the longest frame meanwhile ${longest.toFixed(1)} ms`,
    );
    // While the sides are read every frame is short.
    if (longest > 50) throw new Error(`a frame of ${longest} ms while the colours came`);
    const result = await page.evaluate(async () => {
      const frame = () => new Promise((done) => requestAnimationFrame(done));
      const box = document.querySelector('[data-git-diff] [role="listbox"]');
      const times = [];
      let most = 0;
      for (let i = 0; i < 240; i++) {
        box.scrollTop += 140;
        if (i % 40 === 0) box.scrollLeft = box.scrollWidth;
        const start = performance.now();
        box.dispatchEvent(new Event('scroll'));
        await Promise.resolve();
        void box.offsetHeight;
        times.push(performance.now() - start);
        await frame();
        most = Math.max(most, box.querySelectorAll('[role="option"]').length);
      }
      times.sort((a, b) => a - b);
      const row = box.querySelector('[data-diff="add"]');
      return {
        p95: times[Math.floor(times.length * 0.95)],
        most,
        width: row?.getBoundingClientRect().width ?? 0,
        scroll: box.scrollWidth,
      };
    });
    writeFileSync(out('git-diff-perf.json'), JSON.stringify(result, null, 2));
    console.log(
      `ui-snapshot: git-diff-perf: scroll p95 ${result.p95.toFixed(1)} ms, at most ${result.most} rows, tint ${Math.round(result.width)} of ${result.scroll} px`,
    );
    if (result.p95 > 8 || result.most > 120)
      throw new Error(`scroll p95 ${result.p95} ms, ${result.most} rows`);
    if (result.width + 1 < result.scroll)
      throw new Error(`a tint ends at ${result.width} of ${result.scroll} px`);
  }),
};
