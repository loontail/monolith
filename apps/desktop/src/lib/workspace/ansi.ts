// ANSI colours in the large-text and log viewer: SGR
// sequences become runs of text with a colour and weight (the theme gives the colour its value); every other escape sequence (cursor
// moves, OSC titles and links, …) is dropped, never interpreted. Other control and
// bidirectional characters show as tokens. Output is plain data for spans.

import { token } from '@monolith/design-system/visibleText';
import {
  ANSI,
  blackOrWhite,
  contrast,
  dimmed,
  parseHex,
  readable,
  TOKENS,
  toHex,
  type Rgb,
} from '@monolith/design-system/palette';
import type { Theme } from '@monolith/design-system/theme';

/** A colour a program asked for: one of the 16 by number (the theme decides), or its own. */
export type AnsiColor = number | Rgb;

export interface AnsiRun {
  text: string;
  /** Null for the default. */
  fg: AnsiColor | null;
  bg: AnsiColor | null;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
}

/** The colour of xterm's 256-colour index `n`. */
export function color256(n: number): AnsiColor | null {
  if (!Number.isInteger(n) || n < 0 || n > 255) return null;
  if (n < 16) return n;
  if (n < 232) {
    const i = n - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return [level(Math.floor(i / 36)), level(Math.floor(i / 6) % 6), level(i % 6)];
  }
  const g = 8 + (n - 232) * 10;
  return [g, g, g];
}

interface Style {
  fg: AnsiColor | null;
  bg: AnsiColor | null;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
}

const plainStyle = (): Style => ({
  fg: null,
  bg: null,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
});

function applySgr(style: Style, params: number[]): void {
  if (params.length === 0) params = [0];
  for (let i = 0; i < params.length; i++) {
    const p = params[i] ?? 0;
    if (p === 0) Object.assign(style, plainStyle());
    else if (p === 1) style.bold = true;
    else if (p === 2) style.dim = true;
    else if (p === 3) style.italic = true;
    else if (p === 4) style.underline = true;
    else if (p === 22) style.bold = style.dim = false;
    else if (p === 23) style.italic = false;
    else if (p === 24) style.underline = false;
    else if (p >= 30 && p <= 37) style.fg = p - 30;
    else if (p >= 90 && p <= 97) style.fg = p - 90 + 8;
    else if (p >= 40 && p <= 47) style.bg = p - 40;
    else if (p >= 100 && p <= 107) style.bg = p - 100 + 8;
    else if (p === 39) style.fg = null;
    else if (p === 49) style.bg = null;
    else if (p === 38 || p === 48) {
      const mode = params[i + 1];
      let value: AnsiColor | null = null;
      if (mode === 5) {
        value = color256(params[i + 2] ?? -1);
        i += 2;
      } else if (mode === 2) {
        const part = (at: number) => Math.min(255, Math.max(0, params[at] ?? 0));
        value = [part(i + 2), part(i + 3), part(i + 4)];
        i += 4;
      }
      if (p === 38) style.fg = value;
      else style.bg = value;
    }
  }
}

// eslint-disable-next-line no-control-regex
const SEQUENCE = /\u001b\[([0-9;:]*)([@-~])|\u001b\][\s\S]*?(?:\u0007|\u001b\\|$)|\u001b[@-Z\\-_]|\u001b/gu;
/** C0 controls but tab, DEL, C1, and the bidirectional controls. */
const CONTROLS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000a-\u001a\u001c-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

function visible(text: string): string {
  // A carriage return inside a line (progress bars) keeps what was written last.
  const last = text.includes('\r')
    ? (text
        .split('\r')
        .filter((s) => s !== '')
        .pop() ?? '')
    : text;
  return last.replace(CONTROLS, (ch) => token(ch.codePointAt(0) ?? 0));
}

/**
 * One line of output as styled runs. `carry` is the style left from the previous line (SGR
 * state crosses lines in logs); it is updated in place.
 */
export function ansiLine(line: string, carry: Style = plainStyle()): AnsiRun[] {
  const runs: AnsiRun[] = [];
  let at = 0;
  const push = (text: string) => {
    const shown = visible(text);
    if (!shown) return;
    const last = runs.at(-1);
    if (
      last &&
      last.fg === carry.fg &&
      last.bg === carry.bg &&
      last.bold === carry.bold &&
      last.dim === carry.dim &&
      last.italic === carry.italic &&
      last.underline === carry.underline
    )
      last.text += shown;
    else runs.push({ text: shown, ...carry });
  };
  for (const m of line.matchAll(SEQUENCE)) {
    push(line.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[2] === 'm') {
      const params = (m[1] ?? '')
        .split(/[;:]/u)
        .filter((s, i, all) => s !== '' || all.length === 1)
        .map((s) => (s === '' ? 0 : Number(s)));
      applySgr(
        carry,
        params.filter((n) => Number.isFinite(n)),
      );
    }
  }
  push(line.slice(at));
  return runs;
}

/** A fresh style for the first line of a read. */
export function ansiStart(): Style {
  return plainStyle();
}

const rgbOf = (hex: string): Rgb => parseHex(hex) ?? [0, 0, 0];
/**
 * The surface that leaves a log's text the least contrast in each theme (Dusk's card, Fog's
 * side): what reads there reads everywhere.
 */
const GROUND = Object.fromEntries(
  Object.entries(TOKENS).map(([theme, t]) => {
    const ink = rgbOf(t.fg);
    const surfaces = [t.ground, t.side, t.card].map(rgbOf);
    return [theme, surfaces.reduce((a, b) => (contrast(ink, b) < contrast(ink, a) ? b : a))];
  }),
) as Readonly<Record<Theme, Rgb>>;

/** A run's colours for the styles of its element; null keeps the text's own. */
export interface AnsiInk {
  color: string | null;
  background: string | null;
}
const PLAIN: AnsiInk = { color: null, background: null };

/**
 * How a run is drawn in a theme. The 16 colours are tokens; every other text colour, and any
 * text on a colour of its own, is moved towards the readable end until it has 4.5:1. Dim text
 * steps back as far as that allows.
 */
export function ansiInk(run: Pick<AnsiRun, 'fg' | 'bg' | 'dim'>, theme: Theme): AnsiInk {
  if (run.fg === null && run.bg === null)
    return run.dim ? { color: 'var(--fg-faint)', background: null } : PLAIN;
  const ink = rgbOf(TOKENS[theme].fg);
  const value = (color: AnsiColor): Rgb =>
    typeof color === 'number' ? rgbOf(ANSI[theme][color] ?? TOKENS[theme].fg) : color;
  const back = run.bg === null ? GROUND[theme] : value(run.bg);
  const asked = run.fg === null ? ink : value(run.fg);
  const background =
    run.bg === null ? null : typeof run.bg === 'number' ? `var(--ansi-${run.bg})` : toHex(run.bg);
  if (!run.dim && run.bg === null && typeof run.fg === 'number' && contrast(asked, back) >= 4.5)
    return { color: `var(--ansi-${run.fg})`, background };
  const end = run.bg === null ? ink : blackOrWhite(back);
  return { color: run.dim ? dimmed(asked, back, end) : readable(asked, back, end), background };
}

/** Whether a line holds any escape sequence (a plain line skips the parser). */
export function hasEscapes(line: string): boolean {
  return line.includes('\u001b');
}
