// The glass: opaque islands on the window's frame, each with a rim lit along its top and a soft
// shadow on the frame, the tab on screen a plate on it, the frame's words a step stronger, menus and the
// floating panel the in-app acrylic (styles/tokens.css, theme.css). The frame is the app's own
// drawing (lib/frame.ts): nothing of the glass is the system's, so it is the same in an active
// window and an inactive one. Where the system asks for less transparency, the frost, the panes and
// the scrims stand opaque and nothing blurs (tokens.css). It is always drawn but under forced
// colours, where the system's own colours rule: `data-glass` on the root element, which AppShell
// keeps from the start, with the OS the window runs on (`data-os`: `currentOs()`), for what the
// glass draws otherwise on one of them.

import { currentOs } from './platform';

/** Whether the glass is drawn: always, but under forced colours. */
export const glassLook = (forced: boolean): boolean => !forced;

/** A root element the glass is kept on. */
export interface GlassFollow {
  /** Stops, and takes the glass away. */
  stop(): void;
}

/** Keeps `data-glass` on `root` while forced colours are off (`media`: `matchMedia`, or none), and
 * `data-os`. */
export function followGlass(
  root: HTMLElement,
  media: ((query: string) => MediaQueryList) | null = typeof window === 'undefined' ||
  typeof window.matchMedia !== 'function'
    ? null
    : window.matchMedia.bind(window),
): GlassFollow {
  const forced = media?.('(forced-colors: active)') ?? null;
  const apply = () => root.toggleAttribute('data-glass', glassLook(forced?.matches ?? false));
  forced?.addEventListener('change', apply);
  apply();
  root.setAttribute('data-os', currentOs());
  return {
    stop() {
      forced?.removeEventListener('change', apply);
      root.removeAttribute('data-glass');
      root.removeAttribute('data-os');
    },
  };
}
