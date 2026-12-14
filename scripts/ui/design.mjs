// Scenes of the design system: the gallery of
// primitives (`?gallery`, apps/desktop/src/lib/dev/gallery) as it stands, in other text sizes, on
// scaled displays, with reduced motion, forced colours and more contrast; what opens over the page
// (./layers.mjs); a walk with the keyboard through every control; whether its focus is seen; the
// names in the accessibility tree; how large what is pressed is.
//
//   node scripts/ui-snapshot.mjs --launch=http://127.0.0.1:<vite>/ --scenario=design:* --out=<folder>
//
// Each scene is `run(page, { resize })`. It says FAIL and sets the exit code when the page is not
// what it must be; the runner captures what is on screen then.

import { hiddenFocus, lowContrast, moving } from '../lib/ui-checks.mjs';
import layerScenes from './layers.mjs';
import { readNames } from './names.mjs';
import { checkFit, checkSizes, GALLERY_SIZES, MENU_SIZES } from './sizes.mjs';

const WIDTH = 1440;

/** A scene whose error is a failure of the page, not a reason to leave it out. */
const scene = (name, run) => async (page, tools) => {
  try {
    await run(page, tools);
  } catch (e) {
    fail(name, String(e?.stack ?? e).split('\n').slice(0, 6));
  }
};

/** The half of the gallery in a theme. */
const half = (page, theme = 'dark') => page.locator(`[data-gallery] > [data-theme="${theme}"]`);
const pause = (page, ms = 250) => page.waitForTimeout(ms);

function fail(scene, problems) {
  if (problems.length === 0) return;
  process.exitCode = 1;
  console.log(`ui-snapshot: FAIL ${scene}`);
  for (const problem of problems) console.log(`    ${problem}`);
}

/** The gallery with a look (`theme:light`, `text:small`) and media features, at its full height. */
async function openGallery(page, { resize }, flags = '', media = {}) {
  await page.emulateMedia({ reducedMotion: null, forcedColors: null, contrast: null, colorScheme: null, ...media });
  const url = new URL(page.url());
  url.hash = '';
  url.search = flags ? `?gallery=${flags}` : '?gallery';
  await page.goto(url.href, { waitUntil: 'load' });
  await page.locator('[data-gallery]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await resize(WIDTH, 900);
  const height = await page.evaluate(() => document.querySelector('[data-gallery]').scrollHeight);
  await resize(WIDTH, height);
  await pause(page, 400);
}

/**
 * Puts every `[data-force]` element into the states it names (hover, active, focus-visible), or what
 * its `data-force-on` finds in it.
 */
async function forceStates(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-force]' });
  for (const nodeId of nodeIds) {
    const { attributes } = await cdp.send('DOM.getAttributes', { nodeId });
    const attribute = (name) => attributes[attributes.lastIndexOf(name) + 1];
    const states = attribute('data-force').split(' ');
    const forcedPseudoClasses = states.flatMap((s) => (s === 'focus-visible' ? ['focus', 'focus-visible'] : [s]));
    const selector = attributes.includes('data-force-on') ? attribute('data-force-on') : null;
    const target = selector ? (await cdp.send('DOM.querySelector', { nodeId, selector })).nodeId : nodeId;
    if (!target) throw new Error(`nothing matches ${selector}`);
    await cdp.send('CSS.forcePseudoState', { nodeId: target, forcedPseudoClasses });
  }
  await pause(page);
}

/**
 * Where a control at rest does not draw its edge in `--edge` (calm, about 1.8:1): the frame
 * of a field, a text area or the card that is one, a select's button, a box, a ring, a switch that
 * is off. In both halves; before any state is forced.
 */
const edgeProblems = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const half of document.querySelectorAll('[data-gallery] > [data-theme]')) {
      const probe = half.appendChild(document.createElement('span'));
      probe.style.color = 'var(--edge)';
      const edge = getComputedStyle(probe).color;
      probe.remove();
      const where = (el) => {
        const row = el.closest('[class*="grid-cols-[104px"]')?.firstElementChild?.textContent;
        const name = el.getAttribute('aria-label') ?? el.querySelector('[aria-label]')?.getAttribute('aria-label');
        return `${half.dataset.theme}, ${row ?? '?'}: ${(name ?? el.textContent).trim().slice(0, 30)}`;
      };
      const check = (el, color, what) => {
        if (color !== edge) found.push(`${where(el)}: ${what} ${color}, not the edge ${edge}`);
      };
      // Under glass a control's edge is the ring inside its box (an inset shadow of 1 px), not its
      // border, which it has no more.
      const glass = document.documentElement.hasAttribute('data-glass');
      const ring = (style) => {
        for (const s of style.boxShadow.split(/,(?![^(]*\))/)) {
          const colour = s.match(/(?:rgba?)\([^)]*\)/)?.[0];
          const numbers = (s.replace(/(?:rgba?)\([^)]*\)/g, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat);
          if (/inset/.test(s) && numbers.join(' ') === '0 0 0 1' && colour) return colour;
        }
        return null;
      };
      const edgeOf = (style) => (glass ? (ring(style) ?? style.borderTopColor) : style.borderTopColor);
      // A field that is off draws the strong line instead (Input.svelte): it is not at rest.
      const resting = (el) =>
        el.getClientRects().length > 0 &&
        !el.matches(':focus-within, :hover, [aria-invalid="true"], :disabled, :has(:disabled)') &&
        !el.querySelector('[aria-invalid="true"]');
      const frames = new Set();
      for (const input of half.querySelectorAll('input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="hidden"])'))
        frames.add(input.parentElement);
      for (const area of half.querySelectorAll('textarea'))
        frames.add(area.matches('[data-bare]') ? (area.closest('[data-card]') ?? area.parentElement) : area);
      for (const frame of frames) {
        const style = getComputedStyle(frame);
        // A bare field has no box: its strip is the field.
        if (!resting(frame)) continue;
        if (glass ? ring(style) === null : parseFloat(style.borderTopWidth) === 0 || style.borderTopColor === 'rgba(0, 0, 0, 0)')
          continue;
        check(frame, edgeOf(style), 'its edge is');
      }
      for (const button of half.querySelectorAll('[data-select]'))
        if (resting(button)) check(button, edgeOf(getComputedStyle(button)), 'its edge is');
      for (const box of half.querySelectorAll('[data-box]')) {
        const style = getComputedStyle(box);
        // Marked, it is filled (under glass a bead, no ring of the edge).
        const off = glass ? !box.matches('.glass-bead') : style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) < 5;
        if (off && !box.closest(':disabled, [data-why]')) check(box, edgeOf(style), 'its edge is');
      }
      for (const track of half.querySelectorAll('[role="switch"][aria-checked="false"]:not(:disabled, [data-why])'))
        check(track, edgeOf(getComputedStyle(track)), "its track's edge is");
    }
    return found;
  });

/**
 * The glass as the gallery draws it (the design system's theme.css): no glass element has a border or an outer
 * ring (a spread shadow outside its box), so its one ring is inside it; what stands inset in a
 * rounded box takes its radius less the inset (a menu's row, a segment, the command bar's row); a
 * switch that is off shows its knob, 3:1 on its well. Before any state is forced.
 */
const glassProblems = (page) =>
  page.evaluate(() => {
    const found = [];
    if (!document.documentElement.hasAttribute('data-glass')) return ['the gallery draws no glass'];
    /** The shadows of a computed box-shadow, each as `{ inset, numbers }`. */
    const shadows = (value) =>
      value === 'none'
        ? []
        : value
            .split(/,(?![^(]*\))/)
            .map((s) => ({
              inset: /\binset\b/.test(s),
              numbers: (s.replace(/(?:rgba?|color|oklch|lab)\([^)]*\)/g, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat),
            }));
    const name = (el) =>
      `${el.closest('[data-gallery] > [data-theme]')?.getAttribute('data-theme')}, ${el.closest('[aria-label]')?.getAttribute('aria-label') ?? ''}: ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}`;
    const MATERIALS =
      '.glass-plate, .glass-ghost, .glass-ink, .glass-danger, .glass-ghost-danger, .glass-soft-danger, .glass-ok, .glass-field, .glass-select, .glass-well, .glass-ink-well, .glass-bead, .glass-chip, .glass-tile, .glass-card, .glass-latched, .glass-composer, .frost, .frost-plate, [data-card]';
    for (const el of document.querySelectorAll(`[data-gallery] :is(${MATERIALS})`)) {
      if (el.getClientRects().length === 0) continue;
      const style = getComputedStyle(el);
      const widths = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
      if (widths.some((w) => parseFloat(w) > 0)) found.push(`${name(el)}: a border of ${widths.join(' ')} under glass`);
      for (const s of shadows(style.boxShadow)) {
        const [x = 0, y = 0, blur = 0, spread = 0] = s.numbers;
        if (!s.inset && x === 0 && y === 0 && blur === 0 && spread > 0) found.push(`${name(el)}: an outer ring`);
      }
    }
    /** `inner` stands `inset` px into `outer`: its radius must be the outer's less that. */
    const nested = (what, outer, inner) => {
      const [o, i] = [outer.getBoundingClientRect(), inner.getBoundingClientRect()];
      const inset = Math.round(Math.min(i.left - o.left, i.top - o.top));
      const [ro, ri] = [outer, inner].map((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
      // A pill in a pill: each round to its full height.
      const pill = (el, r) => r >= el.getBoundingClientRect().height / 2;
      if (pill(outer, ro) && pill(inner, ri)) return;
      if (inset < ro && Math.abs(ri - (ro - inset)) > 0.5)
        found.push(`${name(inner)}: ${what} ${ri} round ${inset} px into ${ro}, not ${ro - inset}`);
    };
    for (const menu of document.querySelectorAll('[data-glass-part="menu"], [data-glass-part="popover"]')) {
      const row = menu.querySelector('[data-glass-row]');
      if (row) nested('a row', menu, row);
    }
    for (const bar of document.querySelectorAll('[data-glass-part="command"]')) {
      const row = bar.querySelector('[data-glass-row]');
      if (row) nested('a row', bar, row);
    }
    for (const track of document.querySelectorAll('[data-gallery] .glass-groove')) {
      const first = track.querySelector('[role="radio"]');
      if (first) nested('a segment', track, first);
    }
    for (const plate of document.querySelectorAll('[data-glass-part="tools"]')) {
      const button = plate.querySelector('button');
      if (button) nested('a tool', plate, button);
    }
    // What a colour comes to over what is under it, as rgb 0-255 (a mixed one is `color(srgb …)`, 0-1).
    const rgba = (value) => {
      const n = (value.match(/[\d.]+/g) ?? []).map(Number);
      return value.startsWith('color(') ? [...n.slice(0, 3).map((v) => v * 255), n[3] ?? 1] : n;
    };
    const ground = (el) => {
      const layers = [];
      for (let at = el; at; at = at.parentElement) {
        const [r = 0, g = 0, b = 0, a = 1] = rgba(getComputedStyle(at).backgroundColor);
        if (getComputedStyle(at).backgroundColor === 'rgba(0, 0, 0, 0)') continue;
        layers.push([r, g, b, a]);
        if (a >= 1) break;
      }
      return layers.reduceRight((under, [r, g, b, a]) => [0, 1, 2].map((i) => [r, g, b][i] * a + under[i] * (1 - a)), [0, 0, 0]);
    };
    const lum = (c) =>
      c
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    for (const track of document.querySelectorAll('[data-gallery] [role="switch"][aria-checked="false"]:not(:disabled, [aria-disabled="true"])')) {
      const knob = track.querySelector('[data-knob]');
      if (!knob || track.getClientRects().length === 0) continue;
      const ratio = contrast(ground(knob), ground(track));
      if (ratio < 3) found.push(`${name(track)}: the knob of a switch that is off ${ratio.toFixed(2)}:1 on its well`);
    }
    return found;
  });

/**
 * What stands fades from one state to the next, its shadows and its layers too: a list of shadows
 * changes over the transition only where each shadow both lists have is inset in both or in neither
 * (the shorter list is filled out with nothing of the longer one's kind); else it snaps at once. Its
 * background's layers fade only as their colours (registered properties) do, so every state keeps
 * the same layers in the same order: one that comes, goes or changes its kind snaps. Each glass
 * material in the gallery that can be pressed, in both halves, at rest, under the pointer and
 * pressed, read with no transition running.
 */
async function fadeProblems(page) {
  const MATERIALS =
    '.glass-plate, .glass-ghost, .glass-chip, .glass-select, .glass-danger, .glass-ghost-danger, .glass-soft-danger, .glass-ink, .glass-solid';
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const selector = `[data-gallery] :is(${MATERIALS}):not(:disabled, [aria-disabled="true"], [data-why], [inert] *)`;
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
  await page.evaluate(() => document.documentElement.classList.add('look-changes'));
  const read = () =>
    page.evaluate((selector) => {
      const name = (el) =>
        `${el.closest('[data-gallery] > [data-theme]')?.getAttribute('data-theme')}, ${el.className.match(/\bglass-[a-z-]+/)?.[0]}: ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}`;
      /** A list's items, `linear-gradient(C, C 60%)`, split at the commas outside brackets. */
      const kinds = (value) => {
        const items = [];
        let depth = 0;
        let start = 0;
        for (let i = 0; i < value.length; i++) {
          if (value[i] === '(') depth++;
          else if (value[i] === ')') depth--;
          else if (value[i] === ',' && depth === 0) {
            items.push(value.slice(start, i));
            start = i + 1;
          }
        }
        items.push(value.slice(start));
        // A layer's kind and its stops, its colours aside: a gloss that loses its stop snaps too.
        return items.map((item) => item.trim().replace(/(?:rgba?|oklch|color-mix)\([^()]*(?:\([^()]*\)[^()]*)*\)/g, 'C'));
      };
      return [...document.querySelectorAll(selector)].map((el) => {
        const style = getComputedStyle(el);
        const value = style.boxShadow;
        const insets = value === 'none' ? [] : value.split(/,(?![^(]*\))/).map((s) => /\binset\b/.test(s));
        return { name: name(el), shown: el.getClientRects().length > 0, insets, layers: kinds(style.backgroundImage).join(', ') };
      });
    }, selector);
  const force = async (forcedPseudoClasses) => {
    for (const nodeId of nodeIds) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses });
  };
  const rest = await read();
  await force(['hover']);
  const over = await read();
  await force(['hover', 'active']);
  const down = await read();
  await force([]);
  await page.evaluate(() => document.documentElement.classList.remove('look-changes'));
  const found = [];
  const snaps = (a, b) => a.some((inset, i) => i < b.length && inset !== b[i]);
  rest.forEach((el, i) => {
    if (!el.shown) return;
    if (snaps(el.insets, over[i].insets)) found.push(`${el.name}: its shadows snap under the pointer`);
    if (snaps(over[i].insets, down[i].insets)) found.push(`${el.name}: its shadows snap pressed`);
    if (el.layers !== over[i].layers)
      found.push(`${el.name}: its layers change under the pointer (${el.layers} to ${over[i].layers})`);
    if (over[i].layers !== down[i].layers)
      found.push(`${el.name}: its layers change pressed (${over[i].layers} to ${down[i].layers})`);
  });
  if (rest.length === 0) found.push('no glass material to press in the gallery');
  return found;
}

/**
 * The frost holds its words over a page of paper and over black: its samples in the gallery's
 * frost (`data-frost-sample`) are read from the screen, and the text and muted words of their theme
 * must keep 7:1 and 4.5:1 on each.
 */
async function frostProblems(page) {
  const found = [];
  for (const sample of await page.locator('[data-frost-sample]').all()) {
    const box = await sample.boundingBox();
    if (!box) continue;
    const png = await page.screenshot({
      clip: { x: box.x + box.width / 2 - 4, y: box.y + box.height / 2 - 4, width: 8, height: 8 },
    });
    const result = await sample.evaluate(async (el, data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const g = canvas.getContext('2d');
      g.drawImage(image, 0, 0);
      const px = g.getImageData(0, 0, image.width, image.height).data;
      const avg = [0, 1, 2].map((i) => {
        let sum = 0;
        for (let p = i; p < px.length; p += 4) sum += px[p];
        return sum / (px.length / 4);
      });
      const colour = (name) => {
        const probe = el.appendChild(document.createElement('span'));
        probe.style.color = `var(${name})`;
        const value = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? []).map(Number);
        probe.remove();
        return value;
      };
      const lum = (c) =>
        c
          .map((v) => v / 255)
          .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return (x + 0.05) / (y + 0.05);
      };
      return {
        what: `${el.closest('[data-theme]')?.getAttribute('data-theme')} ${el.dataset.frostSample}`,
        fg: contrast(colour('--fg'), avg),
        muted: contrast(colour('--fg-muted'), avg),
      };
    }, png.toString('base64'));
    if (result.fg < 7) found.push(`frost over ${result.what}: text ${result.fg.toFixed(2)}:1, under 7`);
    if (result.muted < 4.5) found.push(`frost over ${result.what}: muted ${result.muted.toFixed(2)}:1, under 4.5`);
  }
  return found;
}

/**
 * The states as forced, where a look went wrong once: a chip that is on keeps its tint and ring under
 * the pointer, so it does not look like one that is off there ("On, hover" against "Hover"); a radio
 * or a segment that is chosen and off does not look as one that is chosen and on; what is latched
 * answers the pointer and looks off when it is off (the Buttons' "On" row); the composer shows its
 * focus and a file held over it. In the Choices and the Buttons, and in each place of the Glass
 * section (on the frame, on an island, inside the frost).
 */
const forcedProblems = (page) =>
  page.evaluate(() => {
    const found = [];
    const look = (el, words = false, part = null) => {
      const style = getComputedStyle(el, part);
      return `${style.backgroundColor} ${style.backgroundImage} ${style.boxShadow} ${style.outlineStyle}${words ? ` ${style.color}` : ''}`;
    };
    const differ = (what, a, b, words = false) => {
      if (!a || !b) found.push(`${what}: not on the page`);
      else if (look(a, words) === look(b, words)) found.push(`${what}: looks the same`);
    };
    const chosen = (place, selector) => place?.querySelector(`${selector} [aria-checked="true"]`);
    for (const half of document.querySelectorAll('[data-gallery] > [data-theme]')) {
      const theme = half.getAttribute('data-theme');
      const section = (name) => half.querySelector(`section[aria-label$=": ${name}"]`);
      const glass = [...half.querySelectorAll('[data-glass-context]:not([data-glass-context="overlays"])')];
      const places = [
        { where: 'Choices', place: section('Choices'), radio: '[data-measure="radio"]', off: '[role="radiogroup"]:not(.glass-groove)[aria-label="Off"]', segment: '[data-measure="segmented"]' },
        ...glass.map((place) => ({
          where: place.dataset.glassContext,
          place,
          radio: '[role="radiogroup"][aria-label="Sign in with"]',
          off: '[role="radiogroup"][aria-label="Chosen, off"]',
          segment: '.glass-groove[aria-label="Pull"]',
        })),
      ];
      for (const { where, place, radio, off, segment } of places) {
        const at = `${theme}, ${where}`;
        const chip = (words) => [...(place?.querySelectorAll('.glass-chip') ?? [])].find((el) => el.textContent.trim() === words);
        differ(`${at}: a chip that is on and one that is off, under the pointer`, chip('On, hover'), chip('Hover'));
        const box = (selector) => (selector.startsWith('[data-measure') ? place?.querySelector(`${selector}[aria-checked="true"]`) : chosen(place, selector))?.querySelector('[data-box]');
        differ(`${at}: a chosen radio, on and off`, box(radio), box(off));
        differ(`${at}: a chosen segment, on and off`, chosen(place, segment), chosen(place, '.glass-groove[aria-label="Off"]'), true);
      }
      for (const place of glass) {
        const [rest, focus, drag] = place.querySelectorAll('[data-composer-card]');
        differ(`${theme}, ${place.dataset.glassContext}: the composer at rest and focused`, rest, focus);
        differ(`${theme}, ${place.dataset.glassContext}: the composer at rest and with a file over it`, rest, drag);
      }
      // The rows that say what one is on, on each ground: each state told from the next, the chosen
      // one the same under the pointer, one that is off not a plate, the keys' ring on a plate on its
      // rim's pixel.
      for (const place of half.querySelectorAll('[data-rows-ground]')) {
        const at = `${theme}, rows ${place.dataset.rowsGround}`;
        for (const kind of ['page', 'chat', 'branch', 'file', 'band', 'tab']) {
          const row = (state) => {
            const el = place.querySelector(`[data-row-kind="${kind}"][data-row-state="${state}"]`);
            return kind === 'tab' ? el?.querySelector('[role="tab"]') : el;
          };
          if (!row('rest')) {
            if (kind !== 'tab' || place.dataset.rowsGround === 'frame') found.push(`${at}: no ${kind} row`);
            continue;
          }
          // A tab is lit under the pointer, and sinks, on the plate its box draws behind it.
          const seen = (el) => el && `${look(el)} ${kind === 'tab' ? look(el, false, '::before') : ''}`;
          const apart = (a, b) => {
            const [x, y] = [row(a), row(b)];
            if (!x || !y) found.push(`${at}: ${kind} ${a} or ${b} not on the page`);
            else if (seen(x) === seen(y)) found.push(`${at}: ${kind} ${a} and ${b} look the same`);
          };
          apart('rest', 'hover');
          apart('hover', 'chosen');
          apart('rest', 'pressed');
          apart('hover', 'pressed');
          apart('chosen', 'pressed');
          if (seen(row('chosen')) !== seen(row('chosen-hover'))) found.push(`${at}: ${kind} chosen changes under the pointer`);
          // The tab on screen keeps its plate pressed, as pressing it changes nothing: no shade comes
          // over the chosen plate.
          if (kind === 'tab' && row('chosen') && row('chosen-pressed') && seen(row('chosen')) !== seen(row('chosen-pressed')))
            found.push(`${at}: the tab on screen changes pressed`);
          if (row('chosen-off')) differ(`${at}: ${kind} chosen, on and off`, row('chosen'), row('chosen-off'), true);
          const keys = row('chosen-keys');
          const offset = keys && getComputedStyle(keys).outlineOffset;
          if (keys && kind !== 'band' && offset !== '-1px') found.push(`${at}: ${kind} chosen with the keys' ring at ${offset}, not on its rim`);
        }
      }
      const buttons = section('Buttons');
      for (const material of ['glass-ghost', 'glass-plate']) {
        const latched = (words) => [...(buttons?.querySelectorAll(`button.${material}[aria-pressed="true"]`) ?? [])].find((el) => el.textContent.trim() === words);
        differ(`${theme}: a latched ${material}, at rest and under the pointer`, latched('On'), latched('On, hover'));
        differ(`${theme}: a latched ${material}, on and off`, latched('On'), latched('On, off'), true);
      }
    }
    return found;
  });

/**
 * The rows of a card stand on one line: each of its rows (a row of the card itself, not what is
 * attached under one or a list of its children) starts and ends where the first does, and in a pane
 * where cards have no box (a panel, Git's column, a section) no line parts them.
 */
const rowLineProblems = (page) =>
  page.evaluate(() => {
    const found = [];
    for (const card of document.querySelectorAll('[data-gallery] [data-card]')) {
      const rows = [...card.children].filter(
        (el) => el.matches('button, a, [role="row"], [role="option"], [role="treeitem"]') && el.getClientRects().length > 0,
      );
      if (rows.length < 2) continue;
      const first = rows[0].getBoundingClientRect();
      // Under glass every card's edge is a ring inside it, not a border: whether it has a box is
      // where it stands (theme.css: a panel, Git's column, a section of rows).
      const boxless =
        card.closest('[data-panel], [data-git-column], [data-group-section]') !== null &&
        card.querySelector('textarea[data-bare]') === null;
      const at = `${card.closest('[data-gallery] > [data-theme]')?.dataset.theme}, ${card.closest('section[aria-label]')?.getAttribute('aria-label') ?? '?'}`;
      for (const row of rows.slice(1)) {
        const box = row.getBoundingClientRect();
        const name = row.textContent.trim().slice(0, 30);
        if (Math.abs(box.left - first.left) > 0.5 || Math.abs(box.right - first.right) > 0.5)
          found.push(`${at}: "${name}" stands ${(box.left - first.left).toFixed(1)} px off its card's first row`);
        if (boxless && getComputedStyle(row).borderTopWidth !== '0px')
          found.push(`${at}: "${name}" has a line over it in a card with no box`);
      }
    }
    return found;
  });

const gallery = (flags, words) => async (page, tools) => {
  await openGallery(page, tools, flags);
  fail(`the gallery${flags ? `, ${flags}` : ''}`, [
    ...(await checkSizes(page, GALLERY_SIZES, { words, complete: true })),
    ...(await checkFit(page)),
    ...(await edgeProblems(page)),
    ...(await glassProblems(page)),
    ...(await frostProblems(page)),
    ...(await fadeProblems(page)),
    ...(await rowLineProblems(page)),
  ]);
  await forceStates(page);
  fail(`the gallery's states${flags ? `, ${flags}` : ''}`, await forcedProblems(page));
};

/** The gallery on a display scaled by `scale`: the same sizes, and no word cut that has room at 100 %. */
const scaled = (scale) => async (page, tools) => {
  await openGallery(page, tools);
  const cut = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('button, .truncate, [data-measure]')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible')
        .map((el) => el.textContent.trim().slice(0, 40)),
    );
  const before = new Set(await cut());
  const height = await page.evaluate(() => window.innerHeight);
  await tools.resize(WIDTH, height, scale);
  await pause(page, 400);
  fail(`the gallery at ${scale * 100} %`, [
    // Emulated over a display that is scaled itself it is right to seven digits.
    ...(Math.abs((await page.evaluate(() => window.devicePixelRatio)) - scale) < 0.001 ? [] : ['it is not scaled']),
    ...(await checkSizes(page, GALLERY_SIZES, { complete: true })),
    ...(await checkFit(page)),
    ...(await cut()).filter((text) => !before.has(text)).map((text) => `cut: ${text}`),
  ]);
};

/** The select of accounts, open, with the choice in view and one that cannot be picked. */
const openSelect = (theme) => async (page, tools) => {
  await openGallery(page, tools, `theme:${theme}`);
  await half(page, theme).locator('[data-walk="select-account"]').click();
  await page.locator('[role="menu"]').waitFor();
  await pause(page);
  fail(`an open select, ${theme}`, await checkSizes(page, MENU_SIZES));
  // The choice has the focus; the pointer rests on the one with a reason, which says it.
  await page.getByRole('menuitemradio', { name: 'Team Shared' }).hover();
  await page.locator('[role="tooltip"]').waitFor();
  await pause(page);
};

/** What is seen of an open menu: how high it is, and its rows. */
const seenMenu = (page) =>
  page.evaluate(() => {
    const menu = document.querySelector('[role="menu"]');
    const box = menu.getBoundingClientRect();
    const inside = (el) => {
      const at = el.getBoundingClientRect();
      return at.top >= box.top && at.bottom <= box.bottom;
    };
    const rows = [...menu.querySelectorAll('[role="menuitemradio"]')];
    return {
      height: menu.offsetHeight,
      rows: rows.filter(inside).length,
      // At its start it ends with a whole row: of the next one only its padding is in its own.
      whole: (() => {
        const was = menu.scrollTop;
        menu.scrollTop = 0;
        const cut = rows.some((el) => el.getBoundingClientRect().top < box.bottom - 8 && !inside(el));
        menu.scrollTop = was;
        return !cut;
      })(),
      choice: inside(menu.querySelector('[aria-checked="true"]')),
      focus: document.activeElement?.getAttribute('aria-checked') === 'true',
    };
  });

/**
 * Selects with more rows than are seen at once: however they are opened, they show their choice, at
 * most eight rows, and no more than 60 % of the window.
 */
async function longSelects(page, tools) {
  await openGallery(page, tools);
  const menu = page.locator('[role="menu"]');
  const select = (name) => half(page).locator(`[data-walk="${name}"]`);
  const problems = [];
  const check = async (what, rows, { whole = true, most = Infinity } = {}) => {
    await menu.waitFor();
    await pause(page, 400);
    const seen = await seenMenu(page);
    if (!seen.choice || !seen.focus) problems.push(`${what}: its choice is not in view, or has no focus`);
    if (seen.rows > 8 || (rows && seen.rows !== rows)) problems.push(`${what}: ${seen.rows} rows`);
    if (whole && !seen.whole) problems.push(`${what}: the last row is cut`);
    if (seen.height > most) problems.push(`${what}: ${seen.height} px high`);
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
  };
  for (const key of ['Enter', 'Space', 'ArrowDown']) {
    await select('select-far').focus();
    await page.keyboard.press(key);
    await check(`30 rows, ${key}`, 0);
    await close();
  }
  await select('select-far').click();
  await check('30 rows, the mouse', 0);
  await close();
  await select('select-tall').click();
  await check('12 rows of two lines', 0);
  await close();
  // The smallest window of the app.
  await tools.resize(900, 560);
  await select('select-tall').scrollIntoViewIfNeeded();
  await select('select-tall').click();
  await check('12 rows of two lines in a small window', 0, { whole: false, most: 336 });
  fail('long selects', problems);
}

const openTip = (theme) => async (page, tools) => {
  await openGallery(page, tools, `theme:${theme}`);
  const tip = page.locator('[role="tooltip"]');
  for (const side of ['left', 'right']) {
    const word = half(page, theme).locator(`[data-tip-${side}]`);
    await word.hover();
    await tip.waitFor();
    await pause(page);
    const [at, box] = [await word.boundingBox(), await tip.boundingBox()];
    const beside = side === 'left' ? box.x + box.width <= at.x : box.x >= at.x + at.width;
    fail(`a tooltip, ${theme}`, beside ? [] : [`it is not on the ${side}`]);
    await page.mouse.move(0, 0);
    await tip.waitFor({ state: 'detached' });
  }
  await half(page, theme).locator('[data-walk="icon-sm"]').first().hover();
  await tip.waitFor();
  await pause(page);
};

// ---- The keyboard ----

function expect(what, is, should) {
  const [a, b] = [JSON.stringify(is), JSON.stringify(should)];
  if (a !== b) throw new Error(`${what}: ${a}, not ${b}`);
}

/** Walks the dark half with the keyboard alone and uses every control in it. */
async function walk(page, tools) {
  await openGallery(page, tools);
  const key = async (...keys) => {
    for (const k of keys) await page.keyboard.press(k);
    await pause(page, 60);
  };
  const control = (name) => half(page).locator(`[data-walk="${name}"]`).first();
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.closest('[data-walk]')?.getAttribute('data-walk') ?? el?.getAttribute('role') ?? el?.tagName ?? null;
    });
  const attr = (locator, name) => locator.getAttribute(name);
  const out = (name) => half(page).locator(`[data-out="${name}"]`).innerText();
  const names = await half(page).locator('[data-walk]').evaluateAll((all) => all.map((el) => el.dataset.walk));

  // Tab reaches every one of them, in order, and shows where it is: as it shows at the end of a
  // transition (a ring that is a shadow fades in).
  await page.locator('[data-gallery]').evaluate((el) => {
    el.tabIndex = -1;
    el.focus();
    const still = new CSSStyleSheet();
    still.replaceSync('*, ::before, ::after { transition: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];
    window.__still = still;
  });
  const seen = new Set();
  const order = [];
  // No more presses than the page has controls: past them Tab has been everywhere.
  const most = await page
    .locator('[data-gallery]')
    .evaluate((el) => el.querySelectorAll('button, a[href], input, select, textarea, [tabindex]').length);
  for (let i = 0; i < most && seen.size < names.length; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      const name = el?.closest('[data-walk]')?.getAttribute('data-walk') ?? null;
      const style = el ? getComputedStyle(el) : null;
      const ring = style ? style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1 : false;
      // A text field shows the focus as its border; under glass a select's button, a field among
      // fields, as its ring in the focus colour, with no outline.
      const field = el?.matches('input:not([type="range"]), textarea') ?? false;
      let ringed = false;
      if (style && el.matches('[data-select]')) {
        const probe = el.parentElement.appendChild(document.createElement('span'));
        probe.style.color = 'var(--focus)';
        ringed = style.boxShadow.includes(getComputedStyle(probe).color);
        probe.remove();
      }
      return { name, shown: ring || field || ringed };
    });
    if (!at.name) continue;
    if (!at.shown) throw new Error(`no focus is shown on ${at.name}`);
    if (!seen.has(at.name)) order.push(at.name);
    seen.add(at.name);
  }
  await page.evaluate(() => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== window.__still);
  });
  const missed = names.filter((name) => !seen.has(name));
  expect('controls Tab does not reach', missed, []);
  expect('the order of Tab', order, [...new Set(names)]);

  // Buttons: Enter and Space.
  await control('button-primary').focus();
  await key('Enter', 'Space');
  expect('presses', await out('presses'), '2');
  for (const held of ['Enter', 'Space']) {
    for (let i = 0; i < 5; i++) await page.keyboard.down(held);
    await page.keyboard.up(held);
  }
  await pause(page, 60);
  expect('presses of a key that is held', await out('presses'), '4');
  await control('button-toggle').focus();
  await key('Space');
  expect('a toggle', await attr(control('button-toggle'), 'aria-pressed'), 'true');
  await control('panel-button').focus();
  await key('Enter');
  expect('a panel button', await attr(control('panel-button'), 'aria-pressed'), 'true');
  await key('Enter');

  // A tooltip comes at once with Tab and goes with Esc, not with the mouse's own focus.
  await control('icon-xs').focus();
  expect('a tooltip without a key', await page.locator('[role="tooltip"]').count(), 0);
  await key('Shift+Tab', 'Tab');
  expect('the tooltip of the focus', await page.locator('[role="tooltip"]').innerText(), 'Close');
  await key('Escape');
  await pause(page, 150);
  expect('the tooltip after Esc', await page.locator('[role="tooltip"]').count(), 0);

  // Switch: Space and Enter. One whose parent refuses does not move.
  await control('switch').focus();
  await key('Space');
  expect('a switch, Space', await attr(control('switch'), 'aria-checked'), 'false');
  await key('Enter');
  expect('a switch, Enter', await attr(control('switch'), 'aria-checked'), 'true');
  for (let i = 0; i < 4; i++) await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  expect('a switch, Space held', await attr(control('switch'), 'aria-checked'), 'false');
  await key('Space');
  await control('switch-refused').focus();
  await key('Space');
  expect('a refused switch', await attr(control('switch-refused'), 'aria-checked'), 'false');
  expect('a refused switch asked', await out('tries'), '1');
  await control('checkbox').focus();
  await key('Space');
  expect('a checkbox', await attr(control('checkbox'), 'aria-checked'), 'true');

  // Radios: Space, arrows, Home, End; what has a reason is reached and not chosen.
  const radios = (name) => control(name).getByRole('radio');
  const picked = async (name, role = 'radio', state = 'aria-checked') =>
    control(name)
      .getByRole(role)
      .evaluateAll((all, s) => all.map((el) => el.getAttribute(s) === 'true'), state);
  const at = async (name, role = 'radio') =>
    control(name)
      .getByRole(role)
      .evaluateAll((all) => all.indexOf(document.activeElement));
  await radios('radio').first().focus();
  await key('Space');
  expect('a radio, Space', await picked('radio'), [true, false, false]);
  await key('ArrowDown');
  expect('a radio, down', await picked('radio'), [false, true, false]);
  await key('ArrowDown');
  expect('a radio with a reason is not chosen', await picked('radio'), [false, true, false]);
  expect('a radio with a reason is reached', await at('radio'), 2);
  expect('its reason', await page.locator('[role="tooltip"]').innerText(), 'The host refuses it');
  await key('Space', 'Enter');
  expect('a radio with a reason, Space', await picked('radio'), [false, true, false]);
  await key('Home');
  expect('a radio, Home', await picked('radio'), [true, false, false]);

  // Where nothing is chosen yet, Tab stops at the first and the arrows choose.
  await radios('radio-none').first().focus();
  expect('nothing is chosen', await picked('radio-none'), [false, false, false]);
  await key('ArrowDown');
  expect('a first radio, down', await picked('radio-none'), [false, true, false]);

  await radios('tiles').first().focus();
  await key('ArrowRight');
  expect('tiles, right', await picked('tiles'), [false, true, false]);
  await radios('segmented').nth(1).focus();
  await key('End');
  expect('segments, End', await picked('segmented'), [false, false, true]);
  await key('ArrowRight');
  expect('segments go round', await picked('segmented'), [true, false, false]);
  await key('ArrowLeft', 'ArrowLeft');
  expect('segments, left', await picked('segmented'), [false, true, false]);
  await radios('segmented-why').first().focus();
  await key('ArrowRight');
  expect('a segment with a reason', await picked('segmented-why'), [true, false]);

  await radios('chips-radio').first().focus();
  await key('ArrowRight');
  expect('chips', await picked('chips-radio'), [false, true, false]);
  await control('chips-tabs').getByRole('tab').first().focus();
  await key('ArrowRight');
  expect('tabs follow the arrows', await picked('chips-tabs', 'tab', 'aria-selected'), [false, true, false]);
  await key('End');
  expect('a tab with a reason', await picked('chips-tabs', 'tab', 'aria-selected'), [false, true, false]);
  expect('a tab with a reason is reached', await at('chips-tabs', 'tab'), 2);
  await key('Home');
  expect('tabs, Home', await picked('chips-tabs', 'tab', 'aria-selected'), [true, false, false]);
  await control('chip-toggle').focus();
  await key('Space');
  expect('a chip toggle, Space', await attr(control('chip-toggle'), 'aria-pressed'), 'true');
  await key('Enter');
  expect('a chip toggle, Enter', await attr(control('chip-toggle'), 'aria-pressed'), 'false');

  // Select: opens on the choice; arrows, End, typing, Enter; Esc gives the focus back.
  const row = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? null);
  await control('select').focus();
  await key('Enter');
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  expect('a select opens on its choice', await row(), '30 days');
  await key('ArrowDown');
  expect('a select, down', await row(), '60 days');
  await key('End');
  expect('a select, End', await row(), 'Two years');
  await page.keyboard.type('a y');
  await pause(page, 60);
  expect('a select, typing two words', await row(), 'A year');
  await key('Enter');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  expect('a select, Enter', (await control('select').innerText()).trim(), 'A year');
  expect('the focus after a pick', await focused(), 'select');
  expect('no tooltip after a pick', await page.locator('[role="tooltip"]').count(), 0);
  await key('ArrowDown');
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  await key('Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  expect('the focus after Esc', await focused(), 'select');
  expect('a select after Esc', (await control('select').innerText()).trim(), 'A year');
  // Opened with the mouse it takes the keyboard, too.
  await control('select').click();
  await page.locator('[role="menu"]').waitFor();
  await page.mouse.move(0, 0);
  await pause(page, 150);
  expect('a select opened with the mouse', await row(), 'A year');
  await key('ArrowUp');
  expect('its rows, up', await row(), '180 days');
  await page.keyboard.type('9');
  await pause(page, 60);
  expect('its rows, typing', await row(), '90 days');
  await key('Enter');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  expect('its rows, Enter', (await control('select').innerText()).trim(), '90 days');
  // A second press closes it, and a key that is held neither picks nor opens it again.
  const button = await control('select').boundingBox();
  const press = () => page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await press();
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  await press();
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  await pause(page, 60);
  expect('the focus after a second press', await focused(), 'select');
  await page.keyboard.down('Enter');
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  expect('a menu after a held key', await page.locator('[role="menu"]').count(), 1);
  await key('Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  await control('select-empty').click();
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  expect('a select without choices', await row(), 'Nothing to choose');
  await key('Enter', 'Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  await control('select-group').click();
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  expect(
    'a group without choices',
    (await page.locator('[role="menu"]').innerText()).split('\n').map((line) => line.trim()),
    ['This computer', 'As Git is set up'],
  );
  await key('Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  // The label of a field is its select's: a press on it goes there.
  await half(page).locator('label', { hasText: /^Host$/ }).click();
  expect('the select of a field', await focused(), 'field-select');
  // Typing finds a row by its name, whatever mark stands before it; a reason is read, not picked.
  await control('select-account').focus();
  await key('Space');
  await page.locator('[role="menu"]').waitFor();
  await pause(page, 150);
  await page.keyboard.type('team');
  await pause(page, 60);
  expect('a row with a reason is reached', await row(), 'Team Shared');
  await key('Enter');
  expect('a row with a reason keeps the menu', await page.locator('[role="menu"]').count(), 1);
  await key('Escape');
  await page.locator('[role="menu"]').waitFor({ state: 'detached' });
  expect('a select keeps its choice', (await control('select-account').innerText()).trim(), 'Claude Personal');
  await control('select-why').focus();
  await key('Enter', 'ArrowDown', 'Space');
  expect('a select with a reason', await page.locator('[role="menu"]').count(), 0);

  // Slider.
  await control('slider').focus();
  await key('ArrowRight');
  expect('a slider, right', await control('slider').inputValue(), '50');
  await key('Home');
  expect('a slider, Home', await control('slider').inputValue(), '0');
  expect('what a slider says', await attr(control('slider'), 'aria-valuetext'), '0 %');
  await control('slider-refused').focus();
  await key('ArrowRight', 'ArrowRight', 'ArrowRight');
  expect('a refused slider', await control('slider-refused').inputValue(), '30');
  expect('a refused slider asked', await out('steps'), '3');

  // Fields.
  const input = control('input');
  await input.focus();
  await key('End');
  await page.keyboard.type(' 2');
  expect('an input', await input.inputValue(), 'Claude Side 2');
  await control('search').focus();
  await key('Tab');
  expect('the clear button', await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Clear');
  await key('Enter');
  expect('a cleared field', await control('search').inputValue(), '');
  expect('the focus of a cleared field', await focused(), 'search');
  await control('toggle').focus();
  await key('Space');
  expect('a field toggle', await attr(control('toggle'), 'aria-pressed'), 'false');
  const height = () => control('textarea').evaluate((el) => el.offsetHeight);
  const before = await height();
  await control('textarea').focus();
  for (let i = 0; i < 6; i++) await key('Enter');
  if ((await height()) <= before) throw new Error('a text area does not grow');
}

// ---- Names ----

/** Every control and every mark that says something has a name in the accessibility tree. */
async function names(page, tools) {
  await openGallery(page, tools);
  const { problems, counts, descriptions } = await readNames(page);
  for (const role of [
    'button',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'slider',
    'meter',
    'textbox',
    'searchbox',
    'treeitem',
    'image',
  ])
    if (!counts[role]) problems.push(`no ${role} in the tree`);
  const reasons = descriptions.filter((text) => text === 'Set by your organization').length;
  if (reasons < 6) problems.push(`only ${reasons} controls say why they cannot be used`);
  fail('names in the accessibility tree', problems);
}

/** The focus of every control is seen, in both themes: 3:1, and not cut by what is around it. */
async function focus(page, tools) {
  await openGallery(page, tools);
  fail('the focus', await hiddenFocus(page));
}

/** Every control is pressed within at least 24 px (2.8); a link stands in a text. */
async function targets(page, tools) {
  await openGallery(page, tools);
  const problems = await half(page).evaluate((theme) => {
    const found = [];
    for (const el of theme.querySelectorAll('button, input[type="range"]')) {
      // A picture of a layer (the Glass section's) is not pressed.
      if (getComputedStyle(el).textUnderlineOffset !== 'auto' || el.closest('[inert]')) continue;
      // A row of a panel that scrolls.
      el.scrollIntoView({ block: 'nearest' });
      const box = el.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const missed = [
        ['above', x, y - 11.5],
        ['below', x, y + 11.5],
        ['left', x - 11.5, y],
        ['right', x + 11.5, y],
      ].filter(([, px, py]) => !el.contains(document.elementFromPoint(px, py)));
      if (missed.length > 0)
        found.push(`${el.getAttribute('aria-label') ?? el.textContent.trim()}: not ${missed.map(([side]) => side).join(', ')}`);
    }
    return found;
  });
  fail('targets of 24 px', problems);
}

// ---- Media ----

async function motionOff(page, tools) {
  await openGallery(page, tools, '', { reducedMotion: 'reduce' });
  // A spinner stands still with its quarter lit.
  const lit = await page.evaluate(() => {
    const ring = document.querySelector('[data-measure="spinner-16"] span');
    const style = getComputedStyle(ring);
    return style.transform === 'none' && style.borderTopColor !== style.borderBottomColor;
  });
  fail('reduced motion', [...(await moving(page)), ...(lit ? [] : ['a spinner is not lit'])]);
}

/**
 * Under forced colours what is on, chosen or a mark differs from what is not, and from its ground; a
 * switch or a segment that cannot be changed differs from one that can; and words are read in every
 * state, also where Windows is light and the app dark, or the other way.
 */
const forcedColours = (colorScheme) => async (page, tools) => {
  await openGallery(page, tools, '', { forcedColors: 'active', colorScheme });
  const problems = await page.evaluate(() => {
    const found = [];
    const look = (el) => {
      const s = getComputedStyle(el);
      const edge = (w, c) => (parseFloat(w) > 0 ? `${w} ${c}` : '');
      const outline = s.outlineStyle === 'none' ? '' : edge(s.outlineWidth, s.outlineColor);
      return [s.backgroundColor, edge(s.borderTopWidth, s.borderTopColor), outline, s.color].join('|');
    };
    const theme = document.querySelector('[data-gallery] > [data-theme="dark"]');
    const canvas = getComputedStyle(theme).backgroundColor;
    const differ = (what, on, off) => {
      if (!on || !off) found.push(`${what}: not on the page`);
      else if (look(on) === look(off)) found.push(`${what}: what is on looks like what is off`);
    };
    const one = (selector) => theme.querySelector(selector);
    differ('switch', one('[data-walk="switch"]'), one('[data-walk="switch-refused"]'));
    differ('segments', one('[data-walk="segmented"] [aria-checked="true"]'), one('[data-walk="segmented"] [aria-checked="false"]'));
    differ('chips', one('[data-walk="chips-radio"] [aria-checked="true"]'), one('[data-walk="chips-radio"] [aria-checked="false"]'));
    differ('tabs', one('[data-walk="chips-tabs"] [aria-selected="true"]'), one('[data-walk="chips-tabs"] [aria-selected="false"]'));
    differ('tiles', one('[data-walk="tiles"] [aria-checked="true"]'), one('[data-walk="tiles"] [aria-checked="false"]'));
    differ('radio', one('[data-measure="radio"][aria-checked="true"] [data-box]'), one('[data-measure="radio"][aria-checked="false"] [data-box]'));
    differ('field toggle', one('[data-walk="toggle"]'), one('[aria-label="Whole words"]'));
    differ('panel button', one('[aria-label="Files"][aria-pressed="true"]'), one('[aria-label="Files"][aria-pressed="false"]'));
    // What cannot be changed does not look as the same control that can. A switch has no words: its
    // track and its knob are what is seen.
    const choices = theme.querySelector('section[aria-label$=": Choices"]');
    const shown = (el) => {
      const knob = el.getAttribute('role') === 'switch' ? el.querySelector('[data-knob]') : null;
      if (!knob) return look(el);
      return `${look(el).split('|').slice(0, 3).join('|')}|${getComputedStyle(knob).backgroundColor}`;
    };
    const fixed = (what, can, cannot) => {
      if (!can || !cannot) found.push(`${what}: not on the page`);
      else if (shown(can) === shown(cannot)) found.push(`${what}: one that cannot be changed looks as one that can`);
    };
    const toggle = (label) => choices?.querySelector(`[role="switch"][aria-label="${label}"]`);
    fixed('switch, on', toggle('Checklist'), toggle('Disabled'));
    fixed('switch, off', toggle('Off'), toggle('Disabled, off'));
    fixed('switch, a reason', toggle('Checklist'), toggle('Reason'));
    fixed(
      'chosen segment',
      one('[data-walk="segmented"] [aria-checked="true"]'),
      choices?.querySelector('.glass-groove[aria-label="Off"] [aria-checked="true"]'),
    );
    const visible = (what, el) => {
      const s = getComputedStyle(el);
      const seen = (color) => color !== canvas && !color.startsWith('rgba(') && color !== 'transparent';
      const border = parseFloat(s.borderTopWidth) > 0 && seen(s.borderTopColor);
      // A ring stays where the colours are the element's own.
      const rings = s.forcedColorAdjust === 'none' ? (s.boxShadow.match(/rgba?\([^)]*\)/g) ?? []) : [];
      if (!seen(s.backgroundColor) && !border && !rings.some(seen)) found.push(`${what}: not to be seen`);
    };
    for (const state of ['needsYou', 'result', 'done', 'failed', 'stopped', 'available', 'off', 'working'])
      visible(`mark ${state}`, one(`[data-measure="mark-${state}"] span`));
    visible('avatar', one('[data-measure="avatar-20"]'));
    visible('ring', one('[data-measure="ring-20"]'));
    visible('ref pill', one('[data-measure="ref"]'));
    visible('bar', one('[data-measure="bar"] span'));
    visible('button', one('[data-walk="button-quiet"]'));
    return found;
  });
  await forceStates(page);
  // What keeps its own colours may have a tint over them, which a list of contrasts leaves out.
  const own = await page.evaluate(() => {
    const parse = (css) => (css.match(/[\d.]+/g) ?? []).map(Number);
    const lum = (c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return [...document.querySelectorAll('[data-gallery] button')]
      .filter((el) => !el.matches('[disabled], [aria-disabled="true"], [role="switch"]'))
      .map((el) => ({ el, style: getComputedStyle(el) }))
      .filter(({ style }) => style.forcedColorAdjust === 'none' && parse(style.backgroundColor)[3] !== 0)
      .map(({ el, style }) => {
        const [x, y] = [lum(parse(style.color).slice(0, 3)), lum(parse(style.backgroundColor).slice(0, 3))];
        return { ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), el, style };
      })
      .filter(({ ratio }) => ratio < 4.5)
      .map(
        ({ el, ratio, style }) =>
          `${el.getAttribute('aria-label') ?? el.textContent.trim()}: ${style.color} on ${style.backgroundColor}, ${ratio.toFixed(1)}:1`,
      );
  });
  fail(`forced colours, ${colorScheme}`, [...problems, ...own, ...(await lowContrast(page))]);
  await half(page).locator('[data-walk="button-quiet"]').focus();
};

async function moreContrast(page, tools) {
  await openGallery(page, tools, '', { contrast: 'more' });
}

/**
 * The cut texts of the gallery, in both themes: the ellipsis right against a word, inside the room;
 * a path cut at its start keeps whole names after a separator ("…\session\lifecycle\resize.rs").
 */
async function cuts(page, tools) {
  await openGallery(page, tools);
  const problems = await page.evaluate(() => {
    const out = [];
    for (const half of document.querySelectorAll('[data-gallery] > [data-theme]')) {
      const theme = half.dataset.theme;
      for (const el of half.querySelectorAll('[data-cut-sample]')) {
        const name = `${theme} ${el.dataset.cutSample}`;
        const whole = el.textContent.trim();
        const mark = el.querySelector('.mark');
        // What shows: the words outside the hidden part, the ellipsis where its mark stands.
        const shown = (node) =>
          [...node.childNodes]
            .map((child) =>
              child === mark
                ? '…'
                : child.nodeType === Node.TEXT_NODE
                  ? child.textContent
                  : child.classList?.contains('hidden-part')
                    ? ''
                    : shown(child),
            )
            .join('')
            .trim();
        const text = shown(el);
        if (el.dataset.cutSample === 'fits') {
          if (mark || text !== whole) out.push(`${name}: cut, "${text}"`);
          continue;
        }
        if (!mark) {
          out.push(`${name}: not cut`);
          continue;
        }
        if (/[\s\-–—_,;:·/\\]…$/u.test(text) || /^…[\s\-–—_,;:·]/u.test(text))
          out.push(`${name}: "${text}" has a space or a separator against its ellipsis`);
        const box = el.getBoundingClientRect();
        const at = mark.getBoundingClientRect();
        const start = el.dataset.cut === 'start';
        if (start ? at.left < box.left - 0.5 : at.right > box.right + 0.5)
          out.push(`${name}: its ellipsis stands outside its room`);
        if (el.dataset.cutSample === 'path') {
          const tail = text.slice(1);
          if (!start || !tail.startsWith('\\') || !whole.endsWith(tail))
            out.push(`${name}: "${text}" does not keep whole names after a separator`);
        }
      }
    }
    return out;
  });
  fail('the cut texts', problems);
}

/**
 * A plate with two details in a narrowing rail: its details give way before its name, each cut with
 * its ellipsis while a letter of it shows; one that does not fit goes with its dot, the later first.
 * Never a dot without its detail, nor a detail cut without its ellipsis.
 */
async function narrowPlate(page, tools) {
  await openGallery(page, tools);
  const plate = page.locator('[data-gallery] > [data-theme="dark"] [data-measure="drawn-model-ultracode"]');
  const seen = [];
  const problems = [];
  for (const width of [225, 180, 160, 140, 120, 100, 80]) {
    await plate.evaluate((el, w) => el.style.setProperty('max-width', `${w}px`), width);
    await pause(page, 500);
    const shows = await plate.evaluate((el) => {
      const box = el.querySelector('[data-plate-details]').getBoundingClientRect();
      return [...el.querySelectorAll('[data-plate-detail]')].map((detail) => {
        if (detail.getBoundingClientRect().top >= box.bottom - 0.5) return '';
        const text = detail.querySelector('[data-cut-text]');
        const mark = text.querySelector('.mark');
        const words = [...text.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)?.textContent ?? '';
        return mark ? `${words}…` : words;
      });
    });
    seen.push(`${width}: ${shows.map((s) => s || '-').join(' · ')}`);
    shows.forEach((shown, i) => {
      if (shown === '…' || (shown !== '' && shown.length < 2)) problems.push(`${width}: detail ${i + 1} shows "${shown}"`);
      if (shown === '' && shows.slice(i + 1).some(Boolean)) problems.push(`${width}: detail ${i + 1} went before a later one`);
    });
    const name = await plate.evaluate((el) => {
      const own = el.querySelector(':scope > span');
      return own.scrollWidth > own.clientWidth;
    });
    if (name && shows.some(Boolean)) problems.push(`${width}: the name is cut while a detail shows`);
  }
  await plate.evaluate((el) => el.style.removeProperty('max-width'));
  // Capture the rail in its section, without taking a screenshot of the entire gallery.
  await tools.resize(WIDTH, 900);
  await plate.scrollIntoViewIfNeeded();
  console.log(`ui-snapshot: design:plate-narrow: ${seen.join('; ')}`);
  fail('the details of a narrow plate', problems);
}

const SCENES = {
  'design:gallery': gallery('', true),
  // The same halves, with what opens over the page in Fog.
  'design:gallery-light': gallery('theme:light', true),
  'design:gallery-small': gallery('text:small', false),
  'design:gallery-large': gallery('text:large', false),
  'design:gallery-125': scaled(1.25),
  'design:gallery-150': scaled(1.5),
  'design:gallery-200': scaled(2),
  'design:gallery-motion-off': motionOff,
  'design:gallery-forced': forcedColours('dark'),
  'design:gallery-forced-light': forcedColours('light'),
  'design:gallery-contrast': moreContrast,
  'design:cut': cuts,
  'design:plate-narrow': narrowPlate,
  'design:select': openSelect('dark'),
  'design:select-light': openSelect('light'),
  'design:select-long': longSelects,
  'design:tip': openTip('dark'),
  'design:tip-light': openTip('light'),
  'design:keys': walk,
  'design:names': names,
  'design:focus': focus,
  'design:targets': targets,
  ...layerScenes,
};

export const scenes = Object.fromEntries(
  Object.entries(SCENES).map(([name, run]) => [name, scene(name, run)]),
);
