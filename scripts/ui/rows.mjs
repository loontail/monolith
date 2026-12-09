// Scenes of the rows' states on glass: where a row says what one is on (the side bar, the tabs,
// Git's branches and graph, the Files tree, Changes, Agents, Settings' pages), at rest, under the
// pointer, pressed, chosen, with the keys' ring, the project switcher open, a tab dragged; over a
// saturated project's glow (orchid) and a pale one (stone), in Dusk (`rows-states`) and Fog
// (`rows-states-light`). Each picture is a crop at the scale of the run (`--scale=2` for the look of a
// row's edge), named `<scene>-<glow>-<place>.png`. On the side bar the tones of a row's padding are
// read back from the screen: under the pointer one even step from rest (1.12:1 and more), chosen a
// step more, pressed (a faint veil under the press's shade) a step down from under the pointer, the
// words 4.5:1 on each.
// `rows-press` (`-light` in Fog) presses rows, tabs and glass buttons with the mouse and pulls each
// toward its sides: held, its press under way and never a layer of its own, gone into itself by the
// scale its size asks for within its own box, the same however it is pulled, no light on it, back past
// the cancel distance, and nothing written on its transform (lib/pressLight.ts); on Windows turned by
// a hair at rest and pressed alike (theme.css). `rows-press-frames` (`-light` in Fog) holds the
// page's clocks and draws a press frame by frame (a side bar row, a tab, a Git tool, the Commit button;
// the keys on the Git tool and a tab): its colours in the frame it is pressed in, in by its scale in
// 70 ms, back in 180 ms and never past its size, its press under way till then and never a layer of
// its own; with less motion its colours alone. `rows-pick` (`-light` in Fog) clicks a chat of the
// side bar and a tab and reads the page's frames: what the click chose is chosen whole at once, what
// was chosen before goes within about 100 ms, and the two never dip together.

import { writeFile } from 'node:fs/promises';
import { checked, openRefs, pause } from './lib.mjs';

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
      if (step('hover', 'rest') < 1.12) problems.push(`hover/rest ${step('hover', 'rest').toFixed(3)}`);
      if (step('chosen', 'hover') < (light ? 1.25 : 1.15))
        problems.push(`chosen/hover ${step('chosen', 'hover').toFixed(3)}`);
      if (!darker('pressed', 'hover')) problems.push('a row pressed is no step down from one under the pointer');
      if (!darker('pressed', 'chosen')) problems.push('a row pressed is as light as the chosen one');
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
      // The branches are listed in Filters' popover.
      const refs = await openRefs(page);
      const row = '[data-git-refs-side] [data-ref-row]:not([data-ref-current])';
      await hover(page, row, 1);
      await force(page, row, ['hover', 'active'], 3);
      const b = await refs.boundingBox();
      return { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: Math.min(b.height + 16, 520) };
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
 * What a press holds and how it is drawn (lib/pressLight.ts), read in the page: `data-held`,
 * `data-held-off` and `data-press-in`, the scale it is drawn at and the one the press asked for
 * (`--press-depth`), its turn, whether it is a layer of its own, whether a light is on it, its box as
 * drawn and as laid out, its colours (its own and its `::before`'s), and what was written on its
 * transform.
 */
const held = (page, selector, nth) =>
  page
    .locator(selector)
    .nth(nth)
    .evaluate((el) => {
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
      const [own, before] = [getComputedStyle(el), getComputedStyle(el, '::before')];
      const paint = (s) => `${s.backgroundColor} ${s.backgroundImage} ${s.boxShadow}`;
      // How strong the light under the pointer is on it (`--press-glow`, a tab's on its `::before`):
      // the alpha of `rgba(r, g, b, a)`, `color(srgb r g b / a)`, none when clear.
      const alpha = (c) => {
        const slash = /\/\s*([\d.]+)(%?)\s*\)$/u.exec(c);
        if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1);
        const rgba = /^rgba\([^)]*,\s*([\d.]+)\)$/u.exec(c);
        return rgba ? Number(rgba[1]) : c === '' || c === 'transparent' ? 0 : 1;
      };
      return {
        held: el.hasAttribute('data-held'),
        off: el.hasAttribute('data-held-off'),
        pressIn: el.hasAttribute('data-press-in'),
        asked: Number(el.style.getPropertyValue('--press-depth') || 1),
        scale: own.scale === 'none' ? 1 : Number(own.scale.split(' ')[0]),
        turn: own.rotate,
        willChange: own.willChange,
        written: ['transform', 'scale', 'translate', 'rotate'].map((p) => el.style.getPropertyValue(p)).join(''),
        lit: lit(own) || lit(before),
        glow: Math.max(
          ...[own, before].map((s) => alpha(s.getPropertyValue('--press-glow').trim())),
        ),
        paint: `${paint(own)} | ${paint(before)}`,
        box: el.getBoundingClientRect().toJSON(),
        size: [el.offsetWidth, el.offsetHeight],
      };
    });

/** How far a plate is turned on Windows, where it always is (theme.css). */
const TURN = '0.0001deg';

/** The scale a press asks for on a plate laid out `size` large: its long side 1.5 px in at each end,
 * never more than four hundredths of it (lib/pressLight.ts `scaleOf`). */
const scaleFor = ([width, height]) => 1 - Math.min(0.04, 3 / Math.max(1, width, height));

/** Whether `box` stands within `rest`, a hundredth of a px either way. */
const within = (box, rest) =>
  box.left >= rest.left - 0.01 &&
  box.right <= rest.right + 0.01 &&
  box.top >= rest.top - 0.01 &&
  box.bottom <= rest.bottom + 0.01;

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
 * A press held and pulled toward each side within the cancel distance: held, its press under way and
 * never a layer of its own, drawn into itself by the scale its size asks for, within its own box, the
 * same however it is pulled (nothing reaches toward the pointer), no light on it; past the cancel
 * distance it goes back to its size; let go, a moment later it is held no more, at its size; on
 * Windows turned by a hair (`TURN`) at rest and pressed alike; nothing is ever written on its
 * transform. Each held one is captured pulled down
 * (`<scene>-<what>.png`) and along its row (`-side`).
 */
const press = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize, out }) => {
    await resize(1440, 900);
    const failed = [];
    const inside = (x, y) => [Math.min(1439, Math.max(1, x)), Math.min(899, Math.max(1, y))];
    const turn = (await page.evaluate(() => document.documentElement.dataset.os)) === 'windows' ? TURN : 'none';
    for (const [what, [flags, among, at, ways]] of Object.entries(PRESSES)) {
      await open(page, flags, light, GLOWS.orchid);
      const count = await page.locator(among).count();
      // The one pressed, by itself: a press chooses a tab or a row as it goes down (press-pick.ts),
      // and what `among` finds changes then.
      if (count > 0)
        await page
          .locator(among)
          .nth(at < 0 ? count + at : at)
          .evaluate((el) => el.setAttribute('data-press-target', ''));
      const [selector, nth] = ['[data-press-target]', 0];
      try {
        if (count === 0) throw new Error(`no ${among}`);
        const rest = await held(page, selector, nth);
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
        const scale = scaleFor(rest.size);
        for (const [from, pulls] of holds) {
          const [cx, cy] = [b.x + from, b.y + b.height / 2];
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await pause(page, 300);
          const down = await held(page, selector, nth);
          if (!down.held) throw new Error('not held when pressed');
          if (!down.pressIn) throw new Error('its press not under way when pressed');
          if (down.lit || down.glow > 0) throw new Error('lit when pressed');
          if (Math.abs(down.asked - scale) > 0.0002 || Math.abs(down.scale - scale) > 0.0002)
            throw new Error(`drawn at ${down.scale} (asked ${down.asked}), not ${scale.toFixed(4)} for its size`);
          if (!within(down.box, rest.box)) throw new Error(`past its own box: ${JSON.stringify(down.box)}`);
          for (const [dx, dy] of pulls) {
            const [x, y] = inside(cx + dx, cy + dy);
            await page.mouse.move(x, y, { steps: 4 });
            await pause(page, 260);
            const now = await held(page, selector, nth);
            const at = `pulled to ${Math.round(x - cx)},${Math.round(y - cy)}`;
            if (now.off || !now.held) throw new Error(`let go ${at}, within the cancel distance`);
            if (now.lit) throw new Error(`lit ${at}`);
            const moved = ['left', 'top', 'right', 'bottom'].filter((side) => Math.abs(now.box[side] - down.box[side]) > 0.05);
            if (moved.length > 0) throw new Error(`its ${moved.join(', ')} moved ${at}`);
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
          // Past the cancel distance it goes back; let go there, nothing is pressed.
          await page.mouse.move(...inside(cx, cy + b.height / 2 + 90), { steps: 4 });
          await pause(page, 300);
          const away = await held(page, selector, nth);
          if (!away.off) throw new Error('not let go past the cancel distance');
          if (away.scale !== 1) throw new Error(`still drawn at ${away.scale} past the cancel distance`);
          await page.mouse.up();
          await pause(page, 500);
          const after = await held(page, selector, nth);
          if (after.held || after.pressIn || after.scale !== 1)
            throw new Error(`still pressed a moment after it was let go: ${JSON.stringify(after)}`);
          if ([rest, down, away, after].some((f) => f.written !== ''))
            throw new Error('a transform was written on it');
          if ([rest, down, away, after].some((f) => f.willChange !== 'auto')) throw new Error('a layer of its own');
          if ([rest, down, away, after].some((f) => f.turn !== turn))
            throw new Error(`turned ${[rest, down, away, after].map((f) => f.turn).join(', ')}, not ${turn}`);
        }
      } catch (e) {
        failed.push(`${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      await page.mouse.up();
    }
    if (failed.length > 0) throw new Error(failed.join('\n'));
  });

/**
 * The page's clocks held: its frames (`requestAnimationFrame`, `performance.now`), its timers
 * (`setTimeout`, which hold a quick press its least time and keep a plate let go pressed till it is
 * back) and its CSS transitions (a press going in and back, its colours, what is chosen)
 * move only by `window.__step(ms)`, in frames of 60 a second; `window.__at()` says that what the next
 * input starts starts now.
 */
const freeze = (page) =>
  page.evaluate(() => {
    let t = performance.now();
    let id = 0;
    const queue = new Map();
    const timers = new Map();
    const born = new WeakMap();
    let mark;
    window.requestAnimationFrame = (frame) => (queue.set(++id, frame), id);
    window.cancelAnimationFrame = (n) => queue.delete(n);
    window.setTimeout = (run, ms = 0, ...args) => (timers.set(++id, { at: t + ms, run: () => run(...args) }), id);
    window.clearTimeout = (n) => timers.delete(n);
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
        for (const [n, timer] of [...timers].sort((a, b) => a[1].at - b[1].at))
          if (timer.at <= t && timers.delete(n)) timer.run();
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
 * and dragged past its edge, let go. */
const STEPS = {
  hover: 200,
  'down 0': 0,
  'down 35': 35,
  'down 70': 35,
  'down 120': 50,
  drag: 250,
  'up 0': 0,
  'up 60': 60,
  'up 120': 60,
  'up 180': 60,
  'up 400': 220,
};

/**
 * Each control pressed with the clocks held: under the pointer, pressed (0, 35, 70 and 120 ms),
 * dragged past its edge, let go (0, 60, 120, 180, 400 ms), as one strip `<scene>-<what>.png` (run
 * with `--scale=2` for the look of its words). Its press's colours come in the frame it is pressed in,
 * and the light under the pointer goes out then, to come back as it is let go; it goes into itself in
 * 70 ms, by the scale its size asks for, never past it, within its own box, the same dragged; let go
 * it is back in 180 ms without going past its size, its press under way till then and never a layer
 * of its own. The keys: Space held on the Git tool goes in and comes back as it is
 * let go, Enter on a tab goes in for the least time (`<scene>-<what>-keys.png`). With less motion the
 * colours alone answer.
 */
const frames = (name, light) =>
  checked(name, light ? 'ref,theme:light' : 'ref', async (page, { resize, out }) => {
    await resize(1440, 900);
    const failed = [];
    const ratio = await page.evaluate(() => window.devicePixelRatio);
    // The control pressed, as it is found before the press: what is chosen by it is found otherwise.
    const selector = '[data-frames-here]';
    const state = () => held(page, selector, 0);
    /** What should hold of each step of `facts` (`[name, what is wrong or null]`). */
    const check = (facts, rules) => {
      for (const [step, rule] of rules) {
        const wrong = rule(facts[step], facts);
        if (wrong) throw new Error(`${step}: ${wrong}`);
      }
    };
    const near = (a, b) => Math.abs(a - b) < 0.0015;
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
          facts[step] = await state();
          shots.push([step, (await page.screenshot({ clip })).toString('base64')]);
        }
        await writeFile(out(`${name}-${what}.png`), Buffer.from(await strip(page, shots, ratio), 'base64'));
        const rest = facts.hover;
        const s = scaleFor(rest.size);
        check(facts, [
          ['hover', (f) => (f.held || f.pressIn ? 'pressed before it is' : null)],
          // The light under the pointer: there before the press, out the frame it is pressed in, back as it is let go.
          ['hover', (f) => (!(f.glow > 0) ? 'no light under the pointer' : null)],
          ['down 0', (f) => (f.glow > 0 ? 'its light stays as it is pressed' : null)],
          ['down 0', (f) => (!f.held || !f.pressIn ? 'not held, or its press not under way' : null)],
          // Its colours in the frame it is pressed in: as they stand once it is held.
          ['down 0', (f, all) => (f.paint !== all['down 120'].paint ? 'its colours come over time' : null)],
          ['down 0', (f) => (f.paint === rest.paint ? 'its colours do not change pressed' : null)],
          ['down 35', (f) => (!(f.scale < 1 && f.scale > s) ? `not on its way in: ${f.scale}` : null)],
          ['down 70', (f) => (!near(f.scale, s) ? `not in by 70 ms: ${f.scale} of ${s.toFixed(4)}` : null)],
          ['down 120', (f) => (!near(f.scale, s) ? `past its scale: ${f.scale}` : null)],
          ['drag', (f, all) => (f.held && !f.off && near(f.scale, s) && JSON.stringify(f.box) === JSON.stringify(all['down 120'].box) ? null : 'dragged within the cancel distance, it changes')],
          ['up 0', (f) => (f.held ? 'held as it is let go' : null)],
          ['up 60', (f) => (!(f.scale > s && f.scale < 1) ? `not on its way back: ${f.scale}` : null)],
          ['up 180', (f) => (!near(f.scale, 1) ? `not back in 180 ms: ${f.scale}` : null)],
          ['up 180', (f) => (!f.pressIn ? 'its press over before it is back' : null)],
          ['up 400', (f) => (f.pressIn ? 'its press still under way' : null)],
          ['up 400', (f) => (!(f.glow > 0) ? 'its light under the pointer does not come back' : null)],
        ]);
        for (const [step, f] of Object.entries(facts)) {
          if (!within(f.box, rest.box)) throw new Error(`${step}: past its own box`);
          if (f.scale < s - 0.0005 || f.scale > 1) throw new Error(`${step}: drawn at ${f.scale}, past ${s.toFixed(4)} or 1`);
          if (f.held && f.lit) throw new Error(`${step}: lit while it is held`);
          if (f.written !== '') throw new Error(`${step}: a transform was written on it`);
          if (f.willChange !== 'auto') throw new Error(`${step}: a layer of its own`);
        }
      } catch (e) {
        failed.push(`${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
      await page.mouse.up();
    }
    // The keys: Space held on the Git tool; Enter on a tab behind, which it puts on screen.
    for (const [what, flags, find, key, steps] of [
      [
        'git-tool',
        FRAMES['git-tool'][0],
        FRAMES['git-tool'][1],
        'Space',
        [
          ['down 0', 0],
          ['down 70', 70],
          ['down 300', 230],
          ['up 0', 0],
          ['up 180', 180],
          ['up 400', 220],
        ],
      ],
      [
        'tab',
        TABS,
        '[role="tab"]:not([data-on])',
        'Enter',
        [
          ['down 0', 0],
          ['down 70', 70],
          ['up 180', 180],
          ['up 400', 220],
        ],
      ],
    ])
      try {
        await open(page, flags, light, GLOWS.orchid, true);
        const control = page.locator(find).first();
        await control.evaluate((el) => el.setAttribute('data-frames-here', ''));
        const b = await control.boundingBox();
        const clip = { x: b.x - 32, y: b.y - 16, width: b.width + 64, height: b.height + 32 };
        await control.focus();
        await page.evaluate(() => document.documentElement.setAttribute('data-keys', ''));
        await page.mouse.move(b.x + b.width / 2, b.y + 220);
        await freeze(page);
        const shots = [];
        const facts = {};
        for (const [step, ms] of steps) {
          await page.evaluate(() => window.__at());
          if (step === 'down 0') await (key === 'Space' ? page.keyboard.down(key) : page.keyboard.press(key));
          if (step === 'up 0') await page.keyboard.up(key);
          await page.evaluate((n) => window.__step(n), ms);
          facts[step] = await state();
          shots.push([step, (await page.screenshot({ clip })).toString('base64')]);
        }
        await writeFile(out(`${name}-${what}-keys.png`), Buffer.from(await strip(page, shots, ratio), 'base64'));
        const s = scaleFor(facts['down 0'].size);
        check(facts, [
          ['down 0', (f) => (!f.held || !f.pressIn ? `${key} does not press it` : null)],
          ['down 70', (f) => (!near(f.scale, s) ? `not in by 70 ms: ${f.scale}` : null)],
          ...(key === 'Space'
            ? [
                ['down 300', (f) => (!f.held || !near(f.scale, s) ? 'not held while Space is' : null)],
                ['up 0', (f) => (f.held ? 'held as Space is let go' : null)],
              ]
            : []),
          ['up 180', (f) => (f.held || !near(f.scale, 1) ? `not back: ${f.scale}` : null)],
          ['up 400', (f) => (f.pressIn ? 'its press still under way' : null)],
        ]);
      } catch (e) {
        failed.push(`keys, ${what}: ${String(e?.message ?? e).split('\n')[0]}`);
      } finally {
        await page.keyboard.up('Space');
      }
    // Less motion: its colours, nothing goes in.
    try {
      const [flags, find] = FRAMES['side-row'];
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page, flags, light, GLOWS.orchid, true);
      await page.locator(find).first().evaluate((el) => el.setAttribute('data-frames-here', ''));
      const b = await page.locator(find).first().boundingBox();
      await page.mouse.move(b.x + 40, b.y + b.height / 2);
      await pause(page, 150);
      const rest = await state();
      await page.mouse.down();
      await pause(page, 150);
      const down = await state();
      await page.mouse.up();
      await pause(page, 60);
      if (!down.held || down.pressIn || down.scale !== 1 || down.asked !== 1)
        throw new Error(`with less motion it goes in: ${JSON.stringify(down)}`);
      if (down.paint === rest.paint) throw new Error('with less motion its colours do not answer');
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
