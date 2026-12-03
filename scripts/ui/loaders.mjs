// Loaders: one spinner in the middle of what it stands for, without words, after a moment, only
// where nothing showed yet; another thing asked for leaves what showed on screen, a line gliding
// along its top past that moment, until it is read; and what was shown before comes back at once.
// Over the mocks' `slow`, where the core answers every call 600 ms late, so the waits can be seen.
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=loaders:*

import { checked, findInChat, pause, same } from './lib.mjs';

const GIT = 'ref,open:working,tabs:git=atlas,slow';
const CHAT = 'ref,open:working,slow';
/** A file of atlas in its tab, over the slow core. */
const FILE = (path) => `ref,open:working,tabs:git=atlas+file=atlas/${path},slow`;
/** The Files panel, whose searches answer after 2.5 s. */
const FILES = 'ref,open:done,tabs:git=atlas+chat,panel:files,find-slow';

/** The loaders on screen: where each stands (its first data- name) and whether it says anything. */
const loaders = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-state-view="loading"]')]
      // A view that comes behind the one that shows (Handover) is not seen until it has something.
      .filter((el) => !el.closest('[inert], [data-handover-view="coming"]') && el.getClientRects().length > 0)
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

/** What a place keeps while the next is read: its own parts, and the line along its top. */
const kept = (page, place, part) =>
  page.evaluate(
    ([place, part]) => ({
      part: document.querySelectorAll(`${place} ${part}`).length,
      line: document.querySelectorAll(`${place} [data-steady-late]`).length > 0,
    }),
    [place, part],
  );

/** Waits until the Git tab lists its commits. */
const listed = (page) =>
  page.locator('[data-git-commits]:not([data-git-commits="0"])').waitFor({ timeout: 20_000 });

export const scenes = {
  // A commit picked: the column keeps what it showed, a line along its top, until the commit is read.
  'loaders:commit': checked('loaders:commit', GIT, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    await page.locator('[data-git-rows] [role="option"]').nth(3).click();
    await pause(page, 400);
    same('loaders while the commit is read', await loaders(page), []);
    same('the column while the commit is read', await kept(page, '[data-git-column]', '[data-git-pane]'), {
      part: 1,
      line: true,
    });
    await shot('loaders-commit-reading');
    await pause(page, 1000);
    same('the column once the commit is read', await kept(page, '[data-git-column]', '[data-git-details]'), {
      part: 1,
      line: false,
    });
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
    same(
      'the diff while it is read: words',
      shown.map((l) => l.words),
      [''],
    );
    same(
      'the diff while it is read: in the middle',
      shown.map((l) => (l.off ?? 99) <= 1),
      [true],
    );
    await shot('loaders-diff-reading');
    await pause(page, 1000);
    await page.keyboard.press('Escape');
    await pause(page, 300);
    await file.click();
    await pause(page, 250);
    same('a diff read before', await loaders(page), []);
  }),

  // Another file while a diff shows: that diff stays, its header with it, a line along its top,
  // until the other's is read; then the other at once.
  'loaders:diff-switch': checked('loaders:diff-switch', GIT, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    const rows = page.locator('[data-git-column] [data-file-row]');
    await rows.first().click();
    await page.locator('[data-git-diff-rows]').waitFor({ timeout: 10_000 });
    const first = await page.locator('[data-git-file]').getAttribute('data-git-file');
    await rows.nth(1).click();
    await pause(page, 400);
    same('loaders while another diff is read', await loaders(page), []);
    same(
      'the file while another is read',
      {
        file: await page.locator('[data-git-file]').getAttribute('data-git-file'),
        diff: await page.locator('[data-git-diff]').getAttribute('data-git-diff'),
      },
      { file: first, diff: first },
    );
    await shot('loaders-diff-switching');
    await pause(page, 1000);
    same(
      'the other file once it is read',
      (await page.locator('[data-git-file]').getAttribute('data-git-file')) !== first,
      true,
    );
  }),

  // Another repository: the one that shows stays, a line along its top, until the other's state, names
  // and first commits are read; then the other whole.
  'loaders:repository': checked('loaders:repository', `${GIT},git-repos`, async (page, { shot }) => {
    await listed(page);
    await pause(page, 1500);
    const commits = await page.locator('[data-git-graph]').getAttribute('data-git-commits');
    await page.locator('[data-git-repository]').click();
    await pause(page, 300);
    await page.locator('[role="menuitemradio"][aria-checked="false"]').first().click();
    await pause(page, 400);
    same('loaders while the repository is read', await loaders(page), []);
    same(
      'the repository while the other is read',
      {
        commits: await page.locator('[data-git-graph]').getAttribute('data-git-commits'),
        line: await page.locator('[data-git-tab] > [data-steady] > [data-steady-late]').count(),
      },
      { commits, line: 1 },
    );
    await shot('loaders-repository-reading');
    await page.locator('[data-git-tab] > [data-steady="ready"]').waitFor({ timeout: 10_000 });
    same('loaders once the other is read', await loaders(page), []);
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

  // Another pill of a file: the body that shows stays, a line along its top, until the next has read.
  'loaders:file-mode': checked('loaders:file-mode', FILE('README.md'), async (page, { shot }) => {
    await page.locator('[data-file-preview="markdown"] article').waitFor({ timeout: 20_000 });
    await page.getByRole('tab', { name: 'Edit' }).click();
    await page.locator('[data-file-edit] .cm-content').waitFor({ timeout: 10_000 });
    await pause(page, 800);
    await page.getByRole('tab', { name: 'Preview' }).click();
    await pause(page, 400);
    same('loaders while Preview reads', await loaders(page), []);
    same(
      'the tab while Preview reads',
      await kept(page, '[data-file-bodies]', '[data-handover-view="going"] .cm-content'),
      { part: 1, line: true },
    );
    await shot('loaders-file-mode-reading');
    await page.locator('[data-file-bodies][data-handover="ready"]').waitFor({ timeout: 10_000 });
    same(
      'the tab once Preview read',
      await kept(page, '[data-file-bodies]', '[data-markdown-viewer] article'),
      {
        part: 1,
        line: false,
      },
    );
  }),

  // Another entry of an archive: the entry that shows, its row too, stays until the next is read.
  'loaders:archive-entry': checked(
    'loaders:archive-entry',
    'demo,previews,open:m1,slow',
    async (page, { shot }) => {
      await pause(page, 900);
      const link = page.locator('[data-path-link]').filter({ hasText: 'docs/previews/source.zip' });
      await (await findInChat(page, link)).click();
      await page.locator('[data-archive-entry="README.md"]').waitFor({ timeout: 20_000 });
      await page.locator('[data-archive-entry="README.md"]').click();
      await page.locator('[data-archive-entry-view="markdown"]').waitFor({ timeout: 10_000 });
      await pause(page, 600);
      await page.locator('[data-archive-entry="Cargo.toml"]').click();
      await pause(page, 400);
      same('loaders while the entry is read', await loaders(page), []);
      same(
        'the entry while the next is read',
        await kept(
          page,
          '[data-archive-pane]',
          '[data-handover-view="going"] [data-archive-entry-view="markdown"]',
        ),
        { part: 1, line: true },
      );
      await shot('loaders-archive-entry-reading');
      await page.locator('[data-archive-pane][data-handover="ready"]').waitFor({ timeout: 10_000 });
      same(
        'the entry once read',
        await kept(page, '[data-archive-pane]', '[data-archive-entry-view="text"]'),
        {
          part: 1,
          line: false,
        },
      );
    },
  ),

  // Find in files: the tree stays until the first results come, and the results until the next.
  'loaders:find-again': checked('loaders:find-again', FILES, async (page, { shot }) => {
    const query = page.locator('[data-files-panel] [data-find-query]');
    const found = page.locator('[data-files-panel] [data-find-results] [data-find-file]');
    await page.locator('[data-files-panel] [data-tree-settled]').waitFor({ timeout: 20_000 });
    await query.click();
    // Words no file's name has: the results are the lines found alone, which take their time.
    await page.keyboard.type('unpack');
    await page.keyboard.press('Enter');
    await pause(page, 300);
    same('loaders while the first results come', await loaders(page), []);
    const tree = await kept(page, '[data-files-view]', '[data-handover-view="going"] [data-file-row]');
    same('the tree while the first results come', tree.part > 0 && tree.line, true);
    await shot('loaders-find-first');
    await found.first().waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const before = await found.count();
    await query.fill('archive');
    await page.keyboard.press('Enter');
    await pause(page, 300);
    same('loaders while the next results come', await loaders(page), []);
    same('the results while the next come', (await found.count()) === before, true);
    await shot('loaders-find-again');
  }),
};
