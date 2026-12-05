// Scenes of the Git tab's tools: the graph's head, 44 px at the top of its island, in its flow, every
// tool in it in groups parted by air (Fetch Pull Push | Branch Stash Pop | Undo Redo | Find). How many
// say their names is measured by the head's room (`data-tier`, 0 to 6), beside the right column open
// on Changes: at 2480 every one, at 1440 all but Fetch, Undo, Redo and Find, at 1280 the due one
// alone, at 1100 (the refs gone, the branch's switcher in the head) the due one by its count; in the
// smallest window, the column floating open beside the graph, the tools it has no room for are in
// its menu; nothing ever runs past the head's end. Find opens a row under the head; Push with nothing to push
// is a tool that acts; the due one is quieter while a Commit can run. Each in Dusk and in Fog.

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
/** What stands past the head's end: its tools' right edges against its own, less its 8 px side. */
const overflow = (page) =>
  head(page).evaluate((bar) => {
    const end = bar.getBoundingClientRect().right - 8;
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
  [1280, 800, 3],
  [1100, 800, 4],
];

export const scenes = {
  ...both('git-tools-tiers', '', async (page, tools) => {
    for (const [width, height, tier] of WIDTHS) {
      same(`${width}: the tier`, await sized(page, tools, width, height), tier);
      same(`${width}: nothing past the head’s end`, await overflow(page), { scrolls: false, past: 0 });
      const now = await said(page);
      // The due one keeps its word and count through tier 3, its count after.
      same(`${width}: Push, due`, now.push, tier <= 3 ? 'Push ↑2' : '2');
      if (tier <= 2) same(`${width}: Stash and Pop say so`, [now.stash, now.pop], ['Stash', 'Pop']);
      if (tier === 0) same(`${width}: every name`, Object.values(now).filter((w) => w === '').length, 0);
      if (tier === 1) same(`${width}: icons`, ['fetch', 'undo', 'redo', 'find'].map((t) => now[t]), ['', '', '', '']);
      if (tier === 3)
        same(`${width}: only the due one has words`, Object.entries(now).filter(([, w]) => w !== '').map(([t]) => t), ['push']);
      await tools.shot(`git-tools-tiers-${width}`);
    }
    // The smallest window: the column floats there, closed, the refs beside the graph; open, the tab
    // gives it room, the refs give way, and what has no room is in the head's menu, the due one and
    // Find stay.
    same('900: the column closed', (await sized(page, tools, 900, 560)) <= 3, true);
    await page.locator('[data-panel-button="changes"]').click();
    await pause(page, 600);
    same('900: open, past tier 4', Number(await head(page).getAttribute('data-tier')) > 4, true);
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

  // Find opens a row directly under the head: what is under it moves down by its height, the tools
  // stay. Its content is at most 720 wide, at the head's end under Find.
  ...both('git-find-strip', '', async (page, tools) => {
    for (const [width, height] of [
      [1440, 900],
      [2480, 1484],
    ]) {
      await sized(page, tools, width, height);
      const boxes = () =>
        page.evaluate(() => {
          const box = (el) => {
            const r = el?.getBoundingClientRect();
            return r ? { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom } : null;
          };
          const head = document.querySelector('[data-git-toolbar]');
          const under = document.querySelector('[data-git-graph-head]') ?? document.querySelector('[data-git-graph]');
          return {
            head: box(head),
            tools: [...(head?.querySelectorAll('[data-git-tool]') ?? [])].map((b) => box(b)),
            under: box(under),
            row: box(document.querySelector('[data-git-find]')),
            strip: box(document.querySelector('[data-find-strip]')),
          };
        });
      const before = await boxes();
      await page.locator('[data-git-rows] [data-git-row]').first().click();
      await page.keyboard.press('Control+KeyF');
      await page.locator('[data-find-strip]').waitFor();
      await pause(page, 400);
      const after = await boxes();
      const near = (a, b) => Math.abs(a - b) <= 0.5;
      same(`${width}: the row under the head`, near(after.row.y, after.head.bottom), true);
      same(`${width}: what is under it moved by its height`, near(after.under.y - before.under.y, after.row.h), true);
      same(
        `${width}: no tool moved`,
        after.tools.every((t, i) => near(t.x, before.tools[i].x) && near(t.y, before.tools[i].y)),
        true,
      );
      same(`${width}: to the head’s end, under Find`, near(after.strip.x + after.strip.w, after.head.x + after.head.w - 8), true);
      same(`${width}: at most 720`, after.strip.w <= 720.5, true);
      same(`${width}: Find latched`, await tool(page, 'find').getAttribute('aria-pressed'), 'true');
      await page.keyboard.type('resize');
      await pause(page, 700);
      await tools.shot(`git-find-strip-${width}`);
      same(`${width}: the tier while Find filters`, Number(await head(page).getAttribute('data-tier')) <= 2, true);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await pause(page, 300);
      same(`${width}: closed`, await page.locator('[data-git-find]').count(), 0);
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
    same('a ghost', await push.getAttribute('data-measure'), 'git-tool-word');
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

  // A message typed with files staged: Commit can run, the due Push is the quieter plate.
  ...both('git-quiet', '', async (page) => {
    const due = page.locator('[data-git-toolbar] [data-git-due]');
    same('filled at first', await due.evaluate((el) => el.classList.contains('glass-ink')), true);
    const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
    await box.fill('Update the README');
    await box.blur();
    await pause(page, 400);
    same('quieter', await due.evaluate((el) => [el.classList.contains('glass-ink'), el.classList.contains('glass-plate')]), [
      false,
      true,
    ]);
    same('still Push ↑2', await words(due), 'Push ↑2');
  }),
};
