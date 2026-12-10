// Scenes of the Git tab's tools: the graph's head, 44 px at the top of its island, in its flow, each
// tool an icon in groups parted by hairlines (Fetch Pull Push, Branch Stash Pop, Undo Redo) and
// Filters and Find at its end. Find opens a window over the rows; Push with nothing to push is a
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
  // Find opens a popup of its own: the lifted plate (10 round at its four corners, as high as a row),
  // 4 px under the table's head and 6 px in from the rows' right, where the head's Find ends, 420
  // wide; the head's tools do not move, nor the rows, wherever the chosen one is: the list gets the
  // room of the whole rows it covers above them and is scrolled by it. The wheel over it scrolls
  // them. Its controls of 24 stand 4 px in and are 6 round, each in its corner as far from both
  // edges. A match it steps to comes under it, never behind it, the rows by whole rows; Esc closes
  // it, the rows where they were and the focus back on them.
  ...both('git-find-window', '', async (page, tools) => {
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
            tools: [...(head?.querySelectorAll('[data-git-tool]') ?? [])].map((b) => box(b)),
            find: box(head?.querySelector('[data-git-tool="find"]')),
            heads: box(document.querySelector('[data-git-graph-head]')),
            rows: box(document.querySelector('[data-git-rows]')),
            list: parseFloat(document.querySelector('[data-git-rows] > div')?.style.height ?? '0'),
            scrolled: document.querySelector('[data-git-rows]')?.scrollTop ?? 0,
            first: box(document.querySelector('[data-git-rows] [data-git-row]')),
            plate: box(document.querySelector('[data-find-window]')),
            chosen: box(document.querySelector('[data-git-rows] [data-git-row][aria-selected="true"]')),
          };
        });
      const near = (a, b) => Math.abs(a - b) <= 0.5;
      const opened = async () => {
        await page.mouse.move(5, 5);
        await page.keyboard.press('Control+KeyF');
        await page.locator('[data-find-window]').waitFor();
        await pause(page, 400);
      };
      // A row clear of where it comes, then the first row, under it: nothing moves either way.
      for (const n of [5, 0]) {
        await page.locator('[data-git-rows] [data-git-row]').nth(n).click();
        const before = await boxes();
        await opened();
        const after = await boxes();
        same(`${width}: the rows did not move (${n})`, near(after.first.y, before.first.y), true);
        same(`${width}: nor the chosen one (${n})`, near(after.chosen.y, before.chosen.y), true);
        same(`${width}: scrolled by the room over them (${n})`, after.scrolled - before.scrolled, after.list - before.list);
        await page.keyboard.press('Escape');
        await pause(page, 300);
      }
      const before = await boxes();
      await opened();
      const after = await boxes();
      same(`${width}: 4 under the heads' line`, near(after.plate.y, after.heads.bottom + 4), true);
      same(`${width}: as high as a row`, Math.round(after.plate.h), 32);
      same(`${width}: 6 in from the rows' right`, near(after.plate.right, after.rows.right - 6), true);
      same(`${width}: its right edge under Find's`, near(after.plate.right, after.find.right), true);
      same(`${width}: its width`, Math.round(after.plate.w), 420);
      same(
        `${width}: no tool moved`,
        after.tools.every((t, i) => near(t.x, before.tools[i].x) && near(t.y, before.tools[i].y)),
        true,
      );
      same(`${width}: Find latched`, await tool(page, 'find').getAttribute('aria-pressed'), 'true');
      same(
        `${width}: the field has the focus`,
        await page.evaluate(() => document.activeElement?.hasAttribute('data-find-text')),
        true,
      );
      // The wheel over it scrolls the rows (where they are taller than their box).
      const plateBox = await page.locator('[data-find-window]').boundingBox();
      const scrolls = await page.locator('[data-git-rows]').evaluate((box) => box.scrollHeight > box.clientHeight);
      await page.mouse.move(plateBox.x + plateBox.width / 2, plateBox.y + plateBox.height / 2);
      await page.mouse.wheel(0, 400);
      await pause(page, 300);
      same(`${width}: the wheel over it scrolls the rows`, await page.locator('[data-git-rows]').evaluate((box) => box.scrollTop > 0), scrolls);
      await page.mouse.wheel(0, -400);
      await pause(page, 300);
      await page.mouse.move(5, 5);
      // Each control in a corner of the plate as far from both of its edges: 4, 6 round in its 10.
      const corners = await page.evaluate(() => {
        const plate = document.querySelector('[data-find-window]').getBoundingClientRect();
        const of = (selector) => {
          const el = document.querySelector(selector);
          const r = el.getBoundingClientRect();
          return { r, radius: getComputedStyle(el).borderTopLeftRadius };
        };
        const field = of('[data-find-window] [data-field-box]');
        const close = of('[data-find-close]');
        return {
          plate: getComputedStyle(document.querySelector('[data-find-window]')).borderTopLeftRadius,
          field: [field.r.left - plate.left, field.r.top - plate.top, field.r.height, field.radius],
          close: [plate.right - close.r.right, close.r.top - plate.top, close.r.height, close.radius],
          fieldFoot: [field.r.left - plate.left, plate.bottom - field.r.bottom, field.r.height, field.radius],
          closeFoot: [plate.right - close.r.right, plate.bottom - close.r.bottom, close.r.height, close.radius],
        };
      });
      same(`${width}: the plate`, corners.plate, '10px');
      for (const name of ['field', 'close', 'fieldFoot', 'closeFoot'])
        same(`${width}: the ${name} in its corner`, corners[name].map((v) => (typeof v === 'number' ? Math.round(v) : v)), [4, 4, 24, '6px']);
      await page.keyboard.type('resize');
      await pause(page, 700);
      await page.keyboard.press('Enter');
      await pause(page, 400);
      const found = await boxes();
      same(`${width}: a match chosen`, found.chosen !== null, true);
      same(`${width}: under the plate, not behind it`, found.chosen.y >= found.plate.bottom, true);
      same(`${width}: the rows by whole rows`, found.scrolled % 32, 0);
      await tools.shot(`git-find-window-${width}`);
      await page.keyboard.press('Escape');
      await pause(page, 300);
      same(`${width}: closed`, await page.locator('[data-find-window]').count(), 0);
      same(
        `${width}: the focus back on the rows`,
        await page.evaluate(() => document.activeElement?.hasAttribute('data-git-rows')),
        true,
      );
      // The rows where they were: nothing came or went over them.
      const closed = await boxes();
      same(`${width}: the rows at their top again`, near(closed.rows.y, before.rows.y), true);
    }
  }),

  // Pushed, nothing is left to send: Push is a tool as any other, muted, on, no count, no reason why
  // it would not run; its tooltip says that the branch is even with its target.
  ...both('git-push-nothing', '', async (page, tools) => {
    await sized(page, tools, 2480, 1484);
    await tool(page, 'push').click();
    await page.waitForFunction(
      () => !document.querySelector('[data-git-toolbar] [data-git-tool="push"]')?.hasAttribute('data-git-due'),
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
    same('nothing is due', await page.locator('[data-git-toolbar] [data-git-due]').count(), 0);
    same('its tooltip', [await push.getAttribute('data-tip'), await push.getAttribute('data-tip-note')], [
      'Push',
      'Nothing to push: main is even with origin/main',
    ]);
    await push.hover();
    await page.locator('[data-overlay="tooltip"]').waitFor({ timeout: 3000 });
    await pause(page, 300);
  }),

  // A message typed with files staged: Commit can run; the head fills no button either way, the due
  // Push has its count in ink.
  ...both('git-quiet', '', async (page) => {
    const due = page.locator('[data-git-toolbar] [data-git-due]');
    const filled = () => page.locator('[data-git-toolbar] :is(.glass-ink, .bg-primary)').count();
    same('none filled at first', await filled(), 0);
    same('its count in ink', await due.locator('[data-git-tool-count]').evaluate((el) => el.classList.contains('ink')), true);
    const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
    await box.fill('Update the README');
    await box.blur();
    await pause(page, 400);
    same('none filled', await filled(), 0);
    same('still Push’s 2', [await due.getAttribute('data-git-tool'), await words(due)], ['push', '2']);
  }),
};
