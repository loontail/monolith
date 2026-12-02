// Loaders: one spinner in the middle of what it stands for, without words, after a moment; and what
// was shown before comes back at once. Over the mocks' `slow`, where the core answers every call
// 600 ms late, so the waits can be seen.
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=loaders:*

import { checked, pause, same } from './lib.mjs';

const GIT = 'ref,open:working,tabs:git=atlas,slow';
const CHAT = 'ref,open:working,slow';

/** The loaders on screen: where each stands (its first data- name) and whether it says anything. */
const loaders = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-state-view="loading"]')]
      .filter((el) => !el.closest('[inert]') && el.getClientRects().length > 0)
      .map((el) => {
        const own = [...el.attributes].find(
          (a) => a.name.startsWith('data-') && !['data-state-view', 'data-loading'].includes(a.name),
        );
        const box = el.getBoundingClientRect();
        const spinner = el.querySelector('.spinner')?.getBoundingClientRect();
        return {
          at: own?.name ?? el.parentElement?.closest('[data-panel], [data-tab-view]')?.tagName ?? '?',
          // What it shows: a screen reader's own words aside.
          words: [...el.querySelectorAll('.sr-only')]
            .reduce((text, hidden) => text.replace(hidden.innerText, ''), el.innerText ?? '')
            .trim(),
          // Its spinner's centre against its box's, px.
          off: spinner
            ? Math.round(
                Math.hypot(
                  spinner.x + spinner.width / 2 - (box.x + box.width / 2),
                  spinner.y + spinner.height / 2 - (box.y + box.height / 2),
                ),
              )
            : null,
        };
      }),
  );

/** Waits until the Git tab lists its commits. */
const listed = (page) =>
  page.locator('[data-git-commits]:not([data-git-commits="0"])').waitFor({ timeout: 20_000 });

export const scenes = {
  // A commit picked: one spinner over the whole column, in its middle, without words.
  'loaders:commit': checked('loaders:commit', GIT, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 400);
    same('the column while the commit is read', await loaders(page), [
      { at: 'data-git-column-reading', words: '', off: 0 },
    ]);
    await shot('loaders-commit-reading');
    await pause(page, 1000);
    // Picked again: at once.
    await page.locator('[data-git-rows] [role="option"]').nth(5).click();
    await pause(page, 1000);
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 250);
    same('the column of a commit read before', await loaders(page), []);
  }),

  // A file of a commit: its diff's spinner in the middle of the graph's place; again, at once.
  'loaders:diff': checked('loaders:diff', GIT, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 1200);
    const file = page.locator('[data-git-column] [data-file-row]').first();
    await file.click();
    await pause(page, 450);
    const shown = await loaders(page);
    same('the diff while it is read: words', shown.map((l) => l.words), ['']);
    same('the diff while it is read: in the middle', shown.map((l) => (l.off ?? 99) <= 1), [true]);
    await shot('loaders-diff-reading');
    await pause(page, 1000);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await file.click();
    await pause(page, 250);
    same('a diff read before', await loaders(page), []);
  }),

  // The Files panel opened again, and after another panel: its tree at once.
  'loaders:files-again': checked('loaders:files-again', CHAT, async (page, { shot }) => {
    const button = (id) => page.locator(`[data-panel-button="${id}"]`);
    await button('files').waitFor({ timeout: 20_000 });
    await pause(page, 4000);
    await button('files').click();
    await page.locator('[data-files-panel] [data-tree-settled]').waitFor({ timeout: 10_000 });
    await button('changes').click();
    await pause(page, 800);
    await button('files').click();
    // The first frame has the tree.
    const rows = await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            done(document.querySelectorAll('[data-files-panel] [data-file-row]').length),
          ),
        ),
    );
    same('rows in the first frame of the Files panel again', rows > 0, true);
    await shot('loaders-files-again');
  }),
};
