// Scenes of Commit details, Git's pane in the right column: a long body of six lines, opened and
// closed again, its lines of a list hanging under their words; a merge's body of git's conflicts
// alone, said by how many files and opened to their paths; and the head's More actions, the same menu
// as the row's on a right click, for a commit and a stash, as the Changes head's is for the
// uncommitted changes.

import { mock, pause, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';

/** A scene of the Git tab at the reference's window; `run` once its rows are drawn. */
const tab = (flags, run) =>
  mock([TABS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    await pause(page, 400);
    await run(page, tools);
  });
const row = (page, subject) => page.locator('[data-git-rows] [data-git-row]', { hasText: subject }).first();
/** Picks a commit of the graph; its details are read. */
const details = async (page, subject) => {
  await row(page, subject).click();
  await page.locator('[data-git-details] [data-file-row]').first().waitFor();
  await pause(page, 300);
  // The pointer leaves the rows: no veil of a row under it in the picture.
  await page.mouse.move(0, 450);
  await pause(page, 200);
};
const height = (locator) => locator.evaluate((el) => el.getBoundingClientRect().height);
/** The names of the open menu's rows, without the keys some of them show. */
const items = (page) =>
  page.locator('[data-overlay="menu"] [role^="menuitem"]').evaluateAll((all) =>
    all.map((el) => {
      const copy = el.cloneNode(true);
      for (const keys of copy.querySelectorAll('[data-keys]')) keys.remove();
      return copy.textContent.replace(/\s+/gu, ' ').trim();
    }),
  );
const closeMenu = async (page) => {
  await page.keyboard.press('Escape');
  await page.locator('[data-overlay="menu"]').waitFor({ state: 'detached' });
  await pause(page, 200);
};

/** How many lines of text a clamped box shows whole: those that end inside it. */
const linesSeen = (box) =>
  box.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom + 0.5;
    const tops = new Set();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0 && r.bottom <= bottom) tops.add(Math.round(r.top));
    }
    return tops.size;
  });

export const scenes = {
  // A long message: six lines of its body, the last cut, then Show more; opened, all of it, Show less;
  // closed again, six lines. Its paragraphs stand 6 px apart and its items 2, closed as open. An item
  // of a list hangs under its words.
  'git-details-long': tab('', async (page, { shot }) => {
    await details(page, 'Portability audit and plan');
    const body = page.locator('[data-git-body]');
    const more = page.locator('[data-git-body-more]');
    const line = await body.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    same('a line of the body', line, 20);
    same('six lines', await linesSeen(body), 6);
    same('the button', (await more.innerText()).trim(), 'Show more');
    same('its height', Math.round(await height(more)), 22);
    // Each wrapped line of a list starts under the first word after its marker.
    const hang = await body.locator('[data-git-body-item]').first().evaluate((el) => {
      const marker = el.firstElementChild;
      const range = document.createRange();
      range.setStartAfter(marker);
      range.setEndAfter(el.lastChild);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      const first = Math.min(...rects.map((r) => r.top));
      const wrapped = rects.filter((r) => r.top > first + 4).map((r) => r.left);
      return {
        word: Math.round(marker.getBoundingClientRect().right),
        wrapped: wrapped.length > 0 ? Math.round(Math.min(...wrapped)) : null,
      };
    });
    same('a wrapped line of a list under its words', hang.wrapped, hang.word);
    await shot('git-details-long-1-cut');
    await more.click();
    await pause(page, 300);
    same('opened', (await more.innerText()).trim(), 'Show less');
    same('all of it', (await height(body)) > 8 * line, true);
    await page.mouse.move(0, 450);
    await pause(page, 200);
    await shot('git-details-long-2-open');
    await more.click();
    await pause(page, 300);
    same('closed again', await linesSeen(body), 6);
  }),
  // A merge whose body is git's conflicts alone: its button says how many files; opened, their paths,
  // one a line in the code's letters, each cut at its start where the column is short of room.
  'git-details-conflicts': tab('', async (page, { shot }) => {
    await details(page, 'Merge task/portability');
    const more = page.locator('[data-git-body-more]');
    same('the button', (await more.innerText()).trim(), 'Resolved conflicts in 6 files');
    same('no body', await page.locator('[data-git-body]').count(), 0);
    await shot('git-details-conflicts-1-closed');
    await more.click();
    await pause(page, 300);
    const paths = page.locator('[data-git-conflicts] [data-git-conflict]');
    same('its files', await paths.evaluateAll((all) => all.map((el) => el.dataset.gitConflict)), [
      'Cargo.toml',
      'apps/desktop/src-tauri/src/platform/mod.rs',
      'crates/adapter/src/env.rs',
      'crates/pty/src/conpty.rs',
      'docs/portability/plan.md',
      'scripts/check.ps1',
    ]);
    same('a line each', Math.round(await height(paths.first())), 22);
    same(
      'in the code’s letters',
      await paths.first().evaluate((el) => getComputedStyle(el).fontFamily.startsWith('"Geist Mono')),
      true,
    );
    same('no comment of git’s', (await page.locator('[data-git-details]').innerText()).includes('#'), false);
    same('the button over them', (await more.innerText()).trim(), 'Resolved conflicts in 6 files');
    same('opened', await more.getAttribute('aria-expanded'), 'true');
    // In a narrow column a long path keeps its end: the column's edge dragged to its least width, and
    // put back.
    const edge = page.getByRole('separator', { name: 'Width of the panel', exact: true });
    const at = await edge.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + 200, at.y + at.height / 2, { steps: 8 });
    await page.mouse.up();
    await pause(page, 400);
    same('cut at its start', await paths.nth(1).locator('[data-cut-text]').getAttribute('data-cut'), 'start');
    await edge.dblclick();
    await pause(page, 400);
    await shot('git-details-conflicts-2-open');
  }),
  // More actions in the head: the menu the row has on a right click, for a commit and a stash; for
  // the uncommitted changes the Changes head's, the same as theirs.
  'git-column-more': tab('', async (page, { shot }) => {
    const more = page.locator('aside[data-panel="commit"] [data-git-column-head] [data-git-column-more]');
    const compare = async (what, target, button = more) => {
      await button.click();
      await page.locator('[data-overlay="menu"]').waitFor();
      await pause(page, 200);
      const own = await items(page);
      await closeMenu(page);
      await target.click({ button: 'right' });
      await page.locator('[data-overlay="menu"]').waitFor();
      await pause(page, 200);
      same(`${what}: the row's menu`, own, await items(page));
      await closeMenu(page);
      return own;
    };
    // The uncommitted changes.
    await page.locator('[data-git-rows] [data-git-row]').first().click();
    await pause(page, 300);
    const changes = page.locator('aside[data-panel="changes"] [data-git-panel-more]');
    same('the changes', await compare('the changes', page.locator('[data-git-rows] [data-git-row]').first(), changes), [
      'Stage all',
      'Unstage all',
      'Stash with a message',
      'Discard all',
    ]);
    // A commit.
    await details(page, 'Clamp terminal resize to the runtime limits');
    await compare('a commit', row(page, 'Clamp terminal resize to the runtime limits'));
    // Its menu under the head's end, the pointer gone.
    await more.click();
    await page.locator('[data-overlay="menu"]').waitFor();
    const [button, menu] = [await more.boundingBox(), await page.locator('[data-overlay="menu"]').boundingBox()];
    same('at the button’s end', Math.round(menu.x + menu.width), Math.round(button.x + button.width));
    same('under it', Math.round(menu.y - button.y - button.height), 6);
    await page.mouse.move(700, 880);
    await pause(page, 300);
    await shot('git-column-more-1-commit');
    await closeMenu(page);
    // A stash: Drop, Rename and the rest are in its menu, Apply and Pop in the head.
    const stash = page.locator('[data-git-stash-row]').first();
    await stash.click();
    await page.locator('[data-git-stash] [data-file-row]').first().waitFor();
    await pause(page, 300);
    const own = await compare('a stash', stash);
    same('Drop in it', own.includes('Drop'), true);
  }),
};
