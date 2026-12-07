// Scenes of the rows' states on glass: where a row says what one is on (the side bar, the tabs,
// Git's branches and graph, the Files tree, Changes, Agents, Settings' pages), at rest, under the
// pointer, pressed, chosen, with the keys' ring, the project switcher open, a tab dragged; over a
// saturated project's glow (orchid) and a pale one (stone), in Dusk (`rows-states`) and Fog
// (`rows-states-light`). Each picture is a crop at the scale of the run (`--scale=2` for the look of a
// row's edge), named `<scene>-<glow>-<place>.png`. On the side bar the tones of a row's padding are
// read back from the screen: under the pointer a step from rest, chosen a step more, pressed lit (a
// share of the chosen plate under the light of the press, which stands in its middle when the press
// is forced), between rest and chosen, the words 4.5:1 on each. `rows-press` (`-light` in Fog)
// presses rows, tabs and glass buttons with the mouse and pulls each toward its sides: lit, its light
// following the pointer, its stretch never cut by a list, the tab strip or a head nor covering the
// tab, button or row beside it, let go past the cancel distance (lib/pressLight.ts).
// `rows-press-frames` (`-light` in Fog) holds the page's clocks and draws a press frame by frame
// (a side bar row, a tab, a Git tool, the Commit button; the keys on the Git tool): it gives within its
// box, springs past its size and blooms as it is let go and rests; with less motion nothing gives or
// blooms. `rows-pick` (`-light` in Fog) clicks a chat of the side bar and a tab and reads the page's
// frames: what the click chose is chosen whole at once, what was chosen before goes within about
// 100 ms, and the two never dip together.

import { writeFile } from 'node:fs/promises';
import { checked, pause } from './lib.mjs';

/** A project's glow, in Dusk and in Fog. */
const GLOWS = { orchid: ['#913991', '#ffe2ed'], stone: ['#6c6156', '#edebe6'] };
const TABS =
  'open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs+file=atlas/README.md+browser=localhost:5173+git=atlas';

/** The page anew over the mocks' world with `flags`, in its theme, glowing with `glow`; nothing
 * moves in it but with `moving`. */
async function open(page, flags, light, glow, moving = false) {
  const url = new URL(page.url());
  url.searchParams.set('devMocks', ['ref', flags, light && 'theme:light'].filter(Boolean).join(','));
  await page.goto(url.href, { waitUntil: 'load' });
  await page.locator('[data-side-bar]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.addStyleTag({
    content: `:root{--project-dark:${glow[0]}!important;--project-light:${glow[1]}!important}
      *,*::before,*::after{caret-color:transparent!important}
      ${moving ? '' : '*,*::before,*::after{transition:none!important;animation-duration:0s!important}'}`,
  });
  await page.mouse.move(700, 600);
  await pause(page, 700);
}

/** Forces the states of the pointer or the keys on the `nth` element `selector` finds. */
async function force(page, selector, states, nth = 0) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const element = page.locator(selector).nth(nth);
  await element.evaluate((el) => el.setAttribute('data-forced-here', ''));
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-forced-here]' });
  const forcedPseudoClasses = states.flatMap((s) => (s === 'focus-visible' ? ['focus', 'focus-visible'] : [s]));
  await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses });
  await element.evaluate((el) => el.removeAttribute('data-forced-here'));
}

const keys = (page) => page.evaluate(() => document.documentElement.setAttribute('data-keys', ''));

async function hover(page, selector, nth = 0) {
  const box = await page.locator(selector).nth(nth).boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  await pause(page);
}

async function box(page, selector, pad = 0) {
  const b = await page.locator(selector).first().boundingBox();
  return { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + 2 * pad, height: b.height + 2 * pad };
}

/** The mean colour the page paints in `clip` (CSS px), as [r, g, b], read back through a canvas. */
async function tone(page, clip) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const bytes = context.getImageData(0, 0, image.width, image.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < bytes.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += bytes[i + c];
    return sum.map((v) => Math.round(v / (bytes.length / 4)));
  }, png);
}

const linear = (v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** The tone in a row's left padding: a patch of 4 x 6 px inside its ring. */
async function padding(page, selector) {
  const b = await page.locator(selector).first().boundingBox();
  return tone(page, { x: b.x + 3, y: b.y + b.height / 2 - 3, width: 4, height: 6 });
}

/** Each place: its flags, what it does, and the crop it returns. */
const PLACES = {
  side: [
    'open:done,tabs:git=atlas+chat',
    async (page, light) => {
      await hover(page, '[data-chat-row="decide"]');
      await force(page, '[data-chat-row="sketch"]', ['hover', 'active']);
      await force(page, '[data-side-row="search"]', ['focus-visible']);
      await keys(page);
      await pause(page);
      // The rows' tones as painted: at rest, under the pointer, pressed, chosen.
      // The rows' words on the frame: the text's own (`data-on-frame`).
      const fg = await page.evaluate(() => {
        const value = getComputedStyle(document.querySelector('[data-side-bar]')).getPropertyValue('--fg').trim();
        return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16));
      });
      const tones = {
        rest: await padding(page, '[data-chat-row="working"]'),
        hover: await padding(page, '[data-chat-row="decide"]'),
        pressed: await padding(page, '[data-chat-row="sketch"]'),
        chosen: await padding(page, '[data-chat-row="done"]'),
      };
      console.log(
        `    ${Object.entries(tones)
          .map(([k, v]) => `${k} ${hex(v)} (${contrast(fg, v).toFixed(2)})`)
          .join(', ')}`,
      );
      const problems = [];
      for (const [k, v] of Object.entries(tones))
        if (contrast(fg, v) < 4.5) problems.push(`the words on a row ${k}: ${contrast(fg, v).toFixed(2)}`);
      const step = (a, b) => contrast(tones[a], tones[b]);
      const darker = (a, b) => luminance(tones[a]) < luminance(tones[b]);
      if (step('hover', 'rest') < 1.05) problems.push(`hover/rest ${step('hover', 'rest').toFixed(3)}`);
      if (step('chosen', 'hover') < (light ? 1.25 : 1.15))
        problems.push(`chosen/hover ${step('chosen', 'hover').toFixed(3)}`);
      if (!darker('rest', 'pressed')) problems.push('a row pressed is not lit over one at rest');
      if (!darker('pressed', 'chosen')) problems.push('a row pressed is lit past the chosen one');
      if (light ? !darker('hover', 'rest') : darker('hover', 'rest'))
        problems.push(`a row under the pointer goes the wrong way from rest`);
      if (darker('chosen', 'rest')) problems.push('the chosen row is darker than the frame');
      if (problems.length > 0) throw new Error(problems.join('; '));
      return { x: 0, y: 88, width: 248, height: 336 };
    },
  ],
  'side-chosen': [
    'open:done,tabs:git=atlas+chat',
    async (page) => {
      await hover(page, '[data-chat-row="done"]');
      await force(page, '[data-side-row="new"]', ['hover']);
      return { x: 0, y: 88, width: 248, height: 336 };
    },
  ],
  'side-new': [
    'open:working,tabs:git=atlas+new=atlas,column:files',
    async (page) => {
      await page.mouse.move(700, 600);
      return { x: 0, y: 40, width: 248, height: 150 };
    },
  ],
  switcher: [
    'open:done,tabs:git=atlas+chat',
    async (page) => {
      await page.locator('[data-side-row="project"]').click();
      await pause(page, 400);
      const b = await page.locator('[data-project-switch] [data-pick-row]').nth(1).boundingBox();
      await page.mouse.move(b.x + 60, b.y + b.height / 2);
      await pause(page, 300);
      const list = await box(page, '[data-project-switch]', 16);
      const expanded = await page.locator('[data-side-row="project"]').getAttribute('aria-expanded');
      if (expanded !== 'true') throw new Error('the switcher is not open');
      return { x: 0, y: 40, width: Math.max(list.x + list.width, 300), height: list.y + list.height - 40 };
    },
  ],
  tabs: [
    TABS,
    async (page) => {
      await hover(page, '[role="tab"]:not([data-on])', 1);
      await force(page, '[role="tab"]:not([data-on])', ['hover', 'active'], 3);
      return { x: 200, y: 0, width: 980, height: 46 };
    },
  ],
  'tabs-keys': [
    TABS,
    async (page) => {
      await hover(page, '[role="tab"][data-on]');
      await force(page, '[role="tab"]:not([data-on])', ['focus-visible'], 2);
      await force(page, '[role="tab"][data-on]', ['focus-visible']);
      await keys(page);
      return { x: 200, y: 0, width: 980, height: 46 };
    },
  ],
  'tabs-drag': [
    TABS,
    async (page) => {
      const b = await page.locator('[role="tab"]:not([data-on])').nth(2).boundingBox();
      await page.mouse.move(b.x + 30, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + 45, b.y + b.height / 2, { steps: 3 });
      await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 3 });
      await pause(page);
      if ((await page.locator('[data-dragging]').count()) !== 1) throw new Error('no tab is lifted while dragged');
      return { x: 200, y: 0, width: 980, height: 46 };
    },
  ],
  git: [
    'open:working,tabs:git=atlas,column:changes',
    async (page) => {
      await hover(page, '[data-ref-row]:not([data-ref-current])', 1);
      await force(page, '[data-ref-row]:not([data-ref-current])', ['hover', 'active'], 3);
      return { x: 240, y: 36, width: 640, height: 520 };
    },
  ],
  graph: [
    'open:working,tabs:git=atlas,column:changes',
    async (page) => {
      await page.locator('[data-git-row]').nth(3).click();
      await pause(page, 300);
      const g = await box(page, '[data-git-graph-island]');
      await page.mouse.move(g.x + 300, g.y + 200);
      await pause(page);
      return { x: g.x - 10, y: g.y - 6, width: 720, height: 360 };
    },
  ],
  files: [
    'open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs,panel:files',
    async (page) => {
      const p = await box(page, '[data-panel]', 8);
      await page.mouse.move(p.x + 120, p.y + 150);
      await pause(page);
      return { x: p.x, y: p.y, width: p.width, height: Math.min(p.height, 520) };
    },
  ],
  changes: [
    'open:done,tabs:git=atlas+chat,panel:changes',
    async (page) => {
      const p = await box(page, '[data-panel]', 8);
      await page.mouse.move(p.x + 120, p.y + 130);
      await pause(page);
      return { x: p.x, y: p.y, width: p.width, height: Math.min(p.height, 420) };
    },
  ],
  agents: [
    'open:working,tabs:git=atlas+chat,panel:agents',
    async (page) => {
      const p = await box(page, '[data-panel]', 8);
      await hover(page, '[data-agent-row]', 1);
      return { x: p.x, y: p.y, width: p.width, height: Math.min(p.height, 420) };
    },
  ],
  settings: [
    'open:working,tabs:git=atlas+chat,panel:agents,settings:general',
    async (page) => {
      const m = await box(page, '[role="dialog"] [data-on-frame]');
      await page.mouse.move(m.x + 80, m.y + 150);
      await pause(page);
      return { x: m.x - 8, y: m.y - 8, width: m.width + 60, height: 380 };
    },
  ],
};

/**
 * What a press holds and how it is drawn (lib/pressLight.ts), read in the page: `data-held` and
 * `data-held-off`, the light's place, whether it is lit and how much of it the pointer's distance
 * leaves (`--press-near`), the plate's box as drawn, and the inner box of every ancestor that clips
 * it.
 */
const held = (page, selector, nth) =>
  page
    .locator(selector)
    .nth(nth)
    .evaluate((el) => {
      const clips = [];
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const s = getComputedStyle(p);
        const [x, y] = [s.overflowX !== 'visible', s.overflowY !== 'visible'];
        if (!x && !y) continue;
        const b = p.getBoundingClientRect();
        const [left, top] = [b.left + p.clientLeft, b.top + p.clientTop];
        clips.push({
          what: p.dataset.measure ?? (p.className.split(' ')[0] || p.tagName),
          left: x ? left : -Infinity,
          right: x ? left + p.clientWidth : Infinity,
          top: y ? top : -Infinity,
          bottom: y ? top + p.clientHeight : Infinity,
        });
      }
      // The light: a stop of one of its radial layers (theme.css `--press-lit`) that is not clear.
      const layers = (image) => {
        const found = [];
        let [depth, from] = [0, 0];
        for (let i = 0; i < image.length; i++) {
          if (image[i] === '(') depth++;
          else if (image[i] === ')') depth--;
          else if (image[i] === ',' && depth === 0) [found[found.length], from] = [image.slice(from, i).trim(), i + 1];
        }
        return [...found, image.slice(from).trim()];
      };
      const lit = (style) =>
        layers(style.backgroundImage)
          .filter((layer) => layer.startsWith('radial-gradient'))
          .some((layer) =>
            [...layer.matchAll(/(rgba?|color)\(([^)]*)\)/gu)].some(([, kind, args]) => {
              const n = args.match(/-?[\d.]+(?:e-?\d+)?/giu)?.map(Number) ?? [];
              return (kind === 'rgb' ? 1 : (n[3] ?? 1)) > 0.05;
            }),
          );
      return {
        held: el.hasAttribute('data-held'),
        off: el.hasAttribute('data-held-off'),
        x: el.style.getPropertyValue('--press-x'),
        y: el.style.getPropertyValue('--press-y'),
        near: Number(el.style.getPropertyValue('--press-near') || 1),
        transform: el.style.transform,
        lit: lit(getComputedStyle(el)) || lit(getComputedStyle(el, '::before')),
        box: el.getBoundingClientRect().toJSON(),
        clips,
      };
    });

/**
 * The controls beside the `nth` element `selector` finds: on each side the nearest within 24 px, a
 * control being on a side where the two share more than a px across it; with the gap to it and its
 * name. Found over the whole page, not as lib/pressLight.ts looks for them.
 */
const beside = (page, selector, nth) =>
  page
    .locator(selector)
    .nth(nth)
    .evaluate((el) => {
      const controls =
        'button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], [role="menuitem"], [role="option"], [role="treeitem"], [role="row"], [data-press], .row-press, .glass-field, .glass-groove';
      const r = el.getBoundingClientRect();
      const sides = {};
      const keep = (side, gap, c) => {
        if (gap < 24 && !(sides[side]?.gap <= gap))
          sides[side] = { gap, what: c.getAttribute('aria-label') || c.textContent.trim().slice(0, 30) || c.tagName };
      };
      for (const c of document.querySelectorAll(controls)) {
        if (c === el || c.contains(el) || el.contains(c)) continue;
        const o = c.getBoundingClientRect();
        if (o.width === 0 && o.height === 0) continue;
        const down = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
        const along = Math.min(r.right, o.right) - Math.max(r.left, o.left);
        if (down > 1 && along <= 1) {
          if (o.left + o.right > r.left + r.right) keep('right', o.left - r.right, c);
          else keep('left', r.left - o.right, c);
        } else if (along > 1 && down <= 1) {
          if (o.top + o.bottom > r.top + r.bottom) keep('bottom', o.top - r.bottom, c);
          else keep('top', r.top - o.bottom, c);
        }
      }
      return sides;
    });

/**
 * Each control pressed and pulled: its flags, what it is (the `nth` of them, from the end when under
 * 0), and which ways it is pulled from its middle: `x` along its row and `y` across it, 30 px and more
 * past its edges. A tab pulled along its strip is dragged instead: `nudge` presses it 2 px in from
 * each end and pulls it 5 px out, short of a drag (TabStrip's 6 px). A tab, a button of a toolbar,
 * the strip's head, rows 2 px apart (the side bar) and flush (Agents).
 */
const PRESSES = {
  'side-row': ['open:done,tabs:git=atlas+chat', '[data-chat-row="sketch"]', 0, 'xy'],
  'agent-row': ['open:working,tabs:git=atlas+chat,panel:agents', '[data-agent-row]', 1, 'xy'],
  tab: [TABS, '[role="tab"]:not([data-on])', 1, 'y'],
  'tab-nudged': [TABS, '[role="tab"]:not([data-on])', 1, 'nudge'],
  'tab-last': [TABS, '[data-tab-docs] [role="tab"]', -1, 'y'],
  'tab-head': [TABS, '[data-tab-head]', 0, 'xy'],
  'git-tool': ['open:working,tabs:git=atlas,column:changes', '[data-git-tool]', 1, 'xy'],
  'panel-on': ['open:working,tabs:git=atlas+chat,panel:agents', '[data-panel-button][aria-pressed="true"]', 0, 'xy'],
};

/**
 * A press held and pulled toward each side within the cancel distance: lit, its light following the
 * pointer and thinning out off the plate, its plate never drawn further past an ancestor that clips
 * it than at rest, nor further than
 * halfway to a control beside it (none toward one it touches); past the cancel distance its light goes
 * out; let go, it rests again within a second. Each held one is captured pulled down
 * (`<scene>-<what>.png`) and along its row (`-side`).
 */
const press = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize, out }) => {
    await resize(1440, 900);
    const failed = [];
    const inside = (x, y) => [Math.min(1439, Math.max(1, x)), Math.min(899, Math.max(1, y))];
    for (const [what, [flags, selector, at, ways]] of Object.entries(PRESSES)) {
      await open(page, flags, light, GLOWS.orchid);
      const count = await page.locator(selector).count();
      const nth = at < 0 ? count + at : at;
      try {
        if (count === 0) throw new Error(`no ${selector}`);
        const rest = await held(page, selector, nth);
        const near = await beside(page, selector, nth);
        const b = await page.locator(selector).nth(nth).boundingBox();
        // Where it is pressed, px in from its left, and where it is pulled from there.
        const holds =
          ways === 'nudge'
            ? [
                [b.width - 2, [[5, 0]]],
                [2, [[-5, 0]]],
              ]
            : [
                [
                  b.width / 2,
                  [
                    ...(ways.includes('x')
                      ? [
                          [b.width / 2 + 36, 0],
                          [-b.width / 2 - 36, 0],
                        ]
                      : []),
                    [0, b.height / 2 + 30],
                    [0, -b.height / 2 - 30],
                  ],
                ],
              ];
        for (const [from, pulls] of holds) {
          const [cx, cy] = [b.x + from, b.y + b.height / 2];
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await pause(page, 300);
          const down = await held(page, selector, nth);
          if (!down.held) throw new Error('not held when pressed');
          if (!down.lit) throw new Error('not lit when pressed');
          for (const [dx, dy] of pulls) {
            const [x, y] = inside(cx + dx, cy + dy);
            await page.mouse.move(x, y, { steps: 4 });
            await pause(page, 260);
            const now = await held(page, selector, nth);
            const at = `pulled to ${Math.round(x - cx)},${Math.round(y - cy)}`;
            if (now.off) throw new Error(`let go ${at}, within the cancel distance`);
            // Off the plate its light thins out, but it is not gone before the cancel distance.
            if (!(now.near > 0)) throw new Error(`not lit ${at}`);
            if (now.near >= down.near) throw new Error(`its light does not thin out ${at}`);
            if (x !== cx && now.x === down.x) throw new Error(`the light stays where it was ${at}`);
            if (y !== cy && now.y === down.y) throw new Error(`the light stays where it was ${at}`);
            for (const clip of now.clips) {
              const past = (box) => ({
                left: clip.left - box.left,
                right: box.right - clip.right,
                top: clip.top - box.top,
                bottom: box.bottom - clip.bottom,
              });
              const [was, is] = [past(rest.box), past(now.box)];
              for (const side of ['left', 'right', 'top', 'bottom'])
                if (Number.isFinite(is[side]) && is[side] > Math.max(0, was[side]) + 0.5)
                  throw new Error(`cut by ${clip.what} at its ${side} (${is[side].toFixed(1)} px) ${at}`);
            }
            // How far each edge is drawn out from where it rests.
            const reach = {
              left: rest.box.left - now.box.left,
              right: now.box.right - rest.box.right,
              top: rest.box.top - now.box.top,
              bottom: now.box.bottom - rest.box.bottom,
            };
            for (const [side, { gap, what: other }] of Object.entries(near))
              if (reach[side] > Math.max(0, gap / 2) + 0.1)
                throw new Error(
                  `${reach[side] > gap ? 'covers' : 'past halfway to'} ${other} at its ${side} (${reach[side].toFixed(1)} px out, ${gap.toFixed(1)} px from it) ${at}`,
                );
            const shot = dy > 0 ? `${name}-${what}.png` : dx > 0 ? `${name}-${what}-side.png` : null;
            if (shot)
              await page.screenshot({
                path: out(shot),
                clip: {
                  x: Math.max(0, b.x - 48),
                  y: Math.max(0, b.y - 16),
                  width: b.width + 96,
                  height: b.height + 48,
                },
              });
          }
          // Past the cancel distance its light goes out; let go there, nothing is pressed.
          await page.mouse.move(...inside(cx, cy + b.height / 2 + 90), { steps: 4 });
          await pause(page, 120);
          const away = await held(page, selector, nth);
          if (!away.off || away.lit) throw new Error('still lit past the cancel distance');
          await page.mouse.up();
          await pause(page, 900);
          const after = await held(page, selector, nth);
          if (after.held || after.transform !== '') throw new Error('still held a moment after it was let go');
        }
      } catch (e) {
        failed.push(`${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      await page.mouse.up();
    }
    if (failed.length > 0) throw new Error(failed.join('\n'));
  });

/**
 * The page's clocks held: its frames (`requestAnimationFrame`, `performance.now`, which move
 * lib/pressLight.ts's springs and its bloom) and its CSS transitions (the light's coming and going,
 * what is chosen) move only by `window.__step(ms)`, in frames of 60 a second; `window.__at()` says
 * that what the next input starts starts now.
 */
const freeze = (page) =>
  page.evaluate(() => {
    let t = performance.now();
    let id = 0;
    const queue = new Map();
    const born = new WeakMap();
    let mark;
    window.requestAnimationFrame = (frame) => (queue.set(++id, frame), id);
    window.cancelAnimationFrame = (n) => queue.delete(n);
    performance.now = () => t;
    const hold = () => {
      getComputedStyle(document.documentElement).color;
      for (const a of document.getAnimations()) {
        if (!born.has(a)) born.set(a, mark ?? t);
        a.pause();
        a.currentTime = Math.max(0, t - born.get(a));
      }
      mark = undefined;
    };
    window.__at = () => {
      mark = t;
    };
    window.__step = (ms) => {
      hold();
      const end = t + ms;
      do {
        t = Math.min(end, t + 1000 / 60);
        const due = [...queue.values()];
        queue.clear();
        for (const frame of due) frame(t);
        hold();
      } while (t < end);
    };
    hold();
  });

/** Lays `shots` (PNG, base64, of one size) out under their names, `columns` to a row, `scale` device
 * px a CSS px. */
const strip = (page, shots, scale, columns = 5) =>
  page.evaluate(
    async ({ shots, scale, columns }) => {
      const images = await Promise.all(
        shots.map(async ([, data]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          return image;
        }),
      );
      const [gap, head] = [8 * scale, 18 * scale];
      const [w, h] = [images[0].width, images[0].height];
      const across = Math.min(columns, images.length);
      const down = Math.ceil(images.length / columns);
      const width = across * w + gap * (across - 1);
      const height = down * (head + h) + gap * (down - 1);
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#808080';
      context.fillRect(0, 0, width, height);
      context.font = `${11 * scale}px system-ui, sans-serif`;
      context.fillStyle = '#ffffff';
      images.forEach((image, i) => {
        const [x, y] = [(i % columns) * (w + gap), Math.floor(i / columns) * (head + h + gap)];
        context.fillText(shots[i][0], x + 2 * scale, y + 13 * scale);
        context.drawImage(image, x, y + head);
      });
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    },
    { shots, scale, columns },
  );

/**
 * What is pressed frame by frame: its flags, the control, what to do first (the Commit button wants a
 * message), and where the pointer presses it, is dragged and lets go, each a share of its width
 * (`x` past 1 is past its edge) and of its height.
 */
const FRAMES = {
  'side-row': ['open:done,tabs:git=atlas+chat', '[data-chat-row="sketch"]', null, [0.3, 0.5], [1.15, 0.9], [0.7, 0.5]],
  tab: [TABS, '[role="tab"]:not([data-on])', null, [0.4, 0.5], [0.4, 1.7], [0.4, 0.45]],
  'git-tool': [
    'open:working,tabs:git=atlas,column:changes',
    '[data-git-tool]',
    null,
    [0.4, 0.45],
    [1.3, 0.8],
    [0.6, 0.55],
  ],
  commit: [
    'open:working,tabs:git=atlas,column:changes',
    '[data-git-pane="tab"] [data-git-commit]',
    async (page) => {
      await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 10_000 });
      const box = page.locator('[data-git-pane="tab"] textarea[data-git-message]');
      await box.fill('Update the README');
      await box.blur();
      await pause(page, 300);
      // Its click commits nothing here: the mocks would commit at once, and the button would say so
      // instead of showing its press.
      await page
        .locator('[data-git-pane="tab"] [data-git-commit]')
        .evaluate((el) => el.addEventListener('click', (e) => e.stopImmediatePropagation(), { capture: true }));
    },
    [0.3, 0.5],
    [0.95, 1.5],
    [0.6, 0.5],
  ],
};

/** The frames of a press, each `[name, ms after the step before]`: under the pointer, pressed, held
 * and dragged, let go. */
const STEPS = {
  hover: 200,
  'down 0': 0,
  'down 60': 60,
  'down 120': 60,
  drag: 250,
  'up 0': 0,
  'up 60': 60,
  'up 120': 60,
  'up 250': 130,
  'up 400': 150,
};

/**
 * Each control pressed with the clocks held: under the pointer, pressed (0, 60 and 120 ms), dragged
 * past its edge, let go (0, 60, 120, 250, 400 ms), as one strip `<scene>-<what>.png` (run with
 * `--scale=2` for the look of the light). It gives within its own box when pressed, springs past its
 * size and its light blooms when let go, the bloom gone by 400 ms, and it rests after. The keys press the Git tool from its middle
 * (`<scene>-git-tool-keys.png`): Space held lights and gives it, let go it blooms. With less motion a
 * press lights it and nothing gives or blooms.
 */
const frames = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize, out }) => {
    await resize(1440, 900);
    const failed = [];
    const scale = await page.evaluate(() => window.devicePixelRatio);
    const state = (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => ({
          held: el.hasAttribute('data-held'),
          lit: el.hasAttribute('data-lit'),
          // Its light's layers are drawn (theme.css `--press-lit`, valid where it is).
          layers: [getComputedStyle(el), getComputedStyle(el, '::before')].some((s) =>
            s.backgroundImage.includes('radial-gradient'),
          ),
          bloom: Number(el.style.getPropertyValue('--press-bloom') || 0),
          x: Number.parseFloat(el.style.getPropertyValue('--press-x')),
          w: el.offsetWidth,
          transform: el.style.transform,
          box: el.getBoundingClientRect().toJSON(),
        }));
    // The control pressed, as it is found before the press: what is chosen by it is found otherwise.
    const selector = '[data-frames-here]';
    for (const [what, [flags, find, before, down, drag, up]] of Object.entries(FRAMES)) {
      try {
        await open(page, flags, light, GLOWS.orchid, true);
        if (before) await before(page);
        const control = page.locator(find).first();
        await control.waitFor({ timeout: 10_000 });
        await control.evaluate((el) => el.setAttribute('data-frames-here', ''));
        const b = await control.boundingBox();
        const pad = 16;
        const clip = { x: b.x - pad * 2, y: b.y - pad, width: b.width + pad * 4, height: b.height + pad * 2 };
        const at = ([sx, sy]) => [b.x + b.width * sx, b.y + b.height * sy];
        await page.mouse.move(b.x + b.width / 2, b.y - 60);
        await pause(page, 200);
        await freeze(page);
        const shots = [];
        const facts = {};
        for (const [step, ms] of Object.entries(STEPS)) {
          await page.evaluate(() => window.__at());
          if (step === 'hover') await page.mouse.move(...at(down), { steps: 3 });
          if (step === 'down 0') await page.mouse.down();
          if (step === 'drag') await page.mouse.move(...at(drag), { steps: 4 });
          if (step === 'up 0') {
            await page.mouse.move(...at(up), { steps: 3 });
            await page.evaluate(() => window.__step(120));
            await page.evaluate(() => window.__at());
            await page.mouse.up();
          }
          await page.evaluate((n) => window.__step(n), ms);
          facts[step] = await state(selector);
          shots.push([step, (await page.screenshot({ clip })).toString('base64')]);
        }
        await writeFile(out(`${name}-${what}.png`), Buffer.from(await strip(page, shots, scale), 'base64'));
        const rest = facts.hover;
        const inside = (f) =>
          f.box.left >= rest.box.left - 0.01 &&
          f.box.right <= rest.box.right + 0.01 &&
          f.box.top >= rest.box.top - 0.01 &&
          f.box.bottom <= rest.box.bottom + 0.01;
        if (!facts['down 120'].held) throw new Error('not held when pressed');
        if (!facts['down 120'].layers) throw new Error('its light is not drawn when pressed');
        if (!inside(facts['down 60']) || facts['down 60'].box.width >= rest.box.width - 0.5)
          throw new Error(`does not give within its box: ${JSON.stringify(facts['down 60'].box)}`);
        // Let go, it springs past its size by about a px an edge, where it has the room.
        const past = Math.max(
          ...['up 60', 'up 120'].flatMap((f) => [
            facts[f].box.width - rest.box.width,
            facts[f].box.height - rest.box.height,
          ]),
        );
        if (past < 1.5) throw new Error(`does not spring past its size when let go: ${past.toFixed(2)} px`);
        if (!(facts['up 60'].bloom > 0)) throw new Error('no bloom when let go');
        if (facts['up 400'].bloom !== 0) throw new Error('still blooming 400 ms after it was let go');
        await page.evaluate(() => window.__step(1000));
        const after = await state(selector);
        if (after.held || after.transform !== '') throw new Error('still held a second after it was let go');
      } catch (e) {
        failed.push(`${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      await page.mouse.up();
    }
    // The keys: Space on the Git tool, from its middle.
    try {
      const [flags, selector] = FRAMES['git-tool'];
      await open(page, flags, light, GLOWS.orchid, true);
      const control = page.locator(selector).first();
      const b = await control.boundingBox();
      const clip = { x: b.x - 32, y: b.y - 16, width: b.width + 64, height: b.height + 32 };
      await control.focus();
      await page.evaluate(() => document.documentElement.setAttribute('data-keys', ''));
      await page.mouse.move(b.x + b.width / 2, b.y - 120);
      await freeze(page);
      const shots = [];
      const facts = {};
      for (const [step, ms] of [
        ['Space 60', 60],
        ['Space 120', 60],
        ['up 0', 0],
        ['up 120', 120],
        ['up 250', 130],
      ]) {
        await page.evaluate(() => window.__at());
        if (step === 'Space 60') await page.keyboard.down('Space');
        if (step === 'up 0') await page.keyboard.up('Space');
        await page.evaluate((n) => window.__step(n), ms);
        facts[step] = await state(selector);
        shots.push([step, (await page.screenshot({ clip })).toString('base64')]);
      }
      await writeFile(out(`${name}-git-tool-keys.png`), Buffer.from(await strip(page, shots, scale), 'base64'));
      const held = facts['Space 120'];
      if (!held.held) throw new Error('Space does not hold it');
      if (Math.abs(held.x - b.width / 2) > 1) throw new Error(`the light is not in its middle: ${held.x}`);
      if (!(facts['up 120'].bloom > 0)) throw new Error('no bloom when Space is let go');
    } catch (e) {
      failed.push(`keys: ${String(e?.message ?? e).split('\n')[0]}`);
    }
    await page.keyboard.up('Space');
    // Less motion: lit, nothing gives or blooms.
    try {
      const [flags, selector] = FRAMES['side-row'];
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page, flags, light, GLOWS.orchid, true);
      const b = await page.locator(selector).first().boundingBox();
      await page.mouse.move(b.x + 40, b.y + b.height / 2);
      await page.mouse.down();
      await pause(page, 150);
      const held = await state(selector);
      await page.mouse.up();
      await pause(page, 60);
      const after = await state(selector);
      if (!held.held || held.transform !== '') throw new Error(`with less motion it gives: ${held.transform}`);
      if (after.bloom !== 0) throw new Error('with less motion it blooms');
    } catch (e) {
      failed.push(`less motion: ${String(e?.message ?? e).split('\n')[0]}`);
    }
    await page.emulateMedia({ reducedMotion: null });
    await page.mouse.up();
    if (failed.length > 0) throw new Error(failed.join('\n'));
  });

/**
 * What the pointer chooses, each with its flags, what is chosen in its list and how it says so: a
 * chat of the side bar and a tab.
 */
const PICKS = {
  'side-row': ['open:done,tabs:git=atlas+chat', '[data-side-pane] [data-chat-row]', 'aria-current'],
  tab: [TABS, '[role="tablist"] [role="tab"][data-tab-id]', 'aria-selected'],
};

/**
 * What a click chooses is chosen at once, as what the keys choose is, and what was chosen before goes
 * in the hover's time: the plate of the one clicked is whole from the frame it is chosen in, never
 * part of the way, and the one before is gone within about 100 ms, so the two never stand half
 * chosen together. Read from the page's frames, each tone's alpha, with the transitions running.
 */
const pick = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize }) => {
    await resize(1440, 900);
    const failed = [];
    for (const [what, [flags, selector, says]] of Object.entries(PICKS)) {
      try {
        await open(page, flags, light, GLOWS.orchid, true);
        const all = page.locator(selector);
        const chosen = `[${says}]:not([${says}="false"])`;
        const before = await page.locator(`${selector}${chosen}`).count();
        if (before !== 1) throw new Error(`${before} chosen before the click`);
        // The one to choose: the next after the one chosen.
        const n = await all.evaluateAll(
          (els, chosen) => (els.findIndex((el) => el.matches(chosen)) + 1) % els.length,
          chosen,
        );
        await all.nth(n).evaluate((el) => el.setAttribute('data-pick-new', ''));
        await page.locator(`${selector}${chosen}`).evaluate((el) => el.setAttribute('data-pick-old', ''));
        await page.evaluate((chosen) => {
          // The alpha of a computed colour: `rgba(r, g, b, a)`, `color(srgb r g b / a)`, opaque without.
          const alpha = (el) => {
            const c = getComputedStyle(el).backgroundColor;
            const slash = /\/\s*([\d.]+)(%?)\s*\)$/u.exec(c);
            if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1);
            const rgba = /^rgba\([^)]*,\s*([\d.]+)\)$/u.exec(c);
            return rgba ? Number(rgba[1]) : 1;
          };
          const [fresh, old] = ['[data-pick-new]', '[data-pick-old]'].map((s) => document.querySelector(s));
          window.__picks = [];
          const start = performance.now();
          const look = () => {
            window.__picks.push({
              t: performance.now() - start,
              chosen: fresh.matches(chosen),
              left: !old.matches(chosen),
              fresh: alpha(fresh),
              old: alpha(old),
            });
            if (performance.now() - start < 900) requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, chosen);
        const b = await all.nth(n).boundingBox();
        await page.mouse.move(b.x + Math.min(40, b.width / 3), b.y + b.height / 2, { steps: 2 });
        await pause(page, 150);
        await page.mouse.down();
        await pause(page, 90);
        await page.mouse.up();
        await pause(page, 750);
        const frames = await page.evaluate(() => window.__picks);
        const at = frames.findIndex((f) => f.chosen);
        if (at < 0) throw new Error('the click chose nothing');
        const whole = frames.at(-1).fresh;
        const ramp = frames.slice(at).filter((f) => Math.abs(f.fresh - whole) > 0.004);
        if (ramp.length > 0)
          throw new Error(
            `chosen part of the way: ${ramp
              .slice(0, 4)
              .map((f) => `${f.fresh.toFixed(3)} at ${Math.round(f.t - frames[at].t)} ms`)
              .join(', ')} of ${whole.toFixed(3)}`,
          );
        const gone = frames.find((f) => f.t - frames[at].t > 150);
        const rest = frames.at(-1).old;
        if (gone && Math.abs(gone.old - rest) > 0.004)
          throw new Error(`the one chosen before is still there 150 ms on: ${gone.old.toFixed(3)}`);
        const dips = frames.slice(at).filter((f) => f.fresh + f.old < whole - 0.004);
        if (dips.length > 0) throw new Error(`the two dip together to ${dips[0].fresh + dips[0].old}`);
      } catch (e) {
        failed.push(`${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      await page.mouse.up();
    }
    if (failed.length > 0) throw new Error(failed.join('\n'));
  });

const walk = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize, out }) => {
    await resize(1440, 900);
    const failed = [];
    for (const [glow, tones] of Object.entries(GLOWS))
      for (const [place, [flags, run]] of Object.entries(PLACES)) {
        await open(page, flags, light, tones);
        try {
          const clip = await run(page, light);
          await pause(page, 200);
          await page.screenshot({ path: out(`${name}-${glow}-${place}.png`), clip });
        } catch (e) {
          failed.push(`${glow} ${place}: ${String(e?.message ?? e).split('\n')[0]}`);
        }
        await page.mouse.up();
      }
    if (failed.length > 0) throw new Error(failed.join('\n'));
  });

export const scenes = {
  'rows-states': walk('rows-states', false),
  'rows-states-light': walk('rows-states-light', true),
  'rows-press': press('rows-press', false),
  'rows-press-light': press('rows-press-light', true),
  'rows-press-frames': frames('rows-press-frames', false),
  'rows-press-frames-light': frames('rows-press-frames-light', true),
  'rows-pick': pick('rows-pick', false),
  'rows-pick-light': pick('rows-pick-light', true),
};
