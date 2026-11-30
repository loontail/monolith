// Scenes of Black's palettes (Settings › Appearance, tokens.css `data-palette`): the window over
// the Git tab and its graph, a chat with its composer and the Bypass plate, in each palette and in
// Fog beside them. What each palette's pairs must reach is palette.test.ts's; these are to look at.

import { checked, mock, pause, same } from './lib.mjs';

const PALETTES = ['zinc', 'ember', 'midnight', 'dusk', 'pine', 'indigo', 'contrast'];
/** Each palette's flag, and Fog's. */
const LOOKS = [...PALETTES.map((palette) => [palette, `palette:${palette}`]), ['fog', 'theme:light']];

/** The Git tab: refs, the graph's lanes and pills, the commit's files. */
const git = (look) =>
  mock(`ref,open:working,tabs:git=atlas,${look}`, async (page) => {
    await page.locator('[data-git-tab]').waitFor({ timeout: 10_000 });
    await pause(page, 900);
  });

/** A chat in Bypass: its composer's edge, the plates under it and the shield of the Bypass one. */
const chat = (look) => mock(`worktree,bypass,open:mw1,${look}`, (page) => pause(page, 900));

export const scenes = {
  ...Object.fromEntries(LOOKS.map(([name, look]) => [`palette-git-${name}`, git(look)])),
  ...Object.fromEntries(LOOKS.map(([name, look]) => [`palette-chat-${name}`, chat(look)])),
  // The window takes the palette the setting holds, its ground too.
  'palette-applies': checked('palette-applies', 'ref,open:working,palette:midnight', async (page) => {
    await pause(page, 600);
    const look = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      palette: document.documentElement.dataset.palette,
      ground: getComputedStyle(document.documentElement).getPropertyValue('--ground').trim(),
    }));
    same('Midnight', look, { theme: 'dark', palette: 'midnight', ground: '#0f1524' });
  }),
};
