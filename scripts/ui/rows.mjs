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

import { checked, pause } from './lib.mjs';

/** A project's glow, in Dusk and in Fog. */
const GLOWS = { orchid: ['#913991', '#ffe2ed'], stone: ['#6c6156', '#edebe6'] };
const TABS =
  'open:working,tabs:git=atlas+file=atlas/crates/runtime/src/session.rs+file=atlas/README.md+browser=localhost:5173+git=atlas';

/** The page anew over the mocks' world with `flags`, in its theme, glowing with `glow`. */
async function open(page, flags, light, glow) {
  const url = new URL(page.url());
  url.searchParams.set('devMocks', ['ref', flags, light && 'theme:light'].filter(Boolean).join(','));
  await page.goto(url.href, { waitUntil: 'load' });
  await page.locator('[data-side-bar]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.addStyleTag({
    content: `:root{--project-dark:${glow[0]}!important;--project-light:${glow[1]}!important}
      *,*::before,*::after{transition:none!important;animation-duration:0s!important;caret-color:transparent!important}`,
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
 * `data-held-off`, the light's place and whether it is lit, the plate's box as drawn, and the inner
 * box of every ancestor that clips it.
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
      // The light: the first stop of the radial layer, not clear.
      const lit = (style) => {
        const stop = /radial-gradient\([^,]*,\s*((?:rgba?|color)\([^)]*\))/u.exec(style.backgroundImage)?.[1] ?? '';
        const n = stop.match(/[\d.]+/g)?.map(Number) ?? [];
        const alpha = stop.startsWith('rgba') ? n[3] : stop.startsWith('color') ? (n[3] ?? 1) : stop ? 1 : 0;
        return alpha > 0.05;
      };
      return {
        held: el.hasAttribute('data-held'),
        off: el.hasAttribute('data-held-off'),
        x: el.style.getPropertyValue('--press-x'),
        y: el.style.getPropertyValue('--press-y'),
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
 * pointer, its plate never drawn further past an ancestor that clips it than at rest, nor further than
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
            if (!now.lit) throw new Error(`not lit ${at}`);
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
};
