// Scenes of what menus and popovers are drawn of and how they come and go (theme.css `frost-pop`,
// `pop-motion`), and of the chevrons that flip while what they open is open. Each material scene
// writes the project switcher, the composer's permission menu (its plate's chevron flipped) and the
// chat menu, in Dusk or Fog. The words' contrast on a menu over paper and over black is the gallery's
// frost probe (scripts/ui/design.mjs, the samples `data-frost-sample="…, menu"`).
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

export const scenes = {
  'popovers:at-button': atButton,
  'popovers:dark': material('dark'),
  'popovers:light': material('light'),
  'popovers:motion': motion,
};
