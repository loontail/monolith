// The terminal's look: the theme's side surface, its text colour and 16 colours, the code font and
// text size (`lib/palette.ts`). A change of the look
// reaches open terminals (./controller.ts).

import type { ITerminalOptions } from '@xterm/xterm';
import { codeMetrics, terminalTheme } from '$lib/palette';
import { codeFamily, lookNow } from '$lib/theme.svelte';
import { TERMINAL_LEADING } from '$lib/typography';

/** Lines kept above the screen (memory is bounded by this). */
export const SCROLLBACK = 10_000;

/** What follows the app's look. */
export function terminalLook(): Required<Pick<ITerminalOptions, 'theme' | 'fontFamily' | 'fontSize'>> {
  const { theme, textSize, codeFont } = lookNow();
  return {
    theme: terminalTheme(theme),
    fontFamily: codeFamily(codeFont),
    fontSize: codeMetrics(textSize).fontSize,
  };
}

export const TERMINAL_OPTIONS: ITerminalOptions = {
  lineHeight: TERMINAL_LEADING,
  scrollback: SCROLLBACK,
  cursorBlink: true,
  cursorStyle: 'block',
  cursorInactiveStyle: 'outline',
  allowProposedApi: true,
  // ConPTY reflows on resize itself; tell xterm.js so it does not do it twice.
  windowsPty: { backend: 'conpty' },
  // Report-style features stay off (xterm.js default); the bundled ConPTY answers its own probes.
  macOptionIsMeta: false,
  rightClickSelectsWord: false,
  drawBoldTextInBrightColors: false,
  // xterm's own scroll bar: 8 px, which the fit leaves out of the text (styles/editor.css).
  overviewRuler: { width: 8 },
  // Text a program draws in a colour too close to its ground is moved until it reads.
  minimumContrastRatio: 4.5,
};

/** What a frame keeps clear around the text, both sides together, in CSS pixels (styles/editor.css). */
export interface Inset {
  x: number;
  y: number;
}
export const CONSOLE_INSET: Inset = { x: 24, y: 24 };
/**
 * The panel: 16 px on each side of the text. `.xterm`'s padding (styles/editor.css) is 16 on the
 * left, so the prompt stands under the first tab's name, and 8 on the right beside the 8 px scroll bar.
 */
export const PANEL_INSET: Inset = { x: 32, y: 0 };

/** Resizes are sent at most this often while the view is being resized. */
export const RESIZE_DEBOUNCE_MS = 50;

/** Approximate cell of Geist Mono at line height 1.2, before a view can measure. */
export function cellSize(): { width: number; height: number } {
  const { fontSize } = codeMetrics(lookNow().textSize);
  return { width: fontSize * 0.6, height: fontSize * 1.65 };
}

/** Columns and rows that fit a box of `width` × `height` CSS pixels. */
export function sizeFor(
  width: number,
  height: number,
  inset: Inset = CONSOLE_INSET,
): { cols: number; rows: number } {
  const cell = cellSize();
  return {
    cols: Math.max(20, Math.floor((width - inset.x) / cell.width)),
    rows: Math.max(6, Math.floor((height - inset.y) / cell.height)),
  };
}
