// ANSI colours in the large-text and log viewer (W3-06b; ide §6, "Logs, huge text"): SGR
// sequences become runs of text with a colour and weight; every other escape sequence (cursor
// moves, OSC titles and links, …) is dropped, never interpreted. Other control and
// bidirectional characters show as tokens (BT-06). Output is plain data for spans.

import { token } from '$lib/cards/visibleText';

export interface AnsiRun {
  text: string;
  /** A CSS colour, or null for the default. */
  fg: string | null;
  bg: string | null;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
}

/** The 16 base colours (a dark-theme palette close to the terminal panel's). */
export const PALETTE: readonly string[] = [
  '#3b3b3b',
  '#f14c4c',
  '#23d18b',
  '#f5f543',
  '#3b8eea',
  '#d670d6',
  '#29b8db',
  '#cccccc',
  '#808080',
  '#ff6b6b',
  '#4ce0a6',
  '#ffff80',
  '#6cb0ff',
  '#f08cf0',
  '#5fd7ff',
  '#ffffff',
];

/** The colour of xterm's 256-colour index `n`. */
export function color256(n: number): string | null {
  if (!Number.isInteger(n) || n < 0 || n > 255) return null;
  if (n < 16) return PALETTE[n] ?? null;
  if (n < 232) {
    const i = n - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `rgb(${level(Math.floor(i / 36))}, ${level(Math.floor(i / 6) % 6)}, ${level(i % 6)})`;
  }
  const g = 8 + (n - 232) * 10;
  return `rgb(${g}, ${g}, ${g})`;
}

interface Style {
  fg: string | null;
  bg: string | null;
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
    else if (p >= 30 && p <= 37) style.fg = PALETTE[p - 30] ?? null;
    else if (p >= 90 && p <= 97) style.fg = PALETTE[p - 90 + 8] ?? null;
    else if (p >= 40 && p <= 47) style.bg = PALETTE[p - 40] ?? null;
    else if (p >= 100 && p <= 107) style.bg = PALETTE[p - 100 + 8] ?? null;
    else if (p === 39) style.fg = null;
    else if (p === 49) style.bg = null;
    else if (p === 38 || p === 48) {
      const mode = params[i + 1];
      let value: string | null = null;
      if (mode === 5) {
        value = color256(params[i + 2] ?? -1);
        i += 2;
      } else if (mode === 2) {
        const [r, g, b] = [params[i + 2], params[i + 3], params[i + 4]].map((v) =>
          Math.min(255, Math.max(0, v ?? 0)),
        );
        value = `rgb(${r}, ${g}, ${b})`;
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
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000a-\u001a\u001c-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/gu;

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

/** Whether a line holds any escape sequence (a plain line skips the parser). */
export function hasEscapes(line: string): boolean {
  return line.includes('\u001b');
}
