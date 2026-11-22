// The terminal's look (docs/design/ui-sessions.md 2): true black, a 16-colour palette tuned
// to read on #000, Cascadia Mono first.

import type { ITerminalOptions, ITheme } from '@xterm/xterm';

export const TERMINAL_THEME: ITheme = {
  background: '#000000',
  foreground: '#d4d4d4',
  cursor: '#fafafa',
  cursorAccent: '#000000',
  selectionBackground: 'rgba(255, 255, 255, 0.2)',
  selectionInactiveBackground: 'rgba(255, 255, 255, 0.12)',
  scrollbarSliderBackground: 'rgba(255, 255, 255, 0.1)',
  scrollbarSliderHoverBackground: 'rgba(255, 255, 255, 0.2)',
  scrollbarSliderActiveBackground: 'rgba(255, 255, 255, 0.26)',
  // Normal colours are lifted so dark blue and black text stay legible on true black;
  // bright ones are a step lighter, never neon.
  black: '#3a3a3a',
  red: '#f0605a',
  green: '#5fc97a',
  yellow: '#e5b45a',
  blue: '#6a9ff2',
  magenta: '#c88cf0',
  cyan: '#4fc4d0',
  white: '#d4d4d4',
  brightBlack: '#7a7a7a',
  brightRed: '#ff8a80',
  brightGreen: '#8ee6a0',
  brightYellow: '#f5d08a',
  brightBlue: '#9cc1ff',
  brightMagenta: '#e0b3ff',
  brightCyan: '#86e3ea',
  brightWhite: '#fafafa',
};

export const TERMINAL_FONT = '"Cascadia Mono", "Geist Mono Variable", Consolas, monospace';

/** Lines kept above the screen (memory is bounded by this, brief 11). */
export const SCROLLBACK = 10_000;

export const TERMINAL_OPTIONS: ITerminalOptions = {
  theme: TERMINAL_THEME,
  fontFamily: TERMINAL_FONT,
  fontSize: 13,
  lineHeight: 1.2,
  scrollback: SCROLLBACK,
  cursorBlink: true,
  cursorStyle: 'bar',
  cursorInactiveStyle: 'outline',
  allowProposedApi: true,
  // ConPTY reflows on resize itself; tell xterm.js so it does not do it twice.
  windowsPty: { backend: 'conpty' },
  // Report-style features stay off (xterm.js default); the bundled ConPTY answers its own probes.
  macOptionIsMeta: false,
  rightClickSelectsWord: false,
  drawBoldTextInBrightColors: false,
  minimumContrastRatio: 1,
};

/** Inner padding of the terminal frame, in CSS pixels. */
export const TERMINAL_PADDING = 12;

/** Resizes are sent at most this often while the view is being resized. */
export const RESIZE_DEBOUNCE_MS = 50;

/** Approximate cell size of 13px Cascadia Mono at line height 1.2, before a view can measure. */
export const CELL_WIDTH = 7.8;
export const CELL_HEIGHT = 18;

/** Columns and rows that fit a box of `width` × `height` CSS pixels (padding included). */
export function sizeFor(width: number, height: number): { cols: number; rows: number } {
  const inner = (px: number) => Math.max(0, px - 2 * TERMINAL_PADDING);
  return {
    cols: Math.max(20, Math.floor(inner(width) / CELL_WIDTH)),
    rows: Math.max(6, Math.floor(inner(height) / CELL_HEIGHT)),
  };
}
