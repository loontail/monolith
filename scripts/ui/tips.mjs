// Scenes of the tooltips across the app (TipLayer): the Git tab's tools, the title row, the side
// bar, the composer and settings. Each hovers the elements of an area that have a tooltip and writes
// a picture of each tooltip that opens, `<scene>-<n>`. Every one must keep its words in lines that
// each hold at least a whole word: a name that a long note squeezed into a letter a line fails.
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=tips-* --out=<folder>

import { checked, openSettings, pause } from './lib.mjs';

const GIT = 'ref,open:working,tabs:git=atlas,column:changes';

/**
 * What is wrong with the tooltip on screen: a part with more lines than words that is not as wide as
 * the tooltip lets it be (a word longer than that, a path, breaks where it must).
 */
const squeezed = (page) =>
  page.locator('[role="tooltip"][data-state="open"]').evaluate((tip) => {
    const wrong = [];
    const most = Number.parseFloat(getComputedStyle(tip).maxWidth);
    for (const part of tip.querySelectorAll('[data-tip-words] > span')) {
      const line = Number.parseFloat(getComputedStyle(part).lineHeight);
      const { width, height } = part.getBoundingClientRect();
      const lines = Math.round(height / line);
      const words = part.textContent.trim().split(/\s+/u).length;
      if (lines > words && width < most / 2) wrong.push(`"${part.textContent.trim()}" in ${lines} lines`);
    }
    const box = tip.getBoundingClientRect();
    if (box.right > window.innerWidth || box.bottom > window.innerHeight || box.left < 0 || box.top < 0)
      wrong.push('out of the window');
    return wrong;
  });

/**
 * Hovers each of `selector`'s elements that has a tooltip, at most `most`, and writes the tooltips
 * that open. Fails on one squeezed, and when none opens at all.
 */
async function walk(page, shot, name, selector, most = 6) {
  const els = page.locator(`${selector} [data-tip]:visible, ${selector}[data-tip]:visible`);
  const count = Math.min(await els.count(), most * 3);
  let seen = 0;
  for (let i = 0; i < count && seen < most; i++) {
    await page.mouse.move(2, 2);
    await page.locator('[role="tooltip"]').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {});
    const el = els.nth(i);
    await el.hover({ timeout: 2000 }).catch(() => {});
    const open = await page
      .locator('[role="tooltip"][data-state="open"]')
      .waitFor({ timeout: 1500 })
      .then(() => true)
      .catch(() => false);
    if (!open) continue;
    await pause(page, 250);
    const wrong = await squeezed(page);
    seen += 1;
    await shot(`${name}-${seen}`);
    const box = await page.locator('[role="tooltip"][data-state="open"]').boundingBox();
    const says = await page.locator('[role="tooltip"][data-state="open"]').innerText();
    console.log(
      `ui-snapshot: ${name}-${seen} at ${[box.x, box.y, box.width, box.height].map(Math.round).join(',')}: ${says.replace(/\s+/gu, ' ')}`,
    );
    if (wrong.length > 0) throw new Error(`${name}-${seen}: ${wrong.join(', ')}`);
  }
  if (seen === 0) throw new Error(`${name}: no tooltip opened`);
}

const scene = (name, flags, run) =>
  checked(name, flags, async (page, tools) => {
    await tools.resize(1440, 900);
    await run(page, tools);
  });

export const scenes = {
  // The Git tab's tools: names, what they do, their keys (Filters says all three).
  'tips-git': scene('tips-git', GIT, async (page, { shot }) => {
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 500);
    await walk(page, shot, 'tips-git', '[data-git-toolbar]', 12);
  }),
  'tips-git-light': scene('tips-git-light', `${GIT},theme:light`, async (page, { shot }) => {
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 500);
    const tool = page.locator('[data-git-toolbar] [data-git-tool="filters"]');
    await tool.hover();
    await page.locator('[role="tooltip"][data-state="open"]').waitFor();
    await pause(page, 250);
    const wrong = await squeezed(page);
    await shot('tips-git-light-filters');
    if (wrong.length > 0) throw new Error(wrong.join(', '));
  }),
  // The title row: its toggles and tabs.
  'tips-title': scene('tips-title', 'ref,open:working', async (page, { shot }) => {
    await pause(page, 600);
    await walk(page, shot, 'tips-title', '[data-tab-strip], header', 8);
  }),
  // The side bar's rows and marks.
  'tips-side': scene('tips-side', 'ref,open:working', async (page, { shot }) => {
    await pause(page, 600);
    await walk(page, shot, 'tips-side', '[data-side-bar]', 6);
  }),
  // The composer's plates and buttons.
  'tips-composer': scene('tips-composer', 'ref,open:working', async (page, { shot }) => {
    await pause(page, 600);
    await walk(page, shot, 'tips-composer', '[data-composer-root]', 6);
  }),
  // Settings.
  'tips-settings': scene('tips-settings', 'ref', async (page, { shot }) => {
    await openSettings(page, 'AI accounts');
    await walk(page, shot, 'tips-settings', '[data-settings]', 6);
  }),
};
