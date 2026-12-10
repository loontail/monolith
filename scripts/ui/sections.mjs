// Scenes of the sections: a labelled group of rows in a panel is a section on the island's ground,
// 6 px from its sides and 6 under its glass head, its rows 2 px in, so 8 from the island's edges and
// 6 round, their words on the island's 16 px line; between two sections a line on that line, 16 px in
// from each side, 6 px under the one and 6 over the other. A commit's facts and files, a commit's body
// that flows, a file's folder cut right after its name, the states of a row in a section, and the
// panels with sections (Changes, Context's Loaded, Agents). Git's refs, in the head's Filters popover,
// have their groups as a menu has them: in its padding, a menu's line between two. Each in Dusk and
// in Fog (`-fog`); a commit at 2480 too.

import { checked, openRefs, pause, press, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas';
const CHAT = 'ref,open:done,tabs:git=atlas+chat';

/** Within half a pixel: a box laid out on a fractional scale. */
function near(what, is, should) {
  if (Math.abs(is - should) > 0.5) throw new Error(`${what}: ${is.toFixed(2)}, not ${should}`);
}

/** Boxes of `selector`, relative to the first `of`: x, y, w, h, its corner and its padding. */
const boxes = (page, selector, of) =>
  page.evaluate(
    ([sel, anchor]) => {
      const base = document.querySelector(anchor)?.getBoundingClientRect();
      return [...document.querySelectorAll(sel)].map((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
          x: r.left - (base?.left ?? 0),
          y: r.top - (base?.top ?? 0),
          right: (base?.right ?? 0) - r.right,
          bottom: (base?.bottom ?? 0) - r.bottom,
          w: r.width,
          h: r.height,
          radius: parseFloat(s.borderTopLeftRadius) || 0,
          pad: parseFloat(s.paddingTop) || 0,
        };
      });
    },
    [selector, of],
  );
const box = async (page, selector, of) => {
  const all = await boxes(page, selector, of);
  if (!all[0]) throw new Error(`${selector}: not on the page`);
  return all[0];
};
/** Where the first text of `selector` starts, from the left of `of`. */
const textX = (page, selector, of) =>
  page.evaluate(
    ([sel, anchor]) => {
      const el = document.querySelector(sel);
      const base = document.querySelector(anchor)?.getBoundingClientRect();
      if (!el || !base) return null;
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if ((n.textContent ?? '').trim() === '') continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const rect = [...range.getClientRects()].find((r) => r.width > 0);
        if (rect) return rect.left - base.left;
      }
      return null;
    },
    [selector, of],
  );
const flags = (page, selector) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => [el.hasAttribute('data-more-above'), el.hasAttribute('data-more-below')]);

/**
 * The line over each section of `selector` that draws one (theme.css, its `::before`), relative to
 * `of`: where it runs, how far under the section before it and over its own, its width and colour.
 * Null for a section that draws none.
 */
const linesOver = (page, selector, of) =>
  page.evaluate(
    ([sel, anchor]) => {
      const base = document.querySelector(anchor)?.getBoundingClientRect();
      const all = [...document.querySelectorAll(sel)];
      return all.map((el, i) => {
        const line = getComputedStyle(el, '::before');
        if (line.content === 'none' || line.content === 'normal') return null;
        const r = el.getBoundingClientRect();
        const top = r.top + parseFloat(line.top);
        const before = all[i - 1]?.getBoundingClientRect();
        // Where the section's words start: the leftmost of its words and icons that show (a head's
        // icon or chevron stands on the words' line too).
        let words = null;
        const at = (box) => {
          if (box && box.width > 0) words = Math.min(words ?? Infinity, box.left - (base?.left ?? 0));
        };
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          if (!t.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(t);
          at(range.getClientRects()[0]);
        }
        for (const icon of el.querySelectorAll('svg')) at(icon.getBoundingClientRect());
        return {
          words,
          x: r.left + parseFloat(line.left) - (base?.left ?? 0),
          right: (base?.right ?? 0) - (r.right - parseFloat(line.right)),
          under: before ? top - before.bottom : null,
          over: r.top - (top + parseFloat(line.borderTopWidth)),
          thick: parseFloat(line.borderTopWidth),
          colour: line.borderTopColor,
          tone: getComputedStyle(document.documentElement).getPropertyValue('--line').trim(),
        };
      });
    },
    [selector, of],
  );
/**
 * Over each section but the first, a line on the words' line: from 16 px in from the island's one side
 * to 16 px before the other, 6 px off each section, where the section's words start.
 */
async function linesBetween(page, selector, of) {
  const lines = await linesOver(page, selector, of);
  same('sections', lines.length > 1, true);
  same('none over the first', lines[0], null);
  for (const line of lines.slice(1)) {
    if (!line) throw new Error(`${selector}: a section after another draws no line over it`);
    near('the line 16 px in from the island’s side', line.x, 16);
    near('and 16 px before its end', line.right, 16);
    // An icon's box may stand a pixel inside its 16 px slot (a fold's chevron is 14 in 16).
    if (line.words !== null && Math.abs(line.x - line.words) > 1)
      throw new Error(`the line where the words start: ${line.x.toFixed(2)}, not ${line.words.toFixed(2)}`);
    near('the line under a section', line.under ?? 0, 6);
    near('and over the next', line.over, 6);
    same('one pixel', line.thick, 1);
  }
}

/** The keys brought to `target` (from the one before it), the pointer away: its ring shows. */
async function ringOn(page, target) {
  await target.focus();
  await press(page, 'Shift+Tab', 'Tab');
  await page.mouse.move(700, 880);
  await pause(page, 300);
}
/** What has the focus: a row's hidden action or not, and how far its ring stands off its box. */
const keysRing = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return {
      extra: at?.hasAttribute('data-row-extra') ?? false,
      offset: at ? getComputedStyle(at).outlineOffset : null,
    };
  });

/** A shot's name in the theme on screen: Fog's with `-fog`, so the two themes keep their own. */
const themed = async (page, name) =>
  `${name}${(await page.evaluate(() => document.documentElement.dataset.theme)) === 'light' ? '-fog' : ''}`;

/** Both themes of a scene: Dusk under its name, Fog with `-fog`. */
const both = (name, mocks, run) => ({
  [name]: checked(name, mocks, run),
  [`${name}-fog`]: checked(`${name}-fog`, `${mocks},theme:light`, run),
});

const REFS = '[data-git-refs-side]';
const COLUMN = 'aside[data-panel="commit"]';

const gitReady = async (page) => {
  await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
  await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
  await pause(page, 500);
};
/** A commit of the graph clicked by its subject; its files read. */
const openCommit = async (page, subject) => {
  await gitReady(page);
  await page.locator('[data-git-rows] [data-git-row]', { hasText: subject }).first().click();
  await page.locator(`${COLUMN} [data-git-details] [data-file-row]`).first().waitFor({ timeout: 10_000 });
  await page.mouse.move(700, 880);
  await pause(page, 400);
};

/** Git's refs open (the head's Filters), once the graph is there. */
const refsReady = async (page) => {
  await gitReady(page);
  await openRefs(page);
};

/**
 * The refs' groups at the top: in the popover's padding (8 under glass), the filter and its + over
 * them, each group's head, count and rows, a menu's line between two from the popover's one edge to
 * the other, and the first fade.
 */
async function refsTop(page) {
  await refsReady(page);
  const refs = await box(page, REFS, REFS);
  const W = refs.w;
  near('the popover', W, 320);
  const groups = await boxes(page, `${REFS} [data-ref-group]`, REFS);
  same('every kind a group', groups.length > 3, true);
  for (const t of groups) {
    near('a group’s x', t.x, 8);
    near('a group’s width', t.w, W - 16);
    near('no box: no corner', t.radius, 0);
  }
  // Under the filter of 30, 8 from the popover's top, and 6 under it.
  near('the first group under the filter', groups[0].y, 8 + 30 + 6);
  for (let i = 1; i < groups.length; i++)
    near('between groups: 6, the line, 6', groups[i].y - (groups[i - 1].y + groups[i - 1].h), 13);
  const lines = await boxes(page, `${REFS} [data-ref-line]`, REFS);
  same('a line between two', lines.length, groups.length - 1);
  for (const line of lines) {
    near('a line from edge to edge, inside the rim', line.x, 1);
    near('and to the other', line.right, 1);
  }
  const head = await box(page, `${REFS} [data-ref-group] > [id]`, REFS);
  near('a group’s head', head.h, 30);
  // A row's words 10 into it, 8 in from the popover's edge: 18; its icon's 12 and 10 more.
  near('its icon', (await box(page, `${REFS} [data-ref-group] > [id] > svg`, REFS)).x, 18);
  near('its label', await textX(page, `${REFS} [data-ref-group] > [id] [data-cut-text]`, REFS), 40);
  near('the filter’s glyph over the icons', (await box(page, `${REFS} [data-git-refs-head] [data-field-box] svg`, REFS)).x, 18);
  const row = await box(page, `${REFS} [data-ref-row]`, REFS);
  near('a ref’s x', row.x, 8);
  near('a ref’s width', row.w, W - 16);
  near('a ref’s height', row.h, 30);
  near('a ref’s radius: the popover’s 14 less 8', row.radius, 6);
  near('a ref’s words', await textX(page, `${REFS} [data-ref-row] [data-cut-text]`, REFS), 18);
  near('the first ref under its head', row.y - (head.y + head.h), 2);
  const rows = await boxes(page, `${REFS} [data-ref-group="local"] [data-ref-row]`, REFS);
  if (rows.length > 1) near('refs apart', rows[1].y - (rows[0].y + rows[0].h), 2);
  const counts = await page.locator(`${REFS} [data-ref-count]`).allTextContents();
  same('their counts', counts.length > 3, true);
}

/** The rows of a group of the refs, scrolled to `to` (a share of what they can scroll). */
const scrollRows = (page, group, to) =>
  page.locator(`${REFS} [data-ref-rows="${group}"]`).evaluate((el, share) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) * share;
  }, to);

/** A file's folder, cut, stands right after its name: 7 px. */
async function foldersAfterNames(page, scope) {
  const gaps = await page.evaluate((sel) => {
    return [...document.querySelectorAll(`${sel} [data-file-row]`)].flatMap((row) => {
      const folder = row.querySelector('[data-cut-align]');
      if (!folder) return [];
      const name = folder.previousElementSibling?.getBoundingClientRect();
      const mark = folder.querySelector('.mark')?.getBoundingClientRect();
      return name && mark ? [mark.left - name.right] : [];
    });
  }, scope);
  same('some folders cut', gaps.length > 0, true);
  for (const gap of gaps) near('a cut folder after its name', gap, 7);
}

export const scenes = {
  ...both('git-sections-top', `${TABS},git-refs-many`, async (page) => {
    await refsTop(page);
    const capped = await boxes(page, `${REFS} [data-ref-rows]`, REFS);
    same('a long group capped', capped.some((c) => c.h <= 271 && c.h > 250), true);
    same('fades at the top', await flags(page, `${REFS} [data-ref-rows="local"]`), [false, true]);
    same('Tags', await page.locator(`${REFS} [data-ref-group="tags"] [data-ref-count]`).textContent(), '401+');
    const worktrees = await box(page, `${REFS} [data-ref-rows="worktrees"]`, REFS);
    same('Worktrees capped', worktrees.h <= 271, true);
  }),
  ...both('git-sections-scrolled', `${TABS},git-refs-many`, async (page) => {
    await refsReady(page);
    await scrollRows(page, 'local', 0.5);
    await pause(page, 300);
    same('fades in the middle', await flags(page, `${REFS} [data-ref-rows="local"]`), [true, true]);
    // Its foot fades out short of the line under it: the rows' box ends 5 px over the line.
    const [rows] = await boxes(page, `${REFS} [data-ref-rows="local"]`, REFS);
    const [line] = await boxes(page, `${REFS} [data-ref-line]`, REFS);
    near('the fade over the line', line.y - (rows.y + rows.h), 5);
  }),
  ...both('git-sections-inner', `${TABS},git-refs-many`, async (page) => {
    await refsReady(page);
    // The group draws more as its end comes near: down to its end, as often as it takes.
    for (let i = 0; i < 6; i++) {
      await scrollRows(page, 'local', 1);
      await pause(page, 250);
    }
    same('fades at its end', await flags(page, `${REFS} [data-ref-rows="local"]`), [true, false]);
    const last = await page.evaluate((sel) => {
      const list = document.querySelector(sel);
      const rows = [...(list?.querySelectorAll('[data-ref-row]') ?? [])];
      const end = rows.at(-1)?.getBoundingClientRect();
      const section = list?.closest('[data-ref-group]')?.getBoundingClientRect();
      return end && section ? section.bottom - end.bottom : null;
    }, `${REFS} [data-ref-rows="local"]`);
    near('its last row at the group’s foot', last ?? 0, 0);
    // The popover at the end of its scroll: its last group in its padding, 8 over its foot.
    await page.locator(`${REFS} [data-git-refs] [data-menu-scroll]`).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    const groups = await boxes(page, `${REFS} [data-ref-group]`, REFS);
    near('the last group over the foot', groups.at(-1).bottom, 8);
  }),
  // A commit: its message on the column's ground, then its facts, then its files, a line between.
  ...both('git-sections-commit', TABS, async (page) => {
    await openCommit(page, 'Clamp terminal resize to the runtime limits');
    const C = (await box(page, COLUMN, COLUMN)).w;
    same('no rule', await page.locator('[data-git-rule]').count(), 0);
    same('no hash in the head', await page.locator('[data-git-column-head] [data-git-hash]').count(), 0);
    near('the subject', await textX(page, `${COLUMN} [data-git-subject]`, COLUMN), 16);
    const facts = await box(page, `${COLUMN} [data-git-facts]`, COLUMN);
    near('the facts’ x', facts.x, 6);
    near('the facts’ width', facts.w, C - 12);
    near('no box round the facts', facts.radius, 0);
    near('a fact’s icon', (await box(page, `${COLUMN} [data-git-fact="hash"] [role="img"]`, COLUMN)).x, 16);
    near('a fact', (await box(page, `${COLUMN} [data-git-fact="hash"]`, COLUMN)).h, 30);
    const files = await box(page, `${COLUMN} [data-git-files]`, COLUMN);
    near('the files 13 under the facts', files.y - (facts.y + facts.h), 13);
    near('the files’ x', files.x, 6);
    near('no box round the files', files.radius, 0);
    await linesBetween(page, `${COLUMN} :is([data-git-facts], [data-git-files])`, COLUMN);
    const head = await box(page, `${COLUMN} [data-git-files] > :first-child`, COLUMN);
    near('the files’ head', head.h, 34);
    const shape = await box(page, `${COLUMN} [data-git-files-shape]`, COLUMN);
    near('the list or tree, from the column’s end', shape.right, 12);
    near('and the section’s top', shape.y - files.y, 6);
    const file = await box(page, `${COLUMN} [data-measure="git-file"]`, COLUMN);
    near('a file’s x', file.x, 8);
    near('a file’s width', file.w, C - 16);
    near('a file’s height', file.h, 36);
    near('a file’s radius', file.radius, 6);
    near('its letter', (await box(page, `${COLUMN} [data-measure="git-file"] [role="img"]`, COLUMN)).x, 16);
    const counts = await box(page, `${COLUMN} [data-measure="git-file"] .whitespace-nowrap`, COLUMN);
    near('its counts end', counts.right, 16);
  }),
  ...both('git-sections-commit-2480', TABS, async (page, { resize }) => {
    await resize(2480, 1400);
    await openCommit(page, 'Portability audit and plan');
  }),
  ...both('git-sections-merge', TABS, async (page) => {
    await openCommit(page, 'Merge task/portability');
    same('what it took in', (await page.locator('[data-git-merge]').textContent())?.replace(/\s+/gu, ' ').trim(), 'task/portability into main');
    same('how many', (await page.locator('[data-git-brought-in]').textContent())?.trim(), '1 commit');
    same('its parents', await page.locator(`${COLUMN} [data-git-parent]`).count(), 2);
    await linesBetween(page, `${COLUMN} :is([data-git-facts], [data-git-files])`, COLUMN);
  }),
  // A body wrapped at 72 columns flows: closed six lines, then open.
  ...both('git-body-reflow-closed', TABS, async (page) => {
    await openCommit(page, 'Status after the merge');
    same('items hang', await page.locator('[data-git-body-item="bullet"]').count(), 3);
    same('their marks', await page.locator('[data-git-body-item="bullet"] > span').first().textContent(), '•');
    same('Show more', await page.locator('[data-git-body-more]').count(), 1);
  }),
  ...both('git-body-reflow-open', TABS, async (page) => {
    await openCommit(page, 'Status after the merge');
    await page.locator('[data-git-body-more]').click();
    await pause(page, 300);
    same('numbered', await page.locator('[data-git-body-item="ordered"]').count(), 3);
    same('its code', await page.locator('[data-git-body-code]').count(), 1);
  }),
  // A commit of 40 files: its files reach 6 over the island's foot, their rows scroll under their head.
  ...both('git-files-many', TABS, async (page) => {
    await openCommit(page, 'One hash function everywhere');
    const files = await box(page, `${COLUMN} [data-git-files]`, COLUMN);
    near('the files over the island’s foot', files.bottom, 6);
    same('fades at the top', await flags(page, `${COLUMN} [data-git-files] [data-fill]`), [false, true]);
    await page.locator(`${COLUMN} [data-git-files] [data-fill]`).evaluate((el) => (el.scrollTop = 200));
    await pause(page, 300);
    same('fades scrolled', await flags(page, `${COLUMN} [data-git-files] [data-fill]`), [true, true]);
  }),
  ...both('git-file-paths', TABS, async (page) => {
    await openCommit(page, 'One hash function everywhere');
    await foldersAfterNames(page, COLUMN);
  }),
  // A row of a section chosen, under the pointer, at the keys and pressed: plates 6 round.
  ...both('sections-states', TABS, async (page, { shot }) => {
    await refsReady(page);
    const rows = page.locator(`${REFS} [data-ref-group="local"] [data-ref-row]`);
    await rows.nth(1).click();
    await rows.nth(3).hover();
    await pause(page, 200);
    await shot(await themed(page, 'sections-chosen-hover'));
    await press(page, 'ArrowDown');
    await page.mouse.move(700, 880);
    await pause(page, 200);
    await shot(await themed(page, 'sections-keys'));
    const at = await rows.nth(0).boundingBox();
    await page.mouse.move((at?.x ?? 0) + 40, (at?.y ?? 0) + 15);
    await page.mouse.down();
    await pause(page, 200);
    await shot(await themed(page, 'sections-pressed'));
    await page.mouse.up();
    near('a chosen row’s radius', (await box(page, `${REFS} [data-ref-row][aria-selected="true"]`, REFS)).radius, 6);
  }),
  // The keys on a button a row shows only then (a file's Edit in Changes): its ring whole, inside it.
  ...both('sections-states-action', `${CHAT},panel:changes`, async (page, { shot }) => {
    const panel = '[data-panel="changes"]';
    const edit = page.locator(`${panel} [data-row-extra]`).first();
    await edit.waitFor({ state: 'attached', timeout: 10_000 });
    await pause(page, 700);
    await ringOn(page, edit);
    await shot(await themed(page, 'sections-keys-action'));
    same('its ring inside it', await keysRing(page), { extra: true, offset: '-2px' });
  }),
  // The keys on a row of a commit's facts (a parent) and of several commits: inside the row, as a
  // file's.
  ...both('sections-states-facts', TABS, async (page, { shot }) => {
    await openCommit(page, 'Clamp terminal resize to the runtime limits');
    await ringOn(page, page.locator(`${COLUMN} [data-git-parent]`).first());
    await shot(await themed(page, 'sections-keys-parent'));
    same('a parent’s ring inside it', (await keysRing(page)).offset, '-2px');
  }),
  // Several commits: as far from their facts to their section as a commit's author is from its facts;
  // their files under a line, and under another what their files show and what their menu has, those
  // words on the island's 16 px line.
  ...both('git-sections-several', TABS, async (page, { shot }) => {
    await gitReady(page);
    const pick = (subject) => page.locator('[data-git-rows] [data-git-row]', { hasText: subject });
    await pick('Stage by hunk in the Git panel').click();
    await pause(page, 200);
    await pick('Commit box keeps the draft').click({ modifiers: ['Control'] });
    const pane = `${COLUMN} [data-git-several]`;
    await page.locator(`${pane} [data-git-files] [data-file-row]`).first().waitFor({ timeout: 10_000 });
    await page.mouse.move(700, 880);
    await pause(page, 400);
    const facts = await box(page, `${pane} [data-git-several-facts]`, COLUMN);
    const section = await box(page, `${pane} [data-group-section]`, COLUMN);
    near('its facts over its section', section.y - (facts.y + facts.h), 14);
    const sections = await boxes(page, `${pane} [data-group-section]`, COLUMN);
    same('its commits, their files and the notes', sections.length, 3);
    await linesBetween(page, `${pane} [data-group-section]`, COLUMN);
    // The notes: 14 px under the line, as their facts are under the head, on the 16 px line.
    const notes = `${pane} [data-git-several-notes]`;
    same('the notes a section', (await box(page, `${notes}[data-group-section]`, COLUMN)).x, 6);
    const first = await box(page, `${notes} [data-git-several-diff]`, COLUMN);
    near('their words under the line', first.y - (sections[1].y + sections[1].h + 7), 14);
    for (const note of ['[data-git-several-diff]', '[data-git-several-menu]']) {
      near(`${note}’s words`, (await textX(page, `${notes} ${note}`, COLUMN)) ?? 0, 16);
    }
    await shot(await themed(page, 'sections-several'));
    await ringOn(page, page.locator(`${pane} [data-git-several-row]`).first());
    same('a commit’s ring inside it', (await keysRing(page)).offset, '-2px');
  }),
  ...both('ctx-loaded-sections', 'demo,ext,open:m1,panel:context=loaded', async (page, { shot }) => {
    const panel = '[data-panel="context"]';
    await page.locator(`${panel} [data-group]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 900);
    const sections = await boxes(page, `${panel} [data-group][data-group-section]`, panel);
    same('every group a section', sections.length >= 5, true);
    for (const t of sections) near('a section’s x', t.x, 6);
    await linesBetween(page, `${panel} [data-group][data-group-section]`, panel);
    // A group's fold: its chevron's 16 px slot on the 16 px line, its label where its rows' words are.
    const heads = await page.evaluate((sel) => {
      const base = document.querySelector(sel)?.getBoundingClientRect();
      const textX = (el) => {
        const walk = el && document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk?.nextNode(); n; n = walk.nextNode()) {
          if ((n.textContent ?? '').trim() === '') continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const rect = [...range.getClientRects()].find((r) => r.width > 0);
          if (rect) return rect.left - (base?.left ?? 0);
        }
        return null;
      };
      return [...document.querySelectorAll(`${sel} [data-group][data-group-section]`)].flatMap((group) => {
        const fold = group.querySelector(':scope > :first-child [aria-expanded]');
        const slot = fold?.firstElementChild?.getBoundingClientRect();
        if (!fold || !slot) return [];
        return [
          {
            slot: slot.left - (base?.left ?? 0),
            label: textX(fold.querySelector('[data-cut-text]')),
            words: textX(group.querySelector(':scope > [data-card] > [data-item]')),
          },
        ];
      });
    }, panel);
    same('groups that fold', heads.length >= 5, true);
    for (const head of heads) {
      near('a fold’s chevron', head.slot, 16);
      near('its label', head.label ?? 0, 42);
    }
    const open = heads.filter((head) => head.words !== null);
    same('a group open', open.length > 0, true);
    for (const head of open) near('its rows’ words, as its label', head.words, head.label);
    const manage = await box(page, `${panel} [data-manage-tools]`, panel);
    near('Manage tools from the side', manage.x, 6);
    near('Manage tools’ radius', manage.radius, 6);
    // A server's detail unfolded: on a ground a step off the island's, which its section shares.
    await page.locator(`${panel} [data-group="mcp"] [data-card] > [data-item]`).nth(1).click();
    await page.locator(`${panel} [data-group="mcp"] [data-detail]`).waitFor({ timeout: 5000 });
    await page.mouse.move(5, 700);
    await pause(page, 400);
    await shot(await themed(page, 'ctx-loaded-detail'));
    const [section, ground, detail] = await page.evaluate((sel) => {
      const tone = (el) => (el ? getComputedStyle(el).backgroundColor : null);
      return [
        tone(document.querySelector(`${sel} [data-group="mcp"]`)),
        tone(document.querySelector(`${sel} [data-panel-body="sections"]`)),
        tone(document.querySelector(`${sel} [data-group="mcp"] [data-detail]`)),
      ];
    }, panel);
    same('no ground of its own', section, 'rgba(0, 0, 0, 0)');
    same('the detail off the island', ground !== null && detail !== null && ground !== detail, true);
  }),
  ...both('agents-sections', 'ref,open:working,tabs:git=atlas+chat,panel:agents', async (page) => {
    const panel = '[data-panel="agents"]';
    await page.locator(`${panel} [data-agents-group]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const sections = await boxes(page, `${panel} [data-agents-group][data-group-section]`, panel);
    same('every group a section', sections.length > 0, true);
    for (const t of sections) near('a section’s x', t.x, 6);
    await linesBetween(page, `${panel} [data-agents-group][data-group-section]`, panel);
  }),
  // Changes beside a chat: its lists sections with a line between, Stage all at its head's end, the
  // commit block loose and no line over it.
  ...both('changes-sections', `${CHAT},panel:changes`, async (page) => {
    const panel = '[data-panel="changes"]';
    await page.locator(`${panel} [data-git-pane="panel"]`).waitFor({ timeout: 10_000 });
    await pause(page, 700);
    const C = (await box(page, panel, panel)).w;
    const sections = await boxes(page, `${panel} [data-git-files][data-group-section]`, panel);
    same('its lists sections', sections.length > 1, true);
    for (const t of sections) near('a section’s x', t.x, 6);
    await linesBetween(page, `${panel} [data-git-files][data-group-section]`, panel);
    const head = await box(page, `${panel} [data-git-files] > :first-child`, panel);
    near('a list’s head', head.h, 30);
    near('its label', await textX(page, `${panel} [data-git-files] > :first-child [data-cut-text]`, panel), 16);
    const stage = await box(page, `${panel} [data-git-head]`, panel);
    near('Stage all’s height', stage.h, 30);
    near('Stage all’s radius, its rows’', stage.radius, 6);
    near('Stage all from the section’s top', stage.y - sections[0].y, 2);
    near('Stage all from the panel’s end', stage.right, 8);
    near('the commit block’s words', await textX(page, `${panel} [data-foot] [data-cut-text]`, panel), 16);
    near('its foot over the panel’s', (await box(page, `${panel} [data-foot]`, panel)).bottom, 0);
    same('no line over the commit block', await page.evaluate((sel) => {
      const foot = document.querySelector(`${sel} [data-foot] [data-card]`)?.closest('section');
      return foot ? getComputedStyle(foot, '::before').content : null;
    }, panel), 'none');
    same('the column', C > 300, true);
  }),
  // What says how the checkout stands is loose too, on the 16 px line clear of the island's corners:
  // a merge's banner, and the notice of what runs.
  ...both('changes-sections-banner', `${CHAT},panel:changes,git-conflict`, async (page) => {
    const panel = '[data-panel="changes"]';
    await page.locator(`${panel} [data-git-banner]`).waitFor({ timeout: 10_000 });
    await pause(page, 700);
    const banner = await box(page, `${panel} [data-git-banner]`, panel);
    near('the banner from the side', banner.x, 16);
    near('and from the end', banner.right, 16);
  }),
  ...both('changes-sections-status', `${CHAT},panel:changes,git-running`, async (page) => {
    const panel = '[data-panel="changes"]';
    await page.locator(`${panel} [data-git-files]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 700);
    await page.locator(`${panel} [data-git-head]`).first().click();
    await page.locator(`${panel} [data-git-strip="running"]`).waitFor({ timeout: 5000 });
    await page.mouse.move(700, 880);
    await pause(page, 300);
    const notice = await box(page, `${panel} [data-git-strip]`, panel);
    near('what runs from the side', notice.x, 16);
    near('and from the end', notice.right, 16);
  }),
};
