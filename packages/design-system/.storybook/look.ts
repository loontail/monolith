// The toolbar's look on the page, as the window puts it on its root: the theme (Dusk, Fog), the text
// size, the glass (always, but under forced colours) and the OS the window runs on, which the app's
// components ask (`isMac`) and the stylesheet reads (`data-os`).

import { useOs, type Os } from '$lib/platform';
import { applyLook, DEFAULT_CODE_FONT, type TextSize, type Theme } from '../src/base/theme.svelte';

/** The toolbar's globals. */
export interface LookGlobals {
  theme?: Theme;
  textSize?: TextSize;
  os?: Exclude<Os, 'linux'>;
}

/** The look a story is drawn in: the toolbar's, or what the story's `globals` pin. */
export function putLook(globals: LookGlobals, root: HTMLElement = document.documentElement): void {
  applyLook(
    root,
    { theme: globals.theme ?? 'dark', textSize: globals.textSize ?? 'normal', codeFont: DEFAULT_CODE_FONT },
    true,
  );
  const os = globals.os ?? 'windows';
  useOs(os);
  root.setAttribute('data-os', os);
  const forced = typeof matchMedia === 'function' && matchMedia('(forced-colors: active)').matches;
  root.toggleAttribute('data-glass', !forced);
}
