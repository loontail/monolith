// Scenes of the tiles: a labelled group of rows in a panel or in Git's refs is a tile, 6 px from its
// island's sides and 6 under its glass head, 8 apart, 6 round, its rows 2 px in and 4 round, their
// words on the island's 16 px line. Git's refs and a commit's facts and files, a commit's body that
// flows, a file's folder cut right after its name, the states of a row in a tile, and the panels with
// tiles (Changes, Context's Loaded, Agents). Each in Dusk and in Fog (`-fog`); a commit at 2480 too.

import { checked, pause, press, same } from './lib.mjs';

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

const REFS = '[data-git-refs]';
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

/** The refs' tiles at the top: their place, heads, counts, rows and the first fade. */
async function refsTop(page) {
  await gitReady(page);
  const refs = await box(page, REFS, REFS);
  const W = refs.w;
  const tiles = await boxes(page, `${REFS} [data-ref-group]`, REFS);
  same('every group a tile', tiles.length > 3, true);
  for (const t of tiles) {
    near('a tile’s x', t.x, 6);
    near('a tile’s width', t.w, W - 12);
    near('a tile’s radius', t.radius, 6);
    near('a tile’s padding', t.pad, 2);
  }
  near('the first tile under the head', tiles[0].y, 50);
  for (let i = 1; i < tiles.length; i++) near('between tiles', tiles[i].y - (tiles[i - 1].y + tiles[i - 1].h), 8);
  const head = await box(page, `${REFS} [data-ref-group] > [id]`, REFS);
  near('a group’s head', head.h, 30);
  near('its icon', (await box(page, `${REFS} [data-ref-group] > [id] > svg`, REFS)).x, 16);
  near('its label', await textX(page, `${REFS} [data-ref-group] > [id] [data-cut-text]`, REFS), 38);
  const row = await box(page, `${REFS} [data-ref-row]`, REFS);
  near('a ref’s x', row.x, 8);
  near('a ref’s width', row.w, W - 16);
  near('a ref’s height', row.h, 30);
  near('a ref’s radius', row.radius, 4);
  near('a ref’s words', await textX(page, `${REFS} [data-ref-row] [data-cut-text]`, REFS), 16);
  near('the first ref under its head', row.y - (head.y + head.h), 2);
  const rows = await boxes(page, `${REFS} [data-ref-group="local"] [data-ref-row]`, REFS);
  if (rows.length > 1) near('refs apart', rows[1].y - (rows[0].y + rows[0].h), 2);
  const counts = await page.locator(`${REFS} [data-ref-count]`).allTextContents();
  same('their counts', counts.length > 3, true);
}

/** The Local tile's own rows, scrolled to `to` (a share of what it can scroll). */
const scrollTile = (page, group, to) =>
  page.locator(`${REFS} [data-ref-tile="${group}"]`).evaluate((el, share) => {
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
  ...both('git-tiles-top', `${TABS},git-refs-many`, async (page) => {
    await refsTop(page);
    const capped = await boxes(page, `${REFS} [data-ref-tile]`, REFS);
    same('a long group capped', capped.some((c) => c.h <= 271 && c.h > 250), true);
    same('fades at the top', await flags(page, `${REFS} [data-ref-tile="local"]`), [false, true]);
    same('Tags', await page.locator(`${REFS} [data-ref-group="tags"] [data-ref-count]`).textContent(), '401+');
    const worktrees = await box(page, `${REFS} [data-ref-tile="worktrees"]`, REFS);
    same('Worktrees capped', worktrees.h <= 271, true);
  }),
  ...both('git-tiles-scrolled', `${TABS},git-refs-many`, async (page) => {
    await gitReady(page);
    await scrollTile(page, 'local', 0.5);
    await pause(page, 300);
    same('fades in the middle', await flags(page, `${REFS} [data-ref-tile="local"]`), [true, true]);
  }),
  ...both('git-tiles-inner', `${TABS},git-refs-many`, async (page) => {
    await gitReady(page);
    // The group draws more as its end comes near: down to its end, as often as it takes.
    for (let i = 0; i < 6; i++) {
      await scrollTile(page, 'local', 1);
      await pause(page, 250);
    }
    same('fades at its end', await flags(page, `${REFS} [data-ref-tile="local"]`), [true, false]);
    const tile = await box(page, `${REFS} [data-ref-group="local"]`, REFS);
    const last = await page.evaluate((sel) => {
      const list = document.querySelector(sel);
      const rows = [...(list?.querySelectorAll('[data-ref-row]') ?? [])];
      const end = rows.at(-1)?.getBoundingClientRect();
      const tile = list?.closest('[data-ref-group]')?.getBoundingClientRect();
      return end && tile ? tile.bottom - end.bottom : null;
    }, `${REFS} [data-ref-tile="local"]`);
    near('its last row over the tile’s foot', last ?? 0, 2);
    same('a tile', tile.radius, 6);
    // The column at the end of its scroll: its last tile 6 over the island's foot.
    await page.locator(`${REFS} [data-git-refs-scroll]`).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await pause(page, 300);
    const tiles = await boxes(page, `${REFS} [data-ref-group]`, REFS);
    near('the last tile over the foot', tiles.at(-1).bottom, 6);
  }),
  // A commit: its message on the column's ground, then its facts' tile, then its files'.
  ...both('git-tiles-commit', TABS, async (page) => {
    await openCommit(page, 'Clamp terminal resize to the runtime limits');
    const C = (await box(page, COLUMN, COLUMN)).w;
    same('no rule', await page.locator('[data-git-rule]').count(), 0);
    same('no hash in the head', await page.locator('[data-git-column-head] [data-git-hash]').count(), 0);
    near('the subject', await textX(page, `${COLUMN} [data-git-subject]`, COLUMN), 16);
    const facts = await box(page, `${COLUMN} [data-git-tile="facts"]`, COLUMN);
    near('the facts’ x', facts.x, 6);
    near('the facts’ width', facts.w, C - 12);
    near('the facts’ radius', facts.radius, 6);
    near('a fact’s icon', (await box(page, `${COLUMN} [data-git-fact="hash"] [role="img"]`, COLUMN)).x, 16);
    near('a fact', (await box(page, `${COLUMN} [data-git-fact="hash"]`, COLUMN)).h, 30);
    const files = await box(page, `${COLUMN} [data-git-files]`, COLUMN);
    near('the files 8 under the facts', files.y - (facts.y + facts.h), 8);
    near('the files’ x', files.x, 6);
    near('the files’ radius', files.radius, 6);
    const head = await box(page, `${COLUMN} [data-git-files] > :first-child`, COLUMN);
    near('the files’ head', head.h, 34);
    const shape = await box(page, `${COLUMN} [data-git-files-shape]`, COLUMN);
    near('the list or tree, from the column’s end', shape.right, 12);
    near('and the tile’s top', shape.y - files.y, 6);
    const file = await box(page, `${COLUMN} [data-measure="git-file"]`, COLUMN);
    near('a file’s x', file.x, 8);
    near('a file’s width', file.w, C - 16);
    near('a file’s height', file.h, 38);
    near('a file’s radius', file.radius, 4);
    near('its letter', (await box(page, `${COLUMN} [data-measure="git-file"] [role="img"]`, COLUMN)).x, 16);
    const counts = await box(page, `${COLUMN} [data-measure="git-file"] .whitespace-nowrap`, COLUMN);
    near('its counts end', counts.right, 16);
  }),
  ...both('git-tiles-commit-2480', TABS, async (page, { resize }) => {
    await resize(2480, 1400);
    await openCommit(page, 'Portability audit and plan');
  }),
  ...both('git-tiles-merge', TABS, async (page) => {
    await openCommit(page, 'Merge task/portability');
    same('what it took in', (await page.locator('[data-git-merge]').textContent())?.replace(/\s+/gu, ' ').trim(), 'task/portability into main');
    same('how many', (await page.locator('[data-git-brought-in]').textContent())?.trim(), '1 commit');
    same('its parents', await page.locator(`${COLUMN} [data-git-parent]`).count(), 2);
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
  // A commit of 40 files: its files' tile reaches 6 over the island's foot, its rows scroll in it.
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
  // A row of a tile chosen, under the pointer, at the keys and pressed.
  ...both('tiles-states', TABS, async (page, { shot }) => {
    await gitReady(page);
    const rows = page.locator(`${REFS} [data-ref-group="local"] [data-ref-row]`);
    await rows.nth(1).click();
    await rows.nth(3).hover();
    await pause(page, 200);
    await shot('chosen-hover');
    await press(page, 'ArrowDown');
    await page.mouse.move(700, 880);
    await pause(page, 200);
    await shot('keys');
    const at = await rows.nth(0).boundingBox();
    await page.mouse.move((at?.x ?? 0) + 40, (at?.y ?? 0) + 15);
    await page.mouse.down();
    await pause(page, 200);
    await shot('pressed');
    await page.mouse.up();
    near('a chosen row’s radius', (await box(page, `${REFS} [data-ref-row][aria-selected="true"]`, REFS)).radius, 4);
  }),
  // The keys on a button a row shows only then (a file's Edit in Changes): its ring whole, inside it.
  ...both('tiles-states-action', `${CHAT},panel:changes`, async (page, { shot }) => {
    const panel = '[data-panel="changes"]';
    const edit = page.locator(`${panel} [data-row-extra]`).first();
    await edit.waitFor({ state: 'attached', timeout: 10_000 });
    await pause(page, 700);
    await ringOn(page, edit);
    await shot(await themed(page, 'tiles-keys-action'));
    same('its ring inside it', await keysRing(page), { extra: true, offset: '-2px' });
  }),
  // The keys on a row of a commit's facts (a parent) and of several commits: inside the row, as a
  // file's, not on the tile's edge 2 px out.
  ...both('tiles-states-facts', TABS, async (page, { shot }) => {
    await openCommit(page, 'Clamp terminal resize to the runtime limits');
    await ringOn(page, page.locator(`${COLUMN} [data-git-parent]`).first());
    await shot(await themed(page, 'tiles-keys-parent'));
    same('a parent’s ring inside it', (await keysRing(page)).offset, '-2px');
  }),
  // Several commits: as far from their facts to their tile as a commit's author is from its facts.
  ...both('git-tiles-several', TABS, async (page) => {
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
    const tile = await box(page, `${pane} [data-tile]`, COLUMN);
    near('its facts over its tile', tile.y - (facts.y + facts.h), 14);
    await ringOn(page, page.locator(`${pane} [data-git-several-row]`).first());
    same('a commit’s ring inside it', (await keysRing(page)).offset, '-2px');
  }),
  ...both('ctx-loaded-tiles', 'demo,ext,open:m1,panel:context=loaded', async (page, { shot }) => {
    const panel = '[data-panel="context"]';
    await page.locator(`${panel} [data-group]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 900);
    const tiles = await boxes(page, `${panel} [data-group][data-tile]`, panel);
    same('every group a tile', tiles.length >= 5, true);
    for (const t of tiles) near('a tile’s x', t.x, 6);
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
      return [...document.querySelectorAll(`${sel} [data-group][data-tile]`)].flatMap((group) => {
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
    // A server's detail unfolded: on a ground a step off its tile, as it is off the island elsewhere.
    await page.locator(`${panel} [data-group="mcp"] [data-card] > [data-item]`).nth(1).click();
    await page.locator(`${panel} [data-group="mcp"] [data-detail]`).waitFor({ timeout: 5000 });
    await page.mouse.move(5, 700);
    await pause(page, 400);
    await shot(await themed(page, 'ctx-loaded-detail'));
    const [tile, detail] = await page.evaluate((sel) => {
      const ground = (at) => {
        const el = document.querySelector(`${sel} [data-group="mcp"]${at}`);
        return el ? getComputedStyle(el).backgroundColor : null;
      };
      return [ground(''), ground(' [data-detail]')];
    }, panel);
    same('the detail off its tile', tile !== null && detail !== null && tile !== detail, true);
  }),
  ...both('agents-tiles', 'ref,open:working,tabs:git=atlas+chat,panel:agents', async (page) => {
    const panel = '[data-panel="agents"]';
    await page.locator(`${panel} [data-agents-group]`).first().waitFor({ timeout: 10_000 });
    await pause(page, 600);
    const tiles = await boxes(page, `${panel} [data-agents-group][data-tile]`, panel);
    same('every group a tile', tiles.length > 0, true);
    for (const t of tiles) near('a tile’s x', t.x, 6);
  }),
  // Changes beside a chat: its lists tiles, Stage all in its head's corner, the commit block loose.
  ...both('changes-tiles', `${CHAT},panel:changes`, async (page) => {
    const panel = '[data-panel="changes"]';
    await page.locator(`${panel} [data-git-pane="panel"]`).waitFor({ timeout: 10_000 });
    await pause(page, 700);
    const C = (await box(page, panel, panel)).w;
    const tiles = await boxes(page, `${panel} [data-git-files][data-tile]`, panel);
    same('its lists tiles', tiles.length > 0, true);
    for (const t of tiles) near('a tile’s x', t.x, 6);
    const head = await box(page, `${panel} [data-git-files] > :first-child`, panel);
    near('a list’s head', head.h, 30);
    near('its label', await textX(page, `${panel} [data-git-files] > :first-child [data-cut-text]`, panel), 16);
    const stage = await box(page, `${panel} [data-git-head]`, panel);
    near('Stage all’s height', stage.h, 30);
    near('Stage all’s radius', stage.radius, 4);
    near('Stage all from the tile’s top', stage.y - tiles[0].y, 2);
    near('Stage all from the panel’s end', stage.right, 8);
    near('the commit block’s words', await textX(page, `${panel} [data-foot] [data-cut-text]`, panel), 16);
    near('its foot over the panel’s', (await box(page, `${panel} [data-foot]`, panel)).bottom, 0);
    same('the column', C > 300, true);
  }),
  // What says how the checkout stands is loose too, on the 16 px line clear of the island's corners:
  // a merge's banner, and the notice of what runs.
  ...both('changes-tiles-banner', `${CHAT},panel:changes,git-conflict`, async (page) => {
    const panel = '[data-panel="changes"]';
    await page.locator(`${panel} [data-git-banner]`).waitFor({ timeout: 10_000 });
    await pause(page, 700);
    const banner = await box(page, `${panel} [data-git-banner]`, panel);
    near('the banner from the side', banner.x, 16);
    near('and from the end', banner.right, 16);
  }),
  ...both('changes-tiles-status', `${CHAT},panel:changes,git-running`, async (page) => {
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
