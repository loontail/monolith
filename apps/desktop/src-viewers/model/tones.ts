// The colours of the 3D scene: the app's tokens (src/styles/tokens.css, which main.ts loads), read
// by the page for both themes and sent to the worker, which has no stylesheet. The scene's ground,
// grid and main lines are the theme's ground, line and strong line; a mesh without colours of its
// own, its edges and points, the axes X, Y and Z and the light are tokens of their own.

import type { Theme } from '../../src/lib/viewers/protocol';

/** The ground, the grid's lines and its middle ones of a theme, as CSS colours. */
export interface GroundTones {
  readonly back: string;
  readonly grid: string;
  readonly main: string;
}

export interface SceneTones {
  readonly dark: GroundTones;
  readonly light: GroundTones;
  /** X, Y, Z. */
  readonly axes: readonly [string, string, string];
  /** What a model without materials wears, and its lines and points. */
  readonly mesh: string;
  readonly meshLine: string;
  /** The light that falls on it. */
  readonly lamp: string;
}

/** What a material of ours wears that the model gave none: painted by the viewer in `SceneTones`. */
export type PlainTone = 'mesh' | 'line';

/**
 * The value of every token in `names` on an element of the theme, as the page computes it: the dark
 * one in the palette the page was given.
 */
function read(theme: Theme, names: readonly string[]): string[] {
  const probe = document.createElement('span');
  probe.dataset.theme = theme;
  const palette = document.documentElement.dataset.palette;
  if (palette) probe.dataset.palette = palette;
  probe.hidden = true;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const values = names.map((name) => style.getPropertyValue(`--${name}`).trim());
  probe.remove();
  return values;
}

/** The scene's colours, from the tokens the page has loaded. */
export function sceneTones(): SceneTones {
  const ground = (theme: Theme): GroundTones => {
    const [back, grid, main] = read(theme, ['ground', 'line', 'line-strong']) as [string, string, string];
    return { back, grid, main };
  };
  const [x, y, z, mesh, meshLine, lamp] = read('dark', [
    'axis-x',
    'axis-y',
    'axis-z',
    'mesh',
    'mesh-line',
    'model-light',
  ]) as [string, string, string, string, string, string];
  return { dark: ground('dark'), light: ground('light'), axes: [x, y, z], mesh, meshLine, lamp };
}
