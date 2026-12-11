// Two kinds of text xterm.js 6.0.0 draws too pale in its DOM renderer, where the minimum contrast
// is asked for cell by cell (DomRendererRowFactory):
//
// - Inverse text without a ground of its own (status lines, the selected row of a list, a shell's
//   own selection). Its ink should be the terminal's ground; the contrast is asked for the
//   foreground instead, which is the ground then: 1:1, and a grey of no palette takes its place.
// - Dim text. It is drawn at half opacity and has to keep half the contrast only, 2.25:1.
//
// The renderer has no setting for either, so its one function is wrapped. xterm.js is pinned to an
// exact version, and `contrast.test.ts` looks at what the real renderer draws: an update that moves
// the function fails there. Where it is not found, the text is as xterm.js draws it.

import type { Terminal } from '@xterm/xterm';
import { blackOrWhite, dimmed, type Rgb } from '@monolith/design-system/palette';

/** A colour inside xterm.js. */
interface Color {
  readonly css: string;
  readonly rgba: number;
}
interface Cell {
  isInverse(): number;
  isDim(): number;
  getCode(): number;
}
interface RowFactory {
  readonly _themeService: { readonly colors: { readonly foreground: Color; readonly background: Color } };
  /** Sets an adjusted ink on the cell's element; false leaves the ink to the classes. */
  _applyMinimumContrast(
    element: HTMLElement,
    ground: Color,
    ink: Color,
    cell: Cell,
    groundOver: Color | undefined,
    inkOver: Color | undefined,
  ): boolean;
}
interface Internals {
  readonly _core?: {
    readonly _renderService?: {
      readonly _renderer?: { readonly value?: { readonly _rowFactory?: RowFactory } };
    };
  };
}

const rgbOf = ({ rgba }: Color): Rgb => [(rgba >>> 24) & 0xff, (rgba >>> 16) & 0xff, (rgba >>> 8) & 0xff];

/** Boxes, blocks and powerline shapes are drawings: their colour stays, as xterm.js has it. */
const isShape = (code: number): boolean =>
  (code >= 0x2500 && code <= 0x259f) || (code >= 0xe0a4 && code <= 0xe0d6);

/** Puts both right in a terminal that is open. */
export function fixContrast(term: Terminal): void {
  const factory = (term as unknown as Internals)._core?._renderService?._renderer?.value?._rowFactory;
  const own = factory?._applyMinimumContrast;
  const theme = factory?._themeService;
  if (!factory || !own || !theme) return;
  factory._applyMinimumContrast = (element, ground, ink, cell, groundOver, inkOver) => {
    const { foreground, background } = theme.colors;
    const asked = cell.isInverse() && ink === foreground ? background : ink;
    if (!cell.isDim() || isShape(cell.getCode()))
      return own.call(factory, element, ground, asked, cell, groundOver, inkOver);
    const on = rgbOf(groundOver ?? ground);
    const end = ground === background ? rgbOf(foreground) : blackOrWhite(on);
    element.style.color = dimmed(rgbOf(inkOver ?? asked), on, end);
    return true;
  };
}
