// The terminal's look: the app's side surface, its text colour and 16 colours, the code font and
// text size (docs/design/redesign/design-system.md 2.3, `lib/palette.ts`). A change of the look
// reaches open terminals (./controller.ts).

import type { ISearchOptions } from '@xterm/addon-search';
import type { ITerminalOptions } from '@xterm/xterm';
import { codeMetrics, terminalFindTheme, terminalSearch, terminalTheme } from '$lib/palette';
import { codeFamily, lookNow } from '$lib/theme.svelte';

/** Lines kept above the screen (memory is bounded by this, brief 11). */
export const SCROLLBACK = 10_000;

/** What follows the app's look; `finding` while find is open. */
export function terminalLook(finding = false): Pick<ITerminalOptions, 'theme' | 'fontFamily' | 'fontSize'> {
  const { theme, textSize, codeFont } = lookNow();
  return {
    theme: finding ? terminalFindTheme(theme) : terminalTheme(theme),
    fontFamily: codeFamily(codeFont),
    fontSize: codeMetrics(textSize).fontSize,
  };
}

/** Find in the scrollback, in the app's colours. */
export const findOptions = (): ISearchOptions => ({ decorations: terminalSearch(lookNow().theme) });

export const TERMINAL_OPTIONS: ITerminalOptions = {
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
  // The app's scroll bar is 8 px wide (styles/editor.css); find's matches are marked on it.
  overviewRuler: { width: 8 },
  // Text a program draws in a colour too close to its ground is moved until it reads.
  minimumContrastRatio: 4.5,
};

/** Inner padding of the terminal frame, in CSS pixels. */
export const TERMINAL_PADDING = 12;

/** Resizes are sent at most this often while the view is being resized. */
export const RESIZE_DEBOUNCE_MS = 50;

/** Approximate cell of Geist Mono at line height 1.2, before a view can measure. */
export function cellSize(): { width: number; height: number } {
  const { fontSize } = codeMetrics(lookNow().textSize);
  return { width: fontSize * 0.6, height: fontSize * 1.65 };
}

/** Columns and rows that fit a box of `width` × `height` CSS pixels (padding included). */
export function sizeFor(width: number, height: number): { cols: number; rows: number } {
  const inner = (px: number) => Math.max(0, px - 2 * TERMINAL_PADDING);
  const cell = cellSize();
  return {
    cols: Math.max(20, Math.floor(inner(width) / cell.width)),
    rows: Math.max(6, Math.floor(inner(height) / cell.height)),
  };
}
