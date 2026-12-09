// Scenes of the Git tab's tools: the graph's head, 44 px at the top of its island, in its flow, each
// group of tools a plate of its own (Fetch Pull Push, Branch Stash Pop, Undo Redo) and Filters and Find
// one field at its end. How many say their names is measured by the head's room (`data-tier`, 0 to
// 7), beside the right column open on Changes: at 2480 every one but Undo and Redo, at 1440 Find
// without its keys, at 1360 the sync tools icons but the due one, Filters too, at 1280 Branch, at
// 1200 Stash and Pop, at 1120 the due one by its count and Find its icon; in the smallest window, the
// column floating open beside the graph, the tools it has no room for are in its menu; nothing ever
// runs past the head's end. Find opens a window over the rows; Push with nothing to push is a tool
// that acts; no tool is filled, a Commit that can run or not. Each in Dusk and in Fog.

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
/** The tier the head measured, after the window took its size. */
async function sized(page, tools, width, height) {
  await tools.resize(width, height);
  await pause(page, 600);
  return Number(await head(page).getAttribute('data-tier'));
}
/** What stands past the head's end: its tools' right edges against its own, less its 6 px side. */
const overflow = (page) =>
  head(page).evaluate((bar) => {
    const end = bar.getBoundingClientRect().right - 6;
    const past = [...bar.querySelectorAll('button')]
      .filter((b) => b.offsetParent !== null)
      .map((b) => b.getBoundingClientRect().right - end)
      .filter((d) => d > 0.5);
    return { scrolls: bar.scrollWidth > bar.clientWidth, past: past.length };
  });
/** Each tool by what it says, the icon ones as ''. */
const said = (page) =>
  page
    .locator('[data-git-toolbar] [data-git-tool]')
    .evaluateAll((all) => Object.fromEntries(all.map((b) => [b.dataset.gitTool, (b.textContent ?? '').replace(/\s+/gu, ' ').trim()])));

const WIDTHS = [
  [2480, 1484, 0],
  [1440, 900, 1],
  [1360, 860, 2],
  [1280, 800, 3],
  [1200, 800, 4],
  [1120, 800, 5],
];

export const scenes = {
  ...both('git-tools-tiers', '', async (page, tools) => {
    for (const [width, height, tier] of WIDTHS) {
      same(`${width}: the tier`, await sized(page, tools, width, height), tier);
      same(`${width}: nothing past the head’s end`, await overflow(page), { scrolls: false, past: 0 });
      const now = await said(page);
      // The due one keeps its word and count through tier 4, its count after.
      same(`${width}: Push, due`, now.push, tier <= 4 ? 'Push 2' : '2');
      same(`${width}: Undo and Redo icons`, [now.undo, now.redo], ['', '']);
      if (tier <= 3) same(`${width}: Stash and Pop say so`, [now.stash, now.pop], ['Stash', 'Pop']);
      if (tier === 0) same(`${width}: every name`, Object.values(now).filter((w) => w === '').length, 2);
      if (tier >= 2) same(`${width}: icons`, ['fetch', 'pull', 'filters'].map((t) => now[t]), ['', '', '']);
      // Find's field says its name, without its keys, until tier 5.
      if (tier >= 1) same(`${width}: Find`, now.find, tier < 5 ? 'Find' : '');
      if (tier === 4)
        same(`${width}: only the due one and Find have words`, Object.entries(now).filter(([, w]) => w !== '').map(([t]) => t), ['push', 'find']);
      await tools.shot(`git-tools-tiers-${width}`);
    }
    // The smallest window: the column floats there, closed; open, the tab gives it room, and what has
    // no room is in the head's menu, the due one and Find stay.
    same('900: the column closed', (await sized(page, tools, 900, 560)) <= 4, true);
    await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    same('900: open, past tier 5', Number(await head(page).getAttribute('data-tier')) > 5, true);
    same('900: nothing past the head’s end', await overflow(page), { scrolls: false, past: 0 });
    const narrow = await said(page);
    same('900: the due one, the menu, Find', ['push', 'more', 'find'].every((t) => t in narrow), true);
    await tools.shot('git-tools-tiers-900');
    await tool(page, 'more').click();
    await page.locator('[role="menu"]').waitFor();
    await pause(page, 300);
    await tools.shot('git-tools-tiers-900-menu');
    await page.keyboard.press('Escape');
    // Back to the widest, every name again.
    same('2480 again', await sized(page, tools, 2480, 1484), 0);
  }),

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
      same(`${width}: the tier while Find filters`, Number(await head(page).getAttribute('data-tier')) <= 2, true);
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

  // Pushed, nothing is left to send: Push is a tool as any other, muted, named, on, no reason why it
  // would not run; its tooltip says that the branch is even with its target.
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
    same('its name', await words(push), 'Push');
    same('a segment with its name', await push.getAttribute('data-measure'), 'git-seg-word');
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
  // Push says its count in ink.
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
    same('still Push 2', await words(due), 'Push 2');
  }),
};
