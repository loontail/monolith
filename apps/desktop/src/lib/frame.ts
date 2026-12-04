// The window's frame, drawn by the app itself (styles/tokens.css `--frame-*`, theme.css
// `surface-window`): its tone, a fine grain of fractal noise under soft light, and a faint glow of
// the colour of the project in view from the top left, strongest over the side bar and the title
// row and gone towards the far corner, with a wash from the top. Each project's window is told at a
// glance; with no project the glow is the stone's own, a light from the top left. In Dusk the glow is
// the colour's deep tone (its tile's edge), in Fog the light pastel its tile starts with
// (lib/identity.ts). Nothing of it is the system's: it is the same in an active window and an
// inactive one, whatever the system says of transparency. The frame's words keep 7:1 and its quiet
// ones 4.5:1 on its brightest spot in Dusk and its darkest in Fog, for every colour of the palette
// (palette.test.ts, "the drawn frame").

import { identityMark, paletteColor } from './identity';
import type { Theme } from './theme.svelte';

/** The glow of a project's colour by theme, #rrggbb; null for no project or a colour not of the palette. */
export function frameGlow(color: string | null): Readonly<Record<Theme, string>> | null {
  const known = color === null ? undefined : paletteColor(color);
  if (known === undefined) return null;
  const mark = identityMark(known);
  return { dark: mark.edge, light: mark.tile.light.from };
}

/**
 * Gives the frame under `root` the glow of the project in view (`color`), or the stone's own (null):
 * `--project-dark` and `--project-light` on it, which each theme's `--frame-glow` takes.
 */
export function tintFrame(root: HTMLElement, color: string | null): void {
  const glow = frameGlow(color);
  if (glow) {
    root.style.setProperty('--project-dark', glow.dark);
    root.style.setProperty('--project-light', glow.light);
  } else {
    root.style.removeProperty('--project-dark');
    root.style.removeProperty('--project-light');
  }
}
