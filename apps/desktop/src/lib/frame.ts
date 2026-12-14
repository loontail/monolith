// The window's frame, drawn by the app itself (styles/tokens.css `--frame-*`, theme.css
// `surface-window`): its tone, a fine grain of fractal noise under soft light, the light of the
// project in view from the top left, strongest over the side bar and the title row and gone towards
// the far corner, with a wash from the top, and a warm counter-light from the bottom right. Every pane
// on it is frost the drawing glows through (`--pane-paint`). Each project's window is told at a
// glance; with no project the light is the stone's own. The light is the hue of the project's colour
// (its tile's deep edge, lib/identity.ts) at one lightness in each theme, its chroma capped, so a
// saturated colour glows no stronger than a quiet one. Nothing of it is the system's: it is the same
// in an active window and an inactive one, whatever the system says of transparency. The frame's
// words keep 7:1 and its quiet ones 4.5:1 on its brightest spot in Dusk and its darkest in Fog, for
// every colour of the palette (palette.test.ts, "the drawn frame").

import { identityMark, paletteColor } from '@monolith/design-system/identity';
import { fromOklch, parseHex, toHex, toOklch } from '@monolith/design-system/palette';
import type { Theme } from '@monolith/design-system/theme';

/** The light's lightness and the most chroma it keeps, in OKLCH, by theme. */
export const FRAME_LIGHT: Readonly<Record<Theme, { lightness: number; chroma: number }>> = {
  dark: { lightness: 0.48, chroma: 0.09 },
  light: { lightness: 0.93, chroma: 0.05 },
};

/** The light of a project's colour by theme, #rrggbb; null for no project or a colour not of the palette. */
export function frameGlow(color: string | null): Readonly<Record<Theme, string>> | null {
  const known = color === null ? undefined : paletteColor(color);
  if (known === undefined) return null;
  const edge = parseHex(identityMark(known).edge);
  if (!edge) return null;
  const [, chroma, hue] = toOklch(edge);
  const at = (theme: Theme) =>
    toHex(fromOklch(FRAME_LIGHT[theme].lightness, Math.min(chroma, FRAME_LIGHT[theme].chroma), hue));
  return { dark: at('dark'), light: at('light') };
}

/**
 * Gives the frame under `root` the light of the project in view (`color`), or the stone's own (null):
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
