// DEV ONLY. Sample terminal output for the dev mocks: colours, styles, wide characters,
// links and a TUI-like frame, so the terminal view can be looked at without any CLI. It is
// generic sample text from a fake program and does not copy any vendor's screens.

const ESC = '\x1b[';
const sgr = (...codes: (number | string)[]) => `${ESC}${codes.join(';')}m`;
const reset = sgr(0);
const fg = (n: number) => sgr(38, 5, n);
const rgb = (r: number, g: number, b: number) => sgr(38, 2, r, g, b);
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

/** A session screen: a banner frame, some tool output and a prompt box. */
export function sessionScreen(title: string): string {
  const out: string[] = [];
  out.push(
    ...box(
      [
        `${bold}◆ fake-cli${reset} ${dim}(dev mock, not a real CLI)${reset}`,
        '',
        `${dim}cwd:${reset} C:\\src\\dardanus`,
        `${dim}task:${reset} ${title}`,
      ],
      62,
    ),
  );
  out.push('');
  out.push(`${fg(245)}>${reset} Wire the PTY host into the session view`);
  out.push('');
  out.push(`${rgb(95, 201, 122)}▸${reset} ${bold}Read${reset}(crates/dardanus-pty/src/lib.rs)`);
  out.push(`  ${dim}└ Read 412 lines${reset}`);
  out.push(`${rgb(95, 201, 122)}▸${reset} ${bold}Bash${reset}(cargo test -p dardanus-pty)`);
  out.push(`  ${dim}└${reset} ${sgr(32)}test result: ok.${reset} 69 passed; 0 failed; finished in 4.21s`);
  out.push(`${rgb(106, 159, 242)}▸${reset} The session view now attaches to the terminal channel. Docs:`);
  out.push(`  https://example.com/docs/terminal-attach?view=session (a link: it opens through the dialog)`);
  out.push('');
  out.push(
    `  ${sgr(1)}bold${reset} ${sgr(3)}italic${reset} ${sgr(4)}underline${reset} ${sgr(9)}strike${reset} ${sgr(7)} inverse ${reset} ${dim}dim${reset}`,
  );
  const normal = [30, 31, 32, 33, 34, 35, 36, 37].map((c) => `${sgr(c)}██${reset}`).join('');
  const bright = [90, 91, 92, 93, 94, 95, 96, 97].map((c) => `${sgr(c)}██${reset}`).join('');
  out.push(`  ${normal}  ${dim}normal${reset}`);
  out.push(`  ${bright}  ${dim}bright${reset}`);
  let ramp = '  ';
  for (let i = 0; i < 48; i++) {
    const t = i / 47;
    ramp += `${rgb(Math.round(255 * t), Math.round(110 + 60 * Math.sin(t * Math.PI)), Math.round(255 * (1 - t)))}█`;
  }
  out.push(`${ramp}${reset}  ${dim}24-bit${reset}`);
  out.push(`  ${dim}wide:${reset} 你好，世界  ✅ 🚀  ${dim}combining:${reset} é ñ`);
  out.push('');
  out.push(...box([`${fg(245)}>${reset} ${sgr(7)} ${reset}`], 70, fg(240)));
  out.push(`  ${dim}type here: the mock echoes what you type${reset}`);
  return `${ESC}2J${ESC}H${out.join('\r\n')}`;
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

/** Many lines of coloured output (the flood scenario). */
export function floodChunk(index: number): string {
  const lines: string[] = [];
  for (let i = 0; i < 200; i++) {
    const n = index * 200 + i;
    lines.push(
      `${fg((n % 216) + 16)}${String(n).padStart(8, ' ')}${reset} ${dim}flood${reset} ${'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(2)}`,
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function encode(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
