// Loaders: one spinner in the middle of what it stands for, without words, after a moment, only
// where nothing showed yet; another thing asked for leaves what showed on screen, a line gliding
// along its top past that moment, until it is read; and what was shown before comes back at once.
// Over the mocks' `slow`, where the core answers every call 600 ms late, so the waits can be seen.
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

  // A file of a commit: the graph stays as it was, a line along its top past a moment, until the
  // diff is read, which then takes its place; back, the graph is where it was; again, at once.
  'loaders:diff': checked('loaders:diff', GIT, async (page, { shot }) => {
    await listed(page);
    // Short enough for the rows to scroll.
    await page.setViewportSize({ width: 1280, height: 600 });
    await pause(page, 1500);
    const rows = page.locator('[data-git-rows]');
    await rows.evaluate((el) => (el.scrollTop = 160));
    await pause(page, 300);
    const top = await rows.evaluate((el) => el.scrollTop);
    same('the rows scrolled', top > 0, true);
    await page.locator('[data-git-rows] [role="option"]').nth(9).click();
    await pause(page, 1200);
    const file = page.locator('[data-git-column] [data-file-row]').first();
    await file.click();
    await pause(page, 450);
    same('loaders while the diff is read', await loaders(page), []);
    same(
      'the graph while the diff is read',
      {
        top: await rows.evaluate((el) => el.scrollTop),
        coming: await page.locator('[data-git-file-coming][inert]').count(),
        line: await page.locator('[data-git-middle] > [data-steady="pending"] > [data-steady-late]').count(),
      },
      { top, coming: 1, line: 1 },
    );
    await shot('loaders-diff-reading');
    await pause(page, 1000);
    same(
      'the diff once it is read',
      {
        graph: await rows.count(),
        coming: await page.locator('[data-git-file-coming]').count(),
        diff: await page.locator('[data-git-diff-rows]').count(),
      },
      { graph: 0, coming: 0, diff: 1 },
    );
    await page.keyboard.press('Escape');
    await pause(page, 300);
    same('the graph back where it was', await rows.evaluate((el) => el.scrollTop), top);
    await file.click();
    await pause(page, 250);
    same('a diff read before', await loaders(page), []);
    same('a diff read before: in the graph’s place', await rows.count(), 0);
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

  // Another chat: the chat that shows stays, its Agents panel too, a line along its top, until the
  // other's stored events are read; then the other whole. A chat read before shows at once.
  'loaders:chat': checked('loaders:chat', `${CHAT},panel:agents`, async (page, { shot }) => {
    const view = () => page.locator('[data-chat-view]').getAttribute('data-chat-view');
    await page.locator('[data-chat-view="working"] [data-composer]').waitFor({ timeout: 20_000 });
    await pause(page, 1500);
    // The frames from the one the other chat comes in: its rows, at its end.
    await page.evaluate(() => {
      const seen = [];
      window.__arrival = seen;
      const look = () => {
        const log = document.querySelector('[data-chat-view="sketch"] [role="log"]');
        if (log || seen.length > 0)
          seen.push({
            rows: log ? log.querySelectorAll('[data-key]').length > 0 : false,
            end: log ? Math.round(log.scrollHeight - log.scrollTop - log.clientHeight) <= 2 : false,
          });
        if (seen.length < 4) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.locator('[data-chat-row="sketch"]').click();
    await pause(page, 300);
    same('loaders while the chat is read', await loaders(page), []);
    same(
      'the chat and its panel while the other is read',
      {
        chat: await view(),
        agents: await page.locator('[data-agents]').getAttribute('data-agents'),
        line: await page.locator('[data-chat-tab][data-steady="pending"]').count(),
      },
      { chat: 'working', agents: 'working', line: 1 },
    );
    await shot('loaders-chat-reading');
    await page.locator('[data-chat-view="sketch"]').waitFor({ timeout: 10_000 });
    same('the agents of the other', await page.locator('[data-agents]').getAttribute('data-agents'), 'sketch');
    await pause(page, 200);
    same(
      'the frames the other comes in',
      (await page.evaluate(() => window.__arrival)).filter((f) => !f.rows || !f.end),
      [],
    );
    // Back: at once, its rows in the first frame, at its end.
    await page.locator('[data-chat-row="working"]').click();
    const frames = await page.evaluate(
      () =>
        new Promise((done) => {
          const seen = [];
          const look = () => {
            const log = document.querySelector('[data-chat-view] [role="log"]');
            seen.push({
              chat: document.querySelector('[data-chat-view]')?.getAttribute('data-chat-view'),
              rows: log ? log.querySelectorAll('[data-key]').length > 0 : false,
              end: log ? Math.round(log.scrollHeight - log.scrollTop - log.clientHeight) <= 2 : false,
            });
            if (seen.length < 6) requestAnimationFrame(look);
            else done(seen);
          };
          requestAnimationFrame(look);
        }),
    );
    same(
      'the frames of a chat read before',
      frames.filter((f) => f.chat !== 'working' || !f.rows || !f.end),
      [],
    );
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
