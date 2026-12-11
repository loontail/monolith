// Scenes of Git's operations where they were started: the pill double-clicked turns a spinner in its
// check's place, shades itself up to how far it is with a 2 px line along its foot and says the figure
// in its tail (× there under the pointer); a success spreads one ring of its colour; a failure rims it
// in red with its popup at it. What reaches a remote turns the pills' clouds; a commit's operation
// turns an arc round its node. The graph's corner card says only what no pill or node shows.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';
/** A scene of the Git tab. */
const tab = (flags, run = async () => {}) =>
  mock([TABS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await run(page, tools);
  });
const pill = (page, full) => page.locator(`[data-git-rows] [data-git-names] [data-git-ref="${full}"]`).first();
const tool = (page, id) => page.locator(`[data-git-toolbar] [data-git-tool="${id}"]`);
const TARGET = 'refs/heads/task/usage-ring';
/** The pill of task/usage-ring, double-clicked: it is checked out. */
const switchTo = async (page) => {
  const target = pill(page, TARGET);
  await target.scrollIntoViewIfNeeded();
  // Under the pointer its whole name may stand over it (GraphRefs): the click is the pointer's.
  const box = await target.boundingBox();
  await page.mouse.dblclick(box.x + 12, box.y + box.height / 2);
};
const card = (page) => page.locator('[data-git-card]');

export const scenes = {
  // It runs: the spinner, the share done shaded, the figure in the tail; no card in the corner.
  'git-live-switch-running': tab('git-running', async (page) => {
    await switchTo(page);
    const target = pill(page, TARGET);
    await page.locator(`[data-git-names] [data-git-ref="${TARGET}"][data-ref-live="running"] [data-ref-percent]`).waitFor({
      timeout: 5000,
    });
    await pause(page, 1300);
    same('the figure', (await target.locator('[data-ref-percent]').textContent())?.trim(), '30%');
    same('its bar', await target.getByRole('progressbar').getAttribute('aria-valuenow'), '30');
    same('no card', await card(page).count(), 0);
    same('a screen reader hears it', (await page.locator('[data-git-said]').textContent())?.trim(), 'Switching to task/usage-ring');
    await page.mouse.move(0, 0);
  }),
  // Under the pointer × stands where the figure is, and stops it.
  'git-live-switch-cancel': tab('git-running', async (page) => {
    await switchTo(page);
    const target = pill(page, TARGET);
    await target.locator('[data-ref-percent]').waitFor({ timeout: 5000 });
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2);
    await pause(page, 300);
    // Its name is cut: under the pointer it stands whole over the row, with what runs on it.
    const whole = page.locator('[data-git-refs-all] [data-ref-live="running"]');
    const stop = whole.locator('[data-ref-stop]');
    same('× shows', await stop.isVisible(), true);
    same('the figure gives way', await whole.locator('[data-ref-percent]').isVisible(), false);
    await stop.click();
    await page.locator(`[data-git-names] [data-git-ref="${TARGET}"]:not([data-ref-live])`).first().waitFor({ timeout: 5000 });
    same('no card', await card(page).count(), 0);
  }),
  // Esc stops what runs on a pill where nothing else is open.
  'git-live-switch-esc': tab('git-running', async (page) => {
    await switchTo(page);
    await pill(page, TARGET).locator('[data-ref-percent]').waitFor({ timeout: 5000 });
    await page.mouse.move(0, 0);
    await pause(page, 600);
    await page.locator('[data-git-rows]').focus();
    await page.keyboard.press('Escape');
    await page.locator(`[data-git-names] [data-git-ref="${TARGET}"]:not([data-ref-live])`).first().waitFor({ timeout: 5000 });
  }),
  // It went well: the check is on it, and one ring spreads from it.
  'git-live-switch-done': tab('git-slow', async (page) => {
    await switchTo(page);
    await page.locator(`[data-git-names] [data-git-ref="${TARGET}"][data-ref-live="running"]`).waitFor({ timeout: 5000 });
    await page.locator(`[data-git-names] [data-git-ref="${TARGET}"][data-ref-live="done"]`).waitFor({ timeout: 5000 });
    await pause(page, 250);
    same('checked out', await pill(page, TARGET).getByRole('img', { name: 'Checked out' }).count(), 1);
    same('no card', await card(page).count(), 0);
  }),
  // It failed: a red rim, and its popup at it with what can be done, the focus in it.
  'git-live-switch-failed': tab('git-error:indexLocked', async (page) => {
    await switchTo(page);
    const popup = page.locator('[data-git-live-failure]');
    await popup.waitFor({ timeout: 5000 });
    await pause(page, 400);
    same('rimmed', await pill(page, TARGET).getAttribute('data-ref-live'), 'failed');
    same('no card', await card(page).count(), 0);
    same('what it says', (await popup.getByRole('alert').innerText()).split('\n')[0], 'Switching to task/usage-ring failed');
    same(
      'the focus in it',
      await page.evaluate(() => document.activeElement?.textContent?.trim()),
      'Try again',
    );
    const [at, under] = await Promise.all([pill(page, TARGET).boundingBox(), popup.boundingBox()]);
    // Under it, or over it where the window has no room under it.
    const gap = Math.round(under.y >= at.y ? under.y - (at.y + at.height) : at.y - (under.y + under.height));
    same('at the pill', gap, 6);
  }),
  // A press elsewhere puts the popup away; the rim stays, and a click on the pill brings it back.
  'git-live-switch-folded': tab('git-error:indexLocked', async (page) => {
    await switchTo(page);
    const popup = page.locator('[data-git-live-failure]');
    await popup.waitFor({ timeout: 5000 });
    await page.locator('[data-git-graph-head]').click({ position: { x: 4, y: 4 } });
    await pause(page, 400);
    same('put away', await popup.count(), 0);
    same('still rimmed', await pill(page, TARGET).getAttribute('data-ref-live'), 'failed');
    same('no card', await card(page).count(), 0);
    const box = await pill(page, TARGET).boundingBox();
    await page.mouse.click(box.x + 12, box.y + box.height / 2);
    await popup.waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await pause(page, 400);
    same('closed', await page.locator(`[data-git-names] [data-git-ref="${TARGET}"][data-ref-live]`).count(), 0);
  }),
  // A fetch turns the clouds of the pills of its remote.
  'git-live-fetch': tab('git-running', async (page) => {
    await tool(page, 'fetch').click();
    await page.locator('[data-ref-live="running"] [data-ref-places] [data-spinner]').first().waitFor({ timeout: 5000 });
    await pause(page, 1300);
    same('no card', await card(page).count(), 0);
  }),
  // What it brought: the branch it moved rings and says ↓2 in its tail for a moment.
  'git-live-fetch-done': tab('git-slow,git-fetch-brings', async (page) => {
    await tool(page, 'fetch').click();
    await page.locator('[data-ref-news]').waitFor({ timeout: 5000 });
    await pause(page, 200);
    same('what it brought', (await page.locator('[data-ref-news]').textContent())?.trim(), '↓2');
  }),
  // A push turns HEAD's pill's cloud, the figure in its tail.
  'git-live-push': tab('git-running', async (page) => {
    await tool(page, 'push').click();
    const main = pill(page, 'refs/heads/main');
    await main.locator('[data-ref-percent]').waitFor({ timeout: 5000 });
    await pause(page, 1300);
    same('no card', await card(page).count(), 0);
  }),
  // A commit's operation turns an arc round its node; reset from its menu.
  'git-live-reset': tab('git-running', async (page) => {
    const row = page.locator('[data-git-rows] [data-git-row]').nth(3);
    await row.click({ button: 'right' });
    await page.locator('[role="menu"]').waitFor();
    await page.getByRole('menuitem', { name: /^Reset/u }).first().hover();
    await pause(page, 300);
    const soft = page.getByRole('menuitem', { name: /Soft/u }).first();
    await soft.click();
    await pause(page, 300);
    const confirm = page.locator('[role="alertdialog"], [role="dialog"]').getByRole('button', { name: /^Reset/u });
    if (await confirm.count()) await confirm.first().click();
    await page.locator('[data-git-node-live="running"]').waitFor({ timeout: 5000 });
    await pause(page, 1300);
    same('no card', await card(page).count(), 0);
  }),
};
