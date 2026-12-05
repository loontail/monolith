// Scenes of the rows' states on glass: where a row says what one is on (the side bar, the tabs,
// Git's branches and graph, the Files tree, Changes, Agents, Settings' pages), at rest, under the
// pointer, pressed, chosen, with the keys' ring, the project switcher open, a tab dragged; over a
// saturated project's glow (orchid) and a pale one (stone), in Dusk (`rows-states`) and Fog
// (`rows-states-light`). Each picture is a crop at the scale of the run (`--scale=2` for the look of a
// row's edge), named `<scene>-<glow>-<place>.png`. On the side bar the tones of a row's padding are
// read back from the screen: under the pointer a step from rest, chosen a step more, pressed a well,
// the words 4.5:1 on each.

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
      if (!darker('pressed', 'rest')) problems.push('a row pressed is not sunk under one at rest');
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
};
