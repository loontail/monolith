// Scenes of what menus and popovers are drawn of and how they come and go (theme.css `frost-pop`,
// `pop-motion`), and of the chevrons that flip while what they open is open. Each material scene
// writes the project switcher, the composer's permission menu (its plate's chevron flipped) and the
// chat menu, in Dusk or Fog. The words' contrast on a menu over paper and over black is the gallery's
// frost probe (scripts/ui/design.mjs, the samples `data-frost-sample="…, menu"`); in the app, the
// menu of a commit reads over the graph and over a plain colour of every lane (`frost-reads`), and
// the chat's account menu shows its card as a plate of its own over the transcript (`frost-account`).
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=popovers:* --out=<folder>

import { checked, mock, openChatMenu, openModeMenu, pause, press } from './lib.mjs';

const material = (theme) =>
  mock(`demo,open:m1${theme === 'light' ? ',theme:light' : ''}`, async (page, { shot }) => {
    await pause(page, 600);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 400);
    await shot(`popovers-${theme}-switch`);
    await press(page, 'Escape');
    await openModeMenu(page);
    await shot(`popovers-${theme}-mode`);
    await press(page, 'Escape');
    await pause(page);
    await openChatMenu(page);
  });

/**
 * How the chat menu comes and goes: it grows in by `pop-in` over `--motion-enter`, stands open with
 * no transform at all (a scale at rest would take its words' ClearType), and goes by `pop-out`.
 */
const motion = checked('popovers:motion', 'demo,open:m1', async (page) => {
  await pause(page, 600);
  const seen = () =>
    page.evaluate(() => {
      const panel = [...document.querySelectorAll('[data-overlay="menu"]')].at(-1);
      if (!panel) return null;
      const style = getComputedStyle(panel);
      return {
        name: style.animationName,
        time: style.animationDuration,
        fill: style.animationFillMode,
        transform: style.transform,
        moving: panel.getAnimations().length > 0,
      };
    });
  await page.getByRole('button', { name: 'Chat menu' }).click();
  const opening = await seen();
  if (opening?.name !== 'pop-in') throw new Error(`opens with ${opening?.name}, not pop-in`);
  if (opening.time !== '0.12s') throw new Error(`opens over ${opening.time}, not 0.12s`);
  if (opening.fill !== 'none') throw new Error(`its way in fills ${opening.fill}`);
  await pause(page);
  const open = await seen();
  if (open?.moving) throw new Error('still moves once it is open');
  if (open?.transform !== 'none') throw new Error(`stands open with a transform, ${open?.transform}`);
  await press(page, 'Escape');
  const closing = await seen();
  if (closing && closing.name !== 'pop-out') throw new Error(`goes with ${closing.name}, not pop-out`);
  await pause(page, 300);
  if ((await seen()) !== null) throw new Error('the menu stays once it went');
});

/**
 * Every popup opens at what opens it: the question before Bypass over its permission plate, 6 px
 * over it, its left edge on the plate's, as the permission menu itself.
 */
const atButton = checked('popovers:at-button', 'worktree,open:mw1', async (page) => {
  await openModeMenu(page);
  await page.getByRole('menuitemradio', { name: /^Bypass/u }).click();
  await page.locator('[data-bypass-confirm-panel]').waitFor();
  await pause(page, 400);
  const at = await page.evaluate(() => {
    const plate = document
      .querySelector('[aria-label^="Permission mode:"]')
      ?.getBoundingClientRect();
    const panel = document.querySelector('[data-bypass-confirm-panel]')?.getBoundingClientRect();
    if (!plate || !panel) return 'not on the page';
    return {
      left: Math.round(panel.left - plate.left),
      over: Math.round(plate.top - panel.bottom),
    };
  });
  if (JSON.stringify(at) !== JSON.stringify({ left: 0, over: 6 }))
    throw new Error(`the question about Bypass stands ${JSON.stringify(at)} from its plate`);
});

/**
 * What an open menu (`[data-overlay="menu"]`, the last open) is drawn of: its blur, the alpha of its
 * ground, and of its card's (`data-menu-card`) and a group of segments' (`data-menu-segments`).
 */
const plateOf = (page) =>
  page.evaluate(() => {
    const alpha = (el) => {
      if (!el) return null;
      // `rgba(r, g, b, a)`, or `color(srgb r g b / a)` from a mix.
      const color = getComputedStyle(el).backgroundColor;
      const slash = /\/\s*([\d.]+)\s*\)$/u.exec(color);
      if (slash) return Number(slash[1]);
      const parts = (/rgba?\(([^)]+)\)/u.exec(color)?.[1] ?? '').split(/[ ,]+/u).filter(Boolean);
      return parts.length > 3 ? Number(parts[3]) : 1;
    };
    const menu = [...document.querySelectorAll('[data-overlay="menu"]')].at(-1);
    return {
      blur: menu ? getComputedStyle(menu).backdropFilter : 'no menu',
      ground: alpha(menu),
      card: alpha(menu?.querySelector('[data-menu-card]')),
      segments: alpha(menu?.querySelector('[data-menu-segments]')),
    };
  });

/** Frost one sees through: blurred, about half of what is under it through its two veils. */
function expectFrost(what, plate) {
  if (!/blur\(32px\)/u.test(plate.blur)) throw new Error(`${what}: blurs ${plate.blur}`);
  if (!(plate.ground > 0 && plate.ground < 0.5))
    throw new Error(`${what}: its ground is ${plate.ground} opaque`);
}

/**
 * The worst contrast of the words of the open menu over what shows in it: its ground read from the
 * screen in its padding beside each of its rows, against the text's, the secondary and the faintest
 * tone of its theme.
 */
async function wordsOver(page) {
  const menu = page.locator('[data-overlay="menu"]').last();
  const box = await menu.boundingBox();
  const rows = await menu
    .locator('[role^="menuitem"]')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => r.top + r.height / 2));
  // Three pixels across, from 3 px in: inside its rim and its padding, beside its rows.
  const png = await page.screenshot({
    clip: {
      x: Math.round(box.x + 3),
      y: Math.round(box.y),
      width: 3,
      height: Math.round(box.height),
    },
  });
  return menu.evaluate(
    async (el, { data, at }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const g = canvas.getContext('2d');
      g.drawImage(image, 0, 0);
      const scale = image.height / el.getBoundingClientRect().height;
      const top = el.getBoundingClientRect().top;
      const tone = (name) => {
        const probe = el.appendChild(document.createElement('span'));
        probe.style.color = `var(${name})`;
        const value = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? []).map(Number);
        probe.remove();
        return value;
      };
      const lum = (c) =>
        c
          .map((v) => v / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const contrast = (a, b) => {
        const [p, q] = [lum(a), lum(b)].sort((m, n) => n - m);
        return (p + 0.05) / (q + 0.05);
      };
      const tones = {
        fg: tone('--fg'),
        muted: tone('--fg-muted'),
        faint: tone('--fg-faint'),
      };
      const worst = { fg: 99, muted: 99, faint: 99 };
      for (const y of at) {
        const row = Math.min(image.height - 1, Math.max(0, Math.round((y - top) * scale)));
        // The frame's grain makes each pixel a little off: the ground of words is the mean of a few.
        const span = Math.max(1, Math.round(3 * scale));
        const from = Math.max(0, row - span);
        const px = g.getImageData(0, from, image.width, Math.min(image.height - from, 2 * span + 1)).data;
        const ground = [0, 1, 2].map((i) => {
          let sum = 0;
          for (let p = i; p < px.length; p += 4) sum += px[p];
          return sum / (px.length / 4);
        });
        for (const [name, color] of Object.entries(tones))
          worst[name] = Math.min(worst[name], contrast(color, ground));
      }
      return Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, Math.round(v * 100) / 100]));
    },
    { data: png.toString('base64'), at: rows },
  );
}

/**
 * Fails when the words of a menu read under 7:1, or its quieter ones under 4.5:1: the secondary
 * tone always, the faintest (which a few popups use for what matters least) over the app as drawn,
 * not over a plain colour as wide as the window (`faint` false).
 */
function expectReads(what, worst, faint = true) {
  if (worst.fg < 7 || worst.muted < 4.5 || (faint && worst.faint < 4.5))
    throw new Error(`${what}: its words read ${JSON.stringify(worst)}, under 7 or 4.5`);
}

/**
 * A plain colour over the whole window under the open menu (null takes it away): the worst a menu
 * can stand over, its blur keeping the colour of an area as wide as itself.
 */
const stage = (page, color) =>
  page.evaluate((color) => {
    document.querySelector('[data-frost-stage-under]')?.remove();
    if (color === null) return;
    const menu = [...document.querySelectorAll('[data-overlay="menu"]')].at(-1);
    let top = menu;
    while (top.parentElement && top.parentElement !== document.body) top = top.parentElement;
    const z =
      getComputedStyle(top).zIndex === 'auto' ? getComputedStyle(menu).zIndex : getComputedStyle(top).zIndex;
    const under = document.createElement('div');
    under.setAttribute('data-frost-stage-under', '');
    under.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:${z};background:${color}`;
    top.before(under);
  }, color);

/**
 * The chat's account at the head of its menu over the transcript: the menu frost one sees through,
 * its card a plate of its own on it, its words read over what is under it.
 */
const frostAccount = (theme) =>
  checked(
    `popovers:frost-account${theme === 'light' ? '-light' : ''}`,
    `ref,open:limit,tabs:git=atlas+chat${theme === 'light' ? ',theme:light' : ''}`,
    async (page) => {
      await page.locator('[data-account-chip]').waitFor({ timeout: 20_000 });
      await pause(page, 300);
      await page.locator('[data-account-chip]').click();
      await page.locator('[data-overlay="menu"] [data-menu-card]').waitFor();
      await page.mouse.move(5, 500);
      await pause(page, 500);
      const plate = await plateOf(page);
      expectFrost('the account menu', plate);
      if (!(plate.card > 0 && plate.card < 1)) throw new Error(`its card's ground is ${plate.card} opaque`);
      expectReads('the account menu over the transcript', await wordsOver(page));
    },
  );

/**
 * The menu of a commit over the graph, its words read over the lanes as drawn; then over paper, black
 * and every lane's colour as wide as the window, the worst it can stand over.
 */
const frostReads = (theme) =>
  checked(
    `popovers:frost-reads${theme === 'light' ? '-light' : ''}`,
    `ref,open:working,tabs:git=atlas,column:changes${theme === 'light' ? ',theme:light' : ''}`,
    async (page, { shot }) => {
      await page.locator('[data-git-rows] [data-git-row]').nth(3).waitFor({ timeout: 20_000 });
      await pause(page, 500);
      await page.locator('[data-git-rows] [data-git-row]').nth(3).click({ button: 'right' });
      await page.locator('[data-overlay="menu"]').waitFor();
      await pause(page, 500);
      expectFrost('the menu of a commit', await plateOf(page));
      const found = [];
      const read = async (what, faint) => {
        const worst = await wordsOver(page);
        found.push(`${what} ${JSON.stringify(worst)}`);
        expectReads(`the menu of a commit over ${what}`, worst, faint);
      };
      try {
        await read('the graph', true);
        const lanes = await page.evaluate(() =>
          Array.from({ length: 10 }, (_, n) =>
            getComputedStyle(document.querySelector('[data-overlay="menu"]'))
              .getPropertyValue(`--lane-${n}`)
              .trim(),
          ),
        );
        for (const color of ['#ffffff', '#000000', ...lanes]) {
          await stage(page, color);
          await pause(page, 150);
          await read(color, false);
          if (color === '#ffffff')
            await shot(`popovers-frost-reads${theme === 'light' ? '-light' : ''}-paper`);
        }
      } finally {
        await stage(page, null);
        console.log(`ui-snapshot: ${theme} menu words, worst over: ${found.join('; ')}`);
      }
    },
  );

export const scenes = {
  'popovers:at-button': atButton,
  'popovers:frost-account': frostAccount('dark'),
  'popovers:frost-account-light': frostAccount('light'),
  'popovers:frost-reads': frostReads('dark'),
  'popovers:frost-reads-light': frostReads('light'),
  'popovers:dark': material('dark'),
  'popovers:light': material('light'),
  'popovers:motion': motion,
};
