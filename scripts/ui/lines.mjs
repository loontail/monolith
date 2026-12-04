// The line probe: no line begins or ends in empty space. On the screens where panes, heads and
// splits meet (the chat with its panels, the Git tab, files and viewers, the terminal, a page beside
// a chat, a folded side bar, the narrow window), in each island of the window's row and in the
// terminal in the main one's foot (each on its own; between two islands of the row 8 px of the frame
// with nothing drawn in it, the two as high), every 1 px line in an island longer than 32 px (a
// border, a `w-px` or `h-px` line, a pane head's foot line drawn as a shadow) must end, at both ends,
// (a) on the island's edge or on the edge of a scroll container that cuts it, (b) on the edge of a
// closed shape it stands in (a card, a field, a menu: a box with four borders, a ring, on itself or
// on its `::after`, or an outline),
// or (c) on another line that crosses its end. Content keeps its own rules and is left out: the
// transcript, code and diff rows, blame, tables, markdown's rules, the graph's own drawing (SVG),
// and the line of opened work, which runs from sign to sign. `lines:planted` puts a short line under
// a head and fails unless the probe names it.

import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pause } from './lib.mjs';
import { WINDOW } from './reference.mjs';
import { joinScenes } from './scenes.mjs';

const folder = dirname(fileURLToPath(import.meta.url));

/** Content, not structure (the divider rule's exemptions): no line in these is looked at. */
const CONTENT = [
  // The conversation: its rules ("Continued in …"), quotes, tables and framed blocks are its text's.
  '[role="log"]',
  // Code, diffs and blame: their rows' lines are the rows'.
  '.cm-editor',
  '[data-git-diff-rows]',
  '[data-diff]',
  'table',
  'hr',
  '[data-markdown-viewer]',
  // A document's own page: its slides' frames and its footnotes' rule are the document's.
  '[data-document-viewer] .select-text',
  // Lines that connect marks: opened work from one step's sign to the next, a name's pill to its
  // commit's node in the graph.
  '[data-on-line] > [data-line]',
  '[data-git-ref-link]',
].join(', ');

/**
 * What is wrong on the page: each line that ends in empty space, by its element and how far its end
 * is from the nearest place it could end. Runs in the page.
 */
function probe(CONTENT) {
  const TOL = 1.5;
  const LEAST = 32;
  const seen = (el) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const row = document.querySelector('[data-islands]');
  if (!row) return ['no row of islands ([data-islands]) on the page'];
  // Every island on screen and the terminal in the main one's foot are looked at one by one: a line
  // in one never ends on another's.
  const islands = [...document.querySelectorAll('[data-island]')].filter(seen);
  const terminal = [...document.querySelectorAll('[data-terminal-place]')].filter(seen);
  const problems = [...islands, ...terminal].flatMap((sheet) => lines(sheet));
  const tag = (el) =>
    `${el.tagName.toLowerCase()}${[...el.attributes]
      .filter((a) => a.name.startsWith('data-') && a.name !== 'data-island')
      .slice(0, 1)
      .map((a) => `[${a.name}]`)
      .join('')}`;
  // The row: side by side, 8 px of the frame between two with nothing drawn in it, all as high.
  const docked = islands
    .filter((el) => row.contains(el) && !el.closest('[data-panel-floating]'))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ el, r }, _, all) => !all.some((o) => o.el !== el && o.el.contains(el) && o.r.width > 0))
    .sort((a, b) => a.r.left - b.r.left);
  const bare = (colour) =>
    colour === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(colour) || /\/\s*0\)$/.test(colour);
  for (let i = 1; i < docked.length; i++) {
    const [{ r: L }, { el, r: I }] = [docked[i - 1], docked[i]];
    if (Math.abs(I.left - L.right - 8) > 0.5)
      problems.push(`${tag(el)}: the frame before the island is ${Math.round(I.left - L.right)} px, not 8`);
    if (Math.abs(I.top - L.top) > 0.5 || Math.abs(I.bottom - L.bottom) > 0.5)
      problems.push(`${tag(el)}: the island is not as high as the one before it (${Math.round(I.top)}-${Math.round(I.bottom)})`);
    for (let y = I.top + 4; y < I.bottom - 4; y += 40) {
      const at = document.elementFromPoint(I.left - 4, y);
      if (at && (at.closest('[data-island]') || !bare(getComputedStyle(at).backgroundColor)))
        problems.push(`${tag(el)}: something stands in the frame before the island at y ${Math.round(y)}`);
    }
  }
  return [...new Set(problems)];

  /** The lines of one sheet that end in empty space. */
  function lines(sheet) {
  const S = sheet.getBoundingClientRect();
  const clear = (colour) =>
    colour === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(colour) || /\/\s*0\)$/.test(colour);
  const side = (cs, s) => {
    const width = parseFloat(cs[`border${s}Width`]);
    return (
      width >= 0.5 &&
      width <= 1.5 &&
      !['none', 'hidden'].includes(cs[`border${s}Style`]) &&
      !clear(cs[`border${s}Color`])
    );
  };
  const name = (el) => {
    const data = [...el.attributes]
      .filter((a) => a.name.startsWith('data-'))
      .map((a) => `[${a.name}${a.value && a.value.length < 24 ? `="${a.value}"` : ''}]`);
    const classes = [...el.classList]
      .filter((c) => /^(border|w-px|h-px|surface|flex|grid)/.test(c))
      .slice(0, 4)
      .map((c) => `.${c.replace(/[[\]/:%.()#,]/g, '\\$&')}`);
    const parent = el.parentElement?.closest(
      '[data-pane], [data-git-tab], [data-file-tab], [data-panel], [data-island]',
    );
    const where =
      parent && parent !== sheet
        ? `${parent.tagName.toLowerCase()}${[...parent.attributes]
            .filter((a) => a.name.startsWith('data-'))
            .slice(0, 1)
            .map((a) => `[${a.name}]`)
            .join('')} `
        : '';
    return `${where}${el.tagName.toLowerCase()}${data.slice(0, 3).join('')}${classes.join('')}`;
  };

  /** Each element's clip (by the sheet and every clipping ancestor) and the scroll edges that cut it. */
  function clipOf(el) {
    let [x0, y0, x1, y1] = [S.left, S.top, S.right, S.bottom];
    const scrollers = [];
    for (let a = el.parentElement; a && a !== sheet; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const r = a.getBoundingClientRect();
      if (cs.overflowX !== 'visible') [x0, x1] = [Math.max(x0, r.left), Math.min(x1, r.right)];
      if (cs.overflowY !== 'visible') [y0, y1] = [Math.max(y0, r.top), Math.min(y1, r.bottom)];
      if (/auto|scroll/.test(cs.overflowX) || /auto|scroll/.test(cs.overflowY)) scrollers.push(r);
    }
    return { x0, y0, x1, y1, scrollers };
  }

  /** A closed shape: four borders, a ring or an outline. */
  const closed = (cs) =>
    ['Top', 'Right', 'Bottom', 'Left'].every((s) => side(cs, s)) ||
    /(^|,\s*)(rgba?\([^)]*\)|[a-z]+)?\s*0px 0px 0px [1-9]/.test(cs.boxShadow) ||
    (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1 && !clear(cs.outlineColor));

  const across = []; // horizontal lines: { y, x0, x1 }
  const down = []; // vertical lines: { x, y0, y1 }
  const boxes = []; // closed shapes' rects
  const candidates = [];
  for (const el of sheet.querySelectorAll('*')) {
    if (el instanceof SVGElement || !seen(el)) continue;
    // What stands in another island's tree is that island's, looked at on its own.
    if (el.closest('[data-island], [data-terminal-place]') !== sheet) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    const content = el.closest(CONTENT) !== null;
    // A card of rows carries its ring on an `::after` laid over them (under glass).
    const ring = getComputedStyle(el, '::after');
    if (closed(cs) || (ring.content !== 'none' && closed(ring))) {
      boxes.push(r);
      continue;
    }
    const clip = clipOf(el);
    const vis = {
      x0: Math.max(r.left, clip.x0),
      x1: Math.min(r.right, clip.x1),
      y0: Math.max(r.top, clip.y0),
      y1: Math.min(r.bottom, clip.y1),
    };
    if (vis.x1 <= vis.x0 || vis.y1 <= vis.y0) continue;
    const lines = [];
    if (side(cs, 'Left')) lines.push({ dir: 'down', x: r.left, ...vis });
    if (side(cs, 'Right')) lines.push({ dir: 'down', x: r.right - 1, ...vis });
    if (side(cs, 'Top')) lines.push({ dir: 'across', y: r.top, ...vis });
    if (side(cs, 'Bottom')) lines.push({ dir: 'across', y: r.bottom - 1, ...vis });
    const filled = !clear(cs.backgroundColor);
    if (filled && r.width <= 1.5 && r.height > LEAST) lines.push({ dir: 'down', x: r.left, ...vis });
    if (filled && r.height <= 1.5 && r.width > LEAST) lines.push({ dir: 'across', y: r.top, ...vis });
    // A pane's head closes what passes under it with a shadow at its foot, under its own box.
    if (el.hasAttribute('data-pane-head') && /0px 1px 0px/.test(cs.boxShadow) && r.bottom < clip.y1)
      lines.push({ dir: 'across', y: r.bottom, shadow: true, ...vis });
    for (const line of lines) {
      if (line.shadow) {
        across.push({ y: line.y, x0: line.x0, x1: line.x1 });
        if (!content && line.x1 - line.x0 > LEAST) candidates.push({ el, line, r, clip });
      } else if (line.dir === 'down') {
        if (line.x < vis.x0 - 0.5 || line.x > vis.x1 - 0.5) continue;
        down.push({ x: line.x, y0: line.y0, y1: line.y1 });
        if (!content && line.y1 - line.y0 > LEAST) candidates.push({ el, line, r, clip });
      } else {
        if (line.y < vis.y0 - 0.5 || line.y > vis.y1 - 0.5) continue;
        across.push({ y: line.y, x0: line.x0, x1: line.x1 });
        if (!content && line.x1 - line.x0 > LEAST) candidates.push({ el, line, r, clip });
      }
    }
  }

  const near = (a, b) => Math.abs(a - b) <= TOL;
  const problems = [];
  for (const { el, line, r, clip } of candidates) {
    const ends =
      line.dir === 'down'
        ? [
            ['top', line.y0, r.top, 'y0', 'top'],
            ['foot', line.y1, r.bottom, 'y1', 'bottom'],
          ]
        : [
            ['left end', line.x0, r.left, 'x0', 'left'],
            ['right end', line.x1, r.right, 'x1', 'right'],
          ];
    for (const [what, at, own, , edge] of ends) {
      const places = [];
      // (a) The sheet's edge, or the edge of a scroll container that cuts it.
      places.push(
        line.dir === 'down' ? (edge === 'top' ? S.top : S.bottom) : edge === 'left' ? S.left : S.right,
      );
      if (Math.abs(at - own) > TOL) for (const s of clip.scrollers) places.push(s[edge]);
      // (b) The edge of a closed shape it stands in.
      for (const b of boxes)
        if (
          line.dir === 'down'
            ? line.x >= b.left - TOL && line.x <= b.right + TOL
            : line.y >= b.top - TOL && line.y <= b.bottom + TOL
        )
          if (
            line.dir === 'down'
              ? line.y0 >= b.top - TOL && line.y1 <= b.bottom + TOL
              : line.x0 >= b.left - TOL && line.x1 <= b.right + TOL
          )
            places.push(b[edge]);
      // (c) A line across its end.
      if (line.dir === 'down') {
        for (const h of across)
          if (h.x0 - TOL <= line.x && line.x + 1 <= h.x1 + TOL) places.push(h.y, h.y + 1);
      } else {
        for (const v of down) if (v.y0 - TOL <= line.y && line.y + 1 <= v.y1 + TOL) places.push(v.x, v.x + 1);
      }
      if (places.some((p) => near(p, at))) continue;
      const gap = Math.min(...places.map((p) => Math.abs(p - at)));
      const where =
        line.dir === 'down'
          ? `x ${Math.round(line.x)}, y ${Math.round(line.y0)}-${Math.round(line.y1)}`
          : `y ${Math.round(line.y)}, x ${Math.round(line.x0)}-${Math.round(line.x1)}`;
      problems.push(
        `${name(el)} (${line.dir === 'down' ? 'a split' : 'a line'} at ${where}): its ${what} is ${Math.round(gap)} px from any line or edge`,
      );
    }
  }
  return problems;
  }
}

/** The lines on the page that end in empty space. */
export const dangling = (page) => page.evaluate(probe, CONTENT);

/** Fails the scene with every line that ends in empty space. */
async function judge(name, page) {
  const problems = await dangling(page);
  if (problems.length === 0) return;
  process.exitCode = 1;
  console.log(`ui-snapshot: FAIL ${name}: a line ends in empty space`);
  for (const problem of problems) console.log(`    ${problem}`);
}

/** Scrolls the first box under `within` that scrolls, by `by` px, as a wheel would. */
async function scrollIn(page, within, by) {
  const done = await page.evaluate(
    ([selector, delta]) => {
      for (const root of document.querySelectorAll(selector))
        for (const el of [root, ...root.querySelectorAll('*')]) {
          const cs = getComputedStyle(el);
          if (!/auto|scroll/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 8) continue;
          el.scrollTop += delta;
          el.dispatchEvent(new Event('scroll'));
          return true;
        }
      return false;
    },
    [within, by],
  );
  if (!done) throw new Error(`nothing scrolls under ${within}`);
  await pause(page, 300);
}

// ---- The scenes it looks at: the other files' own, as they bring the window there ----

const others = [];
for (const file of readdirSync(folder).sort()) {
  if (!file.endsWith('.mjs') || ['lines.mjs', 'scenes.mjs'].includes(file)) continue;
  const module = await import(pathToFileURL(`${folder}/${file}`).href);
  if (module.scenes) others.push([file, module.scenes]);
}
const { scenes: all } = joinScenes(others);

/**
 * The window of a screen of the reference: 1440 x 900, its tabs there. (A scene that says it is one
 * would be taken for a part of that screen.)
 */
async function screen(page, { resize }) {
  await resize(WINDOW.width, WINDOW.height);
  await page.locator('[data-tab-strip] [role="tab"]').first().waitFor({ timeout: 20_000 });
  await pause(page, 400);
}

/** `lines:<name>`: the scene `of` (a screen of the reference or another file's), then the probe. */
function after(name, of, then = async () => {}) {
  const scene = all.get(of);
  if (!scene || typeof scene !== 'object') throw new Error(`lines: no scene ${of} over the mocks`);
  const own = `lines:${name}`;
  return {
    [own]: {
      mocks: scene.mocks,
      run: async (page, tools) => {
        if (scene.ref) await screen(page, tools);
        await scene.run(page, tools);
        await then(page, tools);
        await judge(own, page);
      },
    },
  };
}

export const scenes = {
  // The chat and its right panel: one split, the sheet's whole height.
  ...after('changes', 'ref:changes'),
  // A shorter window, so the panel's page scrolls under its head.
  ...after('ctx-scrolled', 'ref:ctx', async (page, { resize }) => {
    await resize(1440, 560);
    await pause(page, 300);
    await scrollIn(page, '[data-panel]', 160);
  }),
  ...after('ctx', 'ref:ctx'),
  ...after('dec', 'ref:dec'),
  // The Git tab: three heads, two splits; a merge's commit, Find's strip, the lanes scrolled, a
  // file in the graph's place, the merge tool.
  ...after('gitc', 'ref:gitc'),
  ...after('git-details-merge', 'git-details-merge'),
  ...after('git-find', 'git-find'),
  // The graph's lanes are exempt as drawing, but not where they end: wider than their column, they
  // still run down to the sheet's edge (their scroll bar lies over them), never above an empty band.
  ...after('git-lanes-scrolled', 'git-lanes', async (page) => {
    await scrollIn(page, '[data-git-middle]', 220);
    const ends = await page.evaluate(() => {
      const rows = document.querySelector('[data-git-rows]')?.getBoundingClientRect();
      const sheet = document.querySelector('[data-git-graph-island]')?.getBoundingClientRect();
      if (!rows || !sheet) return { rows: null, lanes: null };
      const lanes = [...document.querySelectorAll('[data-git-rows] svg')]
        .map((svg) => svg.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.top < rows.bottom - 1)
        .reduce((low, r) => Math.max(low, Math.min(r.bottom, rows.bottom)), 0);
      return { rows: Math.round(sheet.bottom - rows.bottom), lanes: Math.round(rows.bottom - lanes) };
    });
    if (ends.rows !== 0 || ends.lanes !== 0) {
      process.exitCode = 1;
      console.log(
        `ui-snapshot: FAIL lines:git-lanes-scrolled: the rows end ${ends.rows} px above the sheet's edge, the lanes ${ends.lanes} px above the rows' foot`,
      );
    }
  }),
  ...after('gitd', 'ref:gitd'),
  ...after('git-merge-tool', 'git-merge-tool'),
  // A file and its viewers: the status row, blame, Compare, a document's outline, an archive's tree.
  ...after('file', 'ref:file'),
  ...after('file-blame', 'file-blame'),
  ...after('file-compare', 'file-compare-edge'),
  ...after('viewer-document', 'viewer-document-contents'),
  ...after('viewer-archive', 'viewer-archive'),
  // The terminal's split, a page beside the chat, the side bar hidden, the narrow window.
  ...after('term', 'ref:term'),
  ...after('webs', 'ref:webs'),
  ...after('bare', 'ref:bare'),
  ...after('frame-narrow', 'frame-narrow'),
  ...after('git-narrow', 'git-narrow'),
  // A short line under the right panel's head: the probe must name it.
  'lines:planted': {
    mocks: all.get('ref:changes').mocks,
    run: async (page, tools) => {
      await screen(page, tools);
      await all.get('ref:changes').run(page, tools);
      const planted = await page.evaluate(() => {
        const head = document.querySelector('[data-panel] [data-pane-head]');
        const panel = head?.closest('[data-pane]');
        if (!head || !panel) return false;
        const line = document.createElement('div');
        line.setAttribute('data-planted', '');
        const top = head.getBoundingClientRect().bottom - panel.getBoundingClientRect().top + 24;
        line.style.cssText = `position:absolute;left:120px;top:${top}px;height:120px;border-left:1px solid var(--line)`;
        panel.style.position ||= 'relative';
        panel.append(line);
        return true;
      });
      if (!planted) throw new Error('no panel head to plant a line under');
      const problems = await dangling(page);
      const named = problems.filter((p) => p.includes('[data-planted]'));
      if (named.length !== 2) {
        process.exitCode = 1;
        console.log('ui-snapshot: FAIL lines:planted: the probe did not name the planted line alone');
        for (const problem of problems.length ? problems : ['(it named nothing)'])
          console.log(`    ${problem}`);
      } else console.log(`ui-snapshot: lines:planted: the probe names it: ${named[0]}`);
    },
  },
};
