// Scenes of the Git graph as a table: its ruled head over the columns it shows at each width of the
// window (who only where the message keeps its room; no hash), each name over its cells, the
// rules at the columns' edges from the head's top line to the island's foot, and the Graph column
// fitted to the lanes the first rows show, up to nine of them and 30 % of the table.

import { mock, pause, pixel, same } from './lib.mjs';

const TABS = 'ref,open:working,tabs:git=atlas,column:changes';
/** A scene of the Git tab, its rows read. */
const tab = (flags, run) =>
  mock([TABS, flags].filter(Boolean).join(','), async (page, tools) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
    // The pointer off the rows: none of them under it.
    await page.mouse.move(5, 5);
    await pause(page, 500);
    await run(page, tools);
  });

/** The windows of the table's widths: a 1440, a 1920 and his 2480. */
const WINDOWS = [
  [1440, 900],
  [1920, 1080],
  [2480, 1484],
];
/** The columns each shows. */
const SHOWN = {
  1440: ['refs', 'graph', 'message', 'when'],
  1920: ['refs', 'graph', 'message', 'author', 'when'],
  2480: ['refs', 'graph', 'message', 'author', 'when'],
};
/** A row's cell of each column. */
const CELLS = {
  refs: '[data-git-refs-cell]',
  graph: '[data-git-graph-cell]',
  message: '[data-git-subject]',
  author: '[data-git-author-cell]',
  when: '[data-git-when-cell]',
};

const head = (page) => page.locator('[data-git-graph-head]');
/** Git's tools while they float over the graph: out of the pixels' way (their shadow falls on the head). */
const unfloat = (page) =>
  page.locator('[data-git-toolbar]').evaluate((el) => {
    if (getComputedStyle(el).position === 'absolute') el.style.visibility = 'hidden';
  });
/** The columns the head shows, each its name's box. */
const heads = (page) =>
  head(page)
    .locator(':scope > [data-column]')
    .evaluateAll((all) =>
      all.map((el) => {
        const box = el.getBoundingClientRect();
        return { id: el.dataset.column, x: box.x, width: box.width };
      }),
    );
/** A colour of the page's tokens (an opaque one) as [r, g, b]. */
const token = (page, name) =>
  page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.querySelector('[data-git-graph]')?.append(probe);
    const rgb = getComputedStyle(probe).color.match(/\d+/gu).slice(0, 3).map(Number);
    probe.remove();
    return rgb;
  }, name);
/** The two colours are one (a step of rounding apart at most). */
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
function alike(what, is, should) {
  if (!near(is, should)) throw new Error(`${what}: rgb(${is}), not rgb(${should})`);
}
function unlike(what, is, not) {
  if (near(is, not)) throw new Error(`${what}: rgb(${is}), the rule's`);
}

export const scenes = {
  // At a 1440, a 1920 and a 2480 window the head shows the columns the table has room for, each
  // name over its column's cells: at the same x, as wide.
  'git-table-columns': tab('', async (page, { shot }) => {
    for (const [width, height] of WINDOWS) {
      await page.setViewportSize({ width, height });
      await pause(page, 500);
      const shown = await heads(page);
      same(`the heads at ${width}`, shown.map((h) => h.id), SHOWN[width]);
      // The first commit's row: its cells as wide as their heads, where they are.
      const row = page.locator('[data-git-rows] [data-git-row]').nth(1);
      for (const { id, x, width: w } of shown) {
        const cell = await row.locator(CELLS[id]).first().boundingBox();
        if (!cell || Math.abs(cell.x - x) > 0.5 || Math.abs(cell.width - w) > 0.5)
          throw new Error(`${id} at ${width}: its cell ${cell?.x}+${cell?.width}, its head ${x}+${w}`);
      }
      // Each name stands over its cells' words: the names' and when's at the right, the rest at
      // the left, 8 px in.
      const sides = await head(page)
        .locator(':scope > [data-column]')
        .evaluateAll((all) =>
          all.map((el) => {
            const box = el.getBoundingClientRect();
            const name = el.querySelector('[data-cut-text]').getBoundingClientRect();
            return [el.dataset.column, Math.round(name.left - box.left), Math.round(box.right - name.right)];
          }),
        );
      for (const [id, left, right] of sides) {
        const end = id === 'refs' || id === 'when';
        if (end ? right !== 8 : left !== 8) throw new Error(`${id}'s name at ${width}: ${left} px in, ${right} from its end`);
      }
      await shot(`git-table-${width}`);
    }
  }),
  // The rules: at each edge of a column but the last the pixel is the line's in the head's middle,
  // in a row neither chosen nor under the pointer, and 4 px above the island's foot; in the chosen
  // row the chosen ground covers it; 1 px inside the island's right rim there is none. The head's
  // top and foot lines run from rim to rim. At a 1440 and a 2480 window, in Dusk and in Fog.
  ...Object.fromEntries(
    [
      ['git-table-rules', ''],
      ['git-table-rules-fog', 'theme:light'],
    ].map(([name, flags]) => [
      name,
      tab(flags, async (page, { shot }) => {
        for (const [width, height] of [WINDOWS[0], WINDOWS[2]]) {
          await page.setViewportSize({ width, height });
          await page.mouse.move(5, 5);
          await unfloat(page);
          await pause(page, 500);
          const line = await token(page, '--line');
          const island = await page.locator('[data-git-graph-island]').boundingBox();
          const top = await head(page).boundingBox();
          same(`the head at ${width}`, Math.round(top.height), 28);
          const rows = page.locator('[data-git-rows] [data-git-row]');
          const chosen = await page.locator('[data-git-rows] [data-git-row][aria-selected="true"]').boundingBox();
          // A row neither chosen nor under the pointer: the fourth.
          const plain = await rows.nth(3).boundingBox();
          if (!chosen || !plain) throw new Error('no rows');
          const shown = await heads(page);
          const edges = shown.slice(0, -1).map((h) => Math.round(h.x + h.width) - 1);
          same(`the rules at ${width}`, edges.length, SHOWN[width].length - 1);
          for (const [i, x] of edges.entries()) {
            const what = `${shown[i].id}'s rule at ${width}`;
            alike(`${what}, in the head`, await pixel(page, x, top.y + 14), line);
            // Off the line from the names to the node, in the row's top part.
            alike(`${what}, in a row`, await pixel(page, x, plain.y + 6), line);
            alike(`${what}, at the island's foot`, await pixel(page, x, island.y + island.height - 4), line);
            const ground = await pixel(page, x - 3, chosen.y + 6);
            alike(`${what}, in the chosen row`, await pixel(page, x, chosen.y + 6), ground);
            unlike(`${what}, the chosen ground`, ground, line);
          }
          const inside = Math.round(island.x + island.width) - 2;
          for (const [where, y] of [
            ['in the head', top.y + 14],
            ['in a row', plain.y + 6],
          ])
            unlike(`1 px inside the right rim ${where} at ${width}`, await pixel(page, inside, y), line);
          for (const [where, y] of [
            ['top', top.y],
            ['foot', top.y + top.height - 1],
          ])
            for (const x of [Math.round(island.x) + 1, Math.round(island.x + island.width / 2), inside])
              alike(`the head's ${where} line at ${x} at ${width}`, await pixel(page, x, y), line);
          await shot(`${name}-${width}`);
        }
      }),
    ]),
  ),
  // At 900 x 560 beside Commit details the table is 272 px: the names keep their least, 88, where
  // every row's first pill keeps the first letters of its name; the message gives the rest.
  'git-table-narrow-names': tab('narrow', async (page) => {
    const rows = page.locator('[data-git-rows] [data-git-row]');
    await rows.nth(3).locator('[data-git-subject]').click();
    await page.locator('[data-git-column-head]').waitFor({ timeout: 5000 });
    await page.mouse.move(5, 5);
    await pause(page, 800);
    const widths = Object.fromEntries((await heads(page)).map((h) => [h.id, Math.round(h.width)]));
    same('the columns', widths, { refs: 88, graph: 56, message: 128 });
    const letters = await page
      .locator('[data-git-rows] [data-git-names]')
      .evaluateAll((all) =>
        all.map((el) => Math.round(el.querySelector('[data-cut-text]')?.getBoundingClientRect().width ?? 0)),
      );
    if (letters.length < 4 || letters.some((w) => w < 12))
      throw new Error(`a pill without a letter of its name: ${letters.join(', ')} px`);
  }),
  // The Graph column is as wide as the lanes the first rows show, up to nine of them and 30 % of
  // the table: fifteen lanes take 208 px at most, the rest scroll in it, the nodes they cut out
  // pinned at its right edge. Read down the history it keeps its width; Only matches fits it again
  // to the rows that stand.
  'git-graph-fit': tab('git-lanes', async (page, { shot }) => {
    const graphWidth = () =>
      head(page)
        .locator('[data-column="graph"]')
        .evaluate((el) => el.getBoundingClientRect().width);
    const room = () => page.locator('[data-git-rows]').evaluate((el) => el.clientWidth);
    for (const [width, height] of [WINDOWS[0], WINDOWS[2]]) {
      await page.setViewportSize({ width, height });
      await pause(page, 500);
      const [graph, table] = [await graphWidth(), await room()];
      same(`at most nine lanes at ${width}`, graph <= 208, true);
      same(`at most 30 % of the table at ${width}`, graph <= Math.max(56, Math.round(0.3 * table)), true);
      same(`as wide as either at ${width}`, Math.round(graph), Math.min(208, Math.round(0.3 * table)));
      same(`pinned at the right at ${width}`, (await page.locator('[data-git-rows] [data-git-pinned="right"]').count()) > 3, true);
      await shot(`git-graph-fit-${width}`);
    }
  }),
  // A merge that adds a lane to the first rows fits the column to it again: no lane is left pinned
  // at its edge.
  'git-graph-fit-grows': tab('', async (page) => {
    const graphWidth = () =>
      head(page)
        .locator('[data-column="graph"]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    same('as wide as its three lanes', await graphWidth(), 76);
    // The branch's pill, cut in its column: under the pointer the list stands over it, its pill there.
    const full = 'refs/heads/task/usage-ring';
    const pill = page.locator(`[data-git-rows] [data-git-ref="${full}"]`).first();
    await pill.hover({ force: true });
    await pause(page, 200);
    const listed = page.locator(`[data-git-refs-all] [data-git-ref="${full}"]`);
    await ((await listed.count()) > 0 ? listed : pill).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Merge task/usage-ring into main' }).click();
    await page.locator('[data-git-rows] [data-git-row]').filter({ hasText: 'Merge task/usage-ring' }).first().waitFor();
    await page.mouse.move(5, 5);
    await pause(page, 600);
    same('as wide as its four lanes', await graphWidth(), 98);
    same('none pinned', await page.locator('[data-git-rows] [data-git-pinned]').count(), 0);
  }),
  'git-graph-fit-scrolled': tab('git-history', async (page) => {
    const graphWidth = () =>
      head(page)
        .locator('[data-column="graph"]')
        .evaluate((el) => el.getBoundingClientRect().width);
    const before = await graphWidth();
    const rows = page.locator('[data-git-rows]');
    for (const top of [500, 1000, 1500, 2000]) {
      await rows.evaluate((el, top) => (el.scrollTop = top), top);
      await pause(page, 300);
    }
    same('scrolled 2000 px', await rows.evaluate((el) => el.scrollTop), 2000);
    same('the column as it was', await graphWidth(), before);
  }),
  'git-graph-fit-only': tab('', async (page, { shot }) => {
    const graphWidth = () =>
      head(page)
        .locator('[data-column="graph"]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const all = await graphWidth();
    same('as wide as its three lanes', all, 76);
    await page.locator('[data-git-rows] [data-git-row]').first().click();
    await page.keyboard.press('Control+KeyF');
    await page.locator('[data-find-window]').waitFor();
    await page.locator('[data-find-filters-button]').click();
    await page.locator('button[data-find-chip="author"]').click();
    await page.locator('[data-find-menu="author"] [data-pick-row][data-value="k.kim@work.example"]').click();
    await pause(page, 300);
    if (await page.locator('[data-find-menu="author"]').isVisible()) await page.keyboard.press('Escape');
    await pause(page, 300);
    same('greyed, the rows stand where they were', await graphWidth(), all);
    // Only matches, in the Filters menu, which stays open.
    await page.locator('[data-find-only]').click();
    await pause(page, 600);
    const only = await graphWidth();
    same('only Kim’s, fitted to their lanes', only < all, true);
    await shot('git-graph-fit-only');
    await page.locator('[data-find-only]').click();
    await pause(page, 600);
    same('all again', await graphWidth(), all);
  }),
  // The chosen band and the veil under the pointer end at the island's inner edge: the island's rim
  // at each side of the rows is as it is beside a row at rest, untinted, in Dusk and in Fog.
  ...Object.fromEntries(
    [
      ['git-table-band-edge', ''],
      ['git-table-band-edge-fog', 'theme:light'],
    ].map(([name, flags]) => [
      name,
      tab(flags, async (page) => {
        const rows = page.locator('[data-git-rows] [data-git-row]');
        const island = await page.locator('[data-git-graph-island]').boundingBox();
        if (!island) throw new Error('no island');
        /** The rim's pixel at each side of row `i`. */
        const rim = async (i) => {
          const box = await rows.nth(i).boundingBox();
          const y = Math.round(box.y + box.height / 2);
          return [
            await pixel(page, Math.floor(island.x), y),
            await pixel(page, Math.ceil(island.x + island.width) - 1, y),
          ];
        };
        // At rest, then the one chosen and the other under the pointer.
        const rest = [await rim(3), await rim(6)];
        await rows.nth(3).click();
        await rows.nth(6).hover();
        await pause(page, 400);
        const now = [await rim(3), await rim(6)];
        ['the chosen band', 'the veil under the pointer'].forEach((what, i) =>
          now[i].forEach((is, side) => {
            if (!near3(is, rest[i][side]))
              throw new Error(`the rim at the ${side ? 'right' : 'left'} of ${what}: rgb(${is}), not rgb(${rest[i][side]})`);
          }),
        );
      }),
    ]),
  ),
  // A chosen row is the chosen plate over the pane's frost, which the frame's light glows through:
  // under the light of each hue a project's colour may have (lib/frame.ts: one lightness and chroma
  // per theme) and under none, in Dusk and in Fog, its words read 4.5:1 as the page paints them, the
  // lines crossing it 3:1, and the room of the lanes' edge shows the row's own ground, as just past
  // the column's rule, chosen or not. A row under the pointer has the veil of a row in a pane.
  ...Object.fromEntries(
    [
      ['git-table-chosen-light', '', 'oklch(0.48 0.09 H)'],
      ['git-table-chosen-light-fog', ',theme:light', 'oklch(0.93 0.05 H)'],
    ].map(([name, flags, light]) => [
      name,
      tab(`git-lanes${flags}`, async (page, { shot }) => {
        const rows = page.locator('[data-git-rows] [data-git-row]');
        // Three branches' lines cross the row of the first of them.
        await rows.nth(3).click();
        await page.mouse.move(5, 5);
        await unfloat(page);
        await pause(page, 400);
        const chosen = rows.nth(3);
        same('chosen', await chosen.getAttribute('aria-selected'), 'true');
        const edge = await head(page)
          .locator('[data-column="graph"]')
          .evaluate((el) => Math.round(el.getBoundingClientRect().right));
        for (const hue of [null, ...Array.from({ length: 12 }, (_, i) => i * 30)]) {
          await page.evaluate(
            ([dark, light]) => {
              const root = document.documentElement.style;
              for (const [name, value] of [
                ['--project-dark', dark],
                ['--project-light', light],
              ])
                if (value) root.setProperty(name, value);
                else root.removeProperty(name);
            },
            hue === null ? [null, null] : [light.replace('H', hue), light.replace('H', hue)],
          );
          await pause(page, 150);
          const what = hue === null ? 'no light' : `the light of hue ${hue}`;
          const box = await chosen.boundingBox();
          if (!box) throw new Error('no chosen row');
          // The band where nothing stands on it: over the words, at the message's start.
          const band = await pixel(page, edge + 3, box.y + 3);
          const inks = await chosen.evaluate((row) => {
            const rgb = (css) => css.match(/\d+(\.\d+)?/gu).slice(0, 3).map(Number);
            // The message and the when; the names stand on their pills' own grounds.
            const words = [...row.querySelectorAll('[data-cut-text]')].filter(
              (el) => el.textContent?.trim() && !el.closest('[data-git-refs-cell]'),
            );
            const lines = [...row.querySelectorAll('[data-git-lanes] path')];
            return {
              words: words.map((el) => [el.textContent.trim(), rgb(getComputedStyle(el).color)]),
              lines: lines.map((el) => rgb(getComputedStyle(el).stroke)),
            };
          });
          if (inks.words.length < 2 || inks.lines.length < 3) throw new Error(`${what}: ${JSON.stringify(inks)}`);
          for (const [text, ink] of inks.words)
            if (contrast(ink, band) < 4.5)
              throw new Error(`${what}: "${text}" ${contrast(ink, band).toFixed(2)}:1 on the band rgb(${band})`);
          for (const ink of inks.lines)
            if (contrast(ink, band) < 3)
              throw new Error(`${what}: a line rgb(${ink}) ${contrast(ink, band).toFixed(2)}:1 on the band`);
          const least = (inks) => Math.min(...inks.map((ink) => contrast(ink, band))).toFixed(2);
          console.log(
            `    ${name}, ${what}: the band rgb(${band}), words ${least(inks.words.map(([, ink]) => ink))}, lines ${least(inks.lines)}`,
          );
          for (const [where, n] of [
            ['chosen', 3],
            ['at rest', 6],
          ]) {
            const at = await rows.nth(n).boundingBox();
            const [inside, past] = [await pixel(page, edge - 14, at.y + 3), await pixel(page, edge + 3, at.y + 3)];
            if (!near3(inside, past))
              throw new Error(`${what}, ${where}: the edge's room rgb(${inside}), past the rule rgb(${past})`);
          }
          if (hue === null || hue === 210) await shot(`${name}-${hue ?? 'none'}`);
        }
        // Under the pointer: the veil of a row in a pane, the chosen one as it is.
        await rows.nth(6).hover();
        await pause(page, 300);
        const veils = await rows.evaluateAll((all) => {
          const probe = all[0].appendChild(document.createElement('span'));
          probe.style.color = 'var(--hover-row)';
          const veil = getComputedStyle(probe).color;
          probe.style.color = 'var(--chosen-fill)';
          const plate = getComputedStyle(probe).color;
          probe.remove();
          const ground = (n) => getComputedStyle(all[n]).backgroundColor;
          return [ground(6) === veil, ground(3) === plate];
        });
        same('the veil under the pointer, the chosen plate', veils, [true, true]);
      }),
    ]),
  ),
};

/** The two colours are one but for the pane's grain (three steps apart at most). */
const near3 = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);
const linear = (v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** WCAG's contrast of two colours, [r, g, b] each. */
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
