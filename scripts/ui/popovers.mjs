// Scenes of what menus and popovers are drawn of and how they come and go, in each variant the lab
// still offers (apps/desktop/src/lib/dev/lab.svelte.ts: `popmat`, `popmotion`), and of the chevrons
// that flip while what they open is open. Each material scene writes the project switcher, the
// composer's permission menu (its plate's chevron flipped) and the chat menu, in Dusk or Fog.
//
//   node scripts/ui-snapshot.mjs --launch=build --scenario=popovers:* --out=<folder>

import { checked, mock, openChatMenu, openModeMenu, pause, press } from './lib.mjs';

/** The variants of an axis of the lab, as it sets them on <html>. */
const lab = (page, axis, variant) =>
  page.evaluate(([a, v]) => document.documentElement.setAttribute(`data-lab-${a}`, v), [axis, variant]);

const material = (theme, variant) =>
  mock(`demo,open:m1${theme === 'light' ? ',theme:light' : ''}`, async (page, { shot }) => {
    await lab(page, 'popmat', variant);
    await pause(page, 600);
    await page.locator('[data-side-bar] [data-side-row="project"]').click();
    await pause(page, 400);
    await shot(`popovers-${theme}-${variant}-switch`);
    await press(page, 'Escape');
    await openModeMenu(page);
    await shot(`popovers-${theme}-${variant}-mode`);
    await press(page, 'Escape');
    await pause(page);
    await openChatMenu(page);
  });

/** How the chat menu comes and goes in a variant of `popmotion`: its keyframes and their times. */
const motion = (variant) =>
  checked(`popovers:motion-${variant}`, 'demo,open:m1', async (page) => {
    await lab(page, 'popmotion', variant);
    await pause(page, 600);
    const seen = () =>
      page.evaluate(() => {
        const panel = [...document.querySelectorAll('[data-overlay="menu"]')].at(-1);
        if (!panel) return null;
        const style = getComputedStyle(panel);
        return {
          name: style.animationName,
          time: style.animationDuration,
          state: panel.dataset.state,
        };
      });
    await page.getByRole('button', { name: 'Chat menu' }).click();
    const opening = await seen();
    await pause(page);
    await press(page, 'Escape');
    const closing = await seen();
    const want = { a: 'pop-in', b: 'pop-in', c: 'pop-in', d: 'none' }[variant];
    if (opening?.name !== want) throw new Error(`opens with ${opening?.name}, not ${want}`);
    if (closing && closing.name !== 'pop-out') throw new Error(`goes with ${closing.name}, not pop-out`);
    await pause(page, 300);
    if ((await seen()) !== null) throw new Error('the menu stays once it went');
  });

/**
 * The words of a menu's frost over a page of paper and over black, in a variant of `popmat`: the
 * gallery's samples of it (`data-frost-sample="…, menu"`, as scripts/ui/design.mjs reads the
 * frost's) must keep 7:1 for the text and 4.5:1 for the muted words in both themes.
 */
const probe =
  (variant) =>
  async (page, { resize }) => {
    const url = new URL(page.url());
    url.hash = '';
    url.search = '?gallery';
    await page.goto(url.href, { waitUntil: 'load' });
    await page.locator('[data-gallery]').waitFor({ timeout: 30_000 });
    await lab(page, 'popmat', variant);
    await resize(1440, 900);
    await resize(1440, await page.evaluate(() => document.querySelector('[data-gallery]').scrollHeight));
    await pause(page, 600);
    const found = [];
    for (const sample of await page.locator('[data-frost-sample$="menu"]').all()) {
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
      console.log(
        `    ${variant}, ${result.what}: text ${result.fg.toFixed(2)}:1, muted ${result.muted.toFixed(2)}:1`,
      );
      if (result.fg < 7 || result.muted < 4.5) found.push(result.what);
    }
    // The capture after it, of the gallery's top alone.
    await resize(1440, 900);
    if (found.length === 0) return;
    process.exitCode = 1;
    console.log(`ui-snapshot: FAIL popovers:probe-${variant}: ${found.join('; ')}`);
  };

export const scenes = Object.fromEntries([
  ...['dark', 'light'].flatMap((theme) =>
    ['a', 'b', 'c', 'd'].map((v) => [`popovers:${theme}-${v}`, material(theme, v)]),
  ),
  ...['a', 'b', 'c', 'd'].map((v) => [`popovers:motion-${v}`, motion(v)]),
  ...['a', 'b', 'c', 'd'].map((v) => [`popovers:probe-${v}`, probe(v)]),
]);
