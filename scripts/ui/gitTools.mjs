// Scenes of the Git tab's tools: the graph's head, 44 px at the top of its island, in its flow, each
// tool an icon in groups parted by hairlines (Fetch Pull Push, Branch Stash Pop, Undo Redo) and
// Filters and Find at its end. Find opens as the head's row; Push with nothing to push is a
// tool that acts; no tool is filled, a Commit that can run or not. Each in Dusk and in Fog.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';

/** A scene of the Git tab, `name` in Dusk and `name-fog` in Fog, whose own pictures say `-fog` too. */
const both = (name, flags, run) => ({
  [name]: mock([TABS, flags].filter(Boolean).join(','), (page, tools) => opened(page, tools, run)),
  [`${name}-fog`]: mock([TABS, flags, 'theme:light'].filter(Boolean).join(','), (page, tools) =>
    opened(page, { ...tools, shot: (shot) => tools.shot(`${shot}-fog`) }, run),
  ),
});
async function opened(page, tools, run) {
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 500);
  await run(page, tools);
}

const head = (page) => page.locator('[data-git-toolbar]');
const tool = (page, id) => page.locator(`[data-git-toolbar] [data-git-tool="${id}"]`);
/** The words of an element, its spaces as one. */
const words = async (locator) => ((await locator.textContent()) ?? '').replace(/\s+/gu, ' ').trim();
/** The window at its size, the head laid out again. */
async function sized(page, tools, width, height) {
  await tools.resize(width, height);
  await pause(page, 600);
}

export const scenes = {
  // Find opens in the head: its row takes the head's place, the same height and the same line under
  // it, the tools out of it; nothing comes over the rows, which stay where they were, wherever the
  // chosen one is. A match it steps to comes into view under the head; Esc closes the list under the
  // field, then Find: the tools where they were, the rows too, the focus back on them.
  ...both('git-find-head', '', async (page, tools) => {
    for (const [width, height] of [
      [1440, 900],
      [2480, 1484],
    ]) {
      await sized(page, tools, width, height);
      const boxes = () =>
        page.evaluate(() => {
          const box = (el) => {
            const r = el?.getBoundingClientRect();
            return r ? { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom } : null;
          };
          const head = document.querySelector('[data-git-toolbar]');
          return {
            head: box(head),
            tools: [...(head?.querySelectorAll('[data-git-tool]') ?? [])].map((b) => box(b)),
            away: head?.querySelector('[data-git-tools-away]') !== null,
            bar: box(document.querySelector('[data-find-bar]')),
            heads: box(document.querySelector('[data-git-graph-head]')),
            rows: box(document.querySelector('[data-git-rows]')),
            scrolled: document.querySelector('[data-git-rows]')?.scrollTop ?? 0,
            first: box(document.querySelector('[data-git-rows] [data-git-row]')),
            chosen: box(document.querySelector('[data-git-rows] [data-git-row][aria-selected="true"]')),
          };
        });
      const near = (a, b) => Math.abs(a - b) <= 0.5;
      const opened = async () => {
        await page.mouse.move(5, 5);
        await page.keyboard.press('Control+KeyF');
        await page.locator('[data-find-bar]').waitFor();
        await pause(page, 400);
      };
      const closed = async () => {
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await pause(page, 300);
      };
      // A row in the middle, then the first row: nothing under the head moves either way.
      for (const n of [5, 0]) {
        await page.locator('[data-git-rows] [data-git-row]').nth(n).click();
        const before = await boxes();
        await opened();
        const after = await boxes();
        same(`${width}: the rows did not move (${n})`, [near(after.first.y, before.first.y), after.scrolled], [true, before.scrolled]);
        same(`${width}: nor the chosen one (${n})`, near(after.chosen.y, before.chosen.y), true);
        await closed();
      }
      const before = await boxes();
      await opened();
      const after = await boxes();
      same(`${width}: the head as high, where it was`, [near(after.head.y, before.head.y), Math.round(after.head.h)], [true, 44]);
      same(`${width}: Find's row across it`, [Math.round(after.bar.x - after.head.x), Math.round(after.head.right - after.bar.right)], [6, 6]);
      same(`${width}: the tools out of sight, where they were`, [after.away, after.tools.every((t, i) => near(t.x, before.tools[i].x))], [true, true]);
      same(`${width}: the heads under it where they were`, near(after.heads.y, before.heads.y), true);
      same(
        `${width}: the field has the focus`,
        await page.evaluate(() => document.activeElement?.hasAttribute('data-find-text')),
        true,
      );
      await tools.shot(`git-find-head-${width}-1-open`);
      await page.keyboard.type('resize');
      await pause(page, 700);
      await page.keyboard.press('Enter');
      await pause(page, 400);
      const found = await boxes();
      same(`${width}: a match chosen`, found.chosen !== null, true);
      same(`${width}: under the head`, found.chosen.y >= found.rows.y, true);
      await page.mouse.move(5, 5);
      await tools.shot(`git-find-head-${width}-2-text`);
      await page.keyboard.press('Escape');
      await pause(page, 300);
      same(`${width}: closed`, await page.locator('[data-find-bar]').count(), 0);
      same(`${width}: the tools back where they were`, (await boxes()).tools.every((t, i) => near(t.x, before.tools[i].x)), true);
      same(
        `${width}: the focus back on the rows`,
        await page.evaluate(() => document.activeElement?.hasAttribute('data-git-rows')),
        true,
      );
      const shut = await boxes();
      same(`${width}: the rows at their top again`, near(shut.rows.y, before.rows.y), true);
    }
  }),

  // Pushed, nothing is left to send: Push is a tool as any other, muted, on, no count, no reason why
  // it would not run; its tooltip says that the branch is even with its target.
  ...both('git-push-nothing', '', async (page, tools) => {
    await sized(page, tools, 2480, 1484);
    await tool(page, 'push').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-git-toolbar] [data-git-tool="push"]')
          ?.getAttribute('data-tip-note')
          ?.startsWith('Nothing to push'),
      undefined,
      { timeout: 5000 },
    );
    // The pointer leaves it: at rest.
    await page.mouse.move(1200, 900);
    await pause(page, 500);
    const push = tool(page, 'push');
    same('Push acts', [await push.getAttribute('aria-disabled'), await push.getAttribute('data-why')], [null, null]);
    same('no count', await words(push), '');
    same('an icon', await push.getAttribute('data-measure'), 'git-tool');
    const [colour, muted] = await push.evaluate((el) => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--fg-muted)';
      document.body.append(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, want];
    });
    same('in the muted words', colour, muted);
    same('its tooltip', [await push.getAttribute('data-tip'), await push.getAttribute('data-tip-note')], [
      'Push',
      'Nothing to push: main is even with origin/main',
    ]);
    await push.hover();
    await page.locator('[data-overlay="tooltip"]').waitFor({ timeout: 3000 });
    await pause(page, 300);
  }),

  // A message typed with files staged: Commit can run; the head fills no button either way, and Push
  // with commits to send is its icon alone.
  ...both('git-quiet', '', async (page) => {
    const push = tool(page, 'push');
    const filled = () => page.locator('[data-git-toolbar] :is(.glass-ink, .bg-primary)').count();
    same('none filled at first', await filled(), 0);
    same('Push, no count', await words(push), '');
    const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
    await box.fill('Update the README');
    await box.blur();
    await pause(page, 400);
    same('none filled', await filled(), 0);
    same('Push, still no count', await words(push), '');
  }),
};
