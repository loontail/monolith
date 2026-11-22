// DEV ONLY. Sample output for the sign-in console mock: a TUI-like frame and a link, so the
// console can be looked at without any CLI. It is generic sample text from a fake program
// and does not copy any vendor's screens.

const ESC = '\x1b[';
const sgr = (...codes: (number | string)[]) => `${ESC}${codes.join(';')}m`;
const reset = sgr(0);
const fg = (n: number) => sgr(38, 5, n);
const dim = sgr(2);
const bold = sgr(1);

/** Visible width for the frame padding (wide CJK and emoji count as two columns). */
function width(text: string): number {
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\x1b\[[0-9;]*m/g, '');
  let w = 0;
  for (const ch of plain) {
    const cp = ch.codePointAt(0) ?? 0;
    w +=
      cp >= 0x1100 &&
      (cp <= 0x115f ||
        (cp >= 0x2e80 && cp <= 0xa4cf) ||
        (cp >= 0xac00 && cp <= 0xd7a3) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe30 && cp <= 0xfe4f) ||
        (cp >= 0xff00 && cp <= 0xff60) ||
        (cp >= 0x1f300 && cp <= 0x1faff))
        ? 2
        : 1;
  }
  return w;
}

function box(lines: string[], inner: number, color = fg(244)): string[] {
  const top = `${color}╭${'─'.repeat(inner + 2)}╮${reset}`;
  const bottom = `${color}╰${'─'.repeat(inner + 2)}╯${reset}`;
  const body = lines.map(
    (l) => `${color}│${reset} ${l}${' '.repeat(Math.max(0, inner - width(l)))} ${color}│${reset}`,
  );
  return [top, ...body, bottom];
}

/** A fake sign-in screen for the login terminal mock (the real one is the CLI's own). */
export function loginScreen(): string {
  const out: string[] = [];
  out.push(
    ...box(
      [
        `${bold}fake-cli sign-in${reset} ${dim}(dev mock: nothing is signed in)${reset}`,
        '',
        'Select a sign-in method:',
        '',
        ` ${bold}>${reset} 1. Subscription account`,
        '   2. Console account (API usage billing)',
        '',
        `${dim}↑/↓ to select · Enter to confirm · Esc to go back${reset}`,
      ],
      60,
    ),
  );
  out.push('');
  out.push(`${dim}The browser opens at:${reset} https://example.com/oauth/authorize?code=dev-mock`);
  return `${ESC}2J${ESC}H${out.join('\r\n')}`;
}

export function encode(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
