// @vitest-environment happy-dom
// A shell's output while the window is not shown (the tray, minimized): no frame comes, and the
// real xterm.js must still end up where a terminal that was shown ends up. Nothing is dropped,
// whatever the program prints: result lines before a flood of redraws, the cells of a full-screen
// program that changed once, its modes. A program that asks the terminal something is answered.

import { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BufferedTerminal, ACK_EVERY } from '$lib/runtime/terminal';
import { frameOrTimer, MAX_HIDDEN_BYTES, OutputBatcher, soon } from './batch';

const MIB = 1024 * 1024;
/** More than one piece. */
const FLOOD = MAX_HIDDEN_BYTES + MIB;
const enc = new TextEncoder();

function terminal(): Terminal {
  return new Terminal({ cols: 80, rows: 24, scrollback: 10_000, allowProposedApi: true });
}

/** The lines of the active buffer with something in them. */
function lines(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const out: string[] = [];
  for (let y = 0; y < buffer.length; y++) out.push(buffer.getLine(y)?.translateToString(true) ?? '');
  return out.filter((l) => l !== '');
}

const written = (term: Terminal, data: Uint8Array) => new Promise<void>((r) => term.write(data, r));

/** `text` as the chunks of one `bytes`-long run of updates. */
function* repeated(unit: (n: number) => string, bytes: number): Generator<Uint8Array> {
  let n = 0;
  for (let total = 0; total < bytes;) {
    let part = '';
    while (part.length < 64 * 1024) part += unit(n++);
    total += part.length;
    yield enc.encode(part);
  }
}

/** Feeds `chunks` through the product's batcher into a terminal that gets no frame. */
async function hidden(
  chunks: Iterable<Uint8Array>,
): Promise<{ term: Terminal; bytes: number; parsed: number }> {
  const term = terminal();
  let parsed = 0;
  const batcher = new OutputBatcher({
    write: (data, done) => term.write(data, done),
    frame: frameOrTimer,
    soon,
    hidden: () => true,
    parsed: (n) => (parsed += n),
  });
  let bytes = 0;
  for (const chunk of chunks) {
    batcher.push(chunk);
    bytes += chunk.byteLength;
  }
  await vi.waitFor(() => expect(parsed).toBe(bytes), { timeout: 30_000, interval: 20 });
  expect(batcher.pending).toBe(0);
  return { term, bytes, parsed };
}

async function shown(chunks: Iterable<Uint8Array>): Promise<Terminal> {
  const term = terminal();
  for (const chunk of chunks) await written(term, chunk);
  return term;
}

beforeEach(() => {
  // A hidden page: frames are asked for and never come.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('a shell in a window that is not shown', () => {
  it('keeps its result lines under a flood of redraws', async () => {
    function* program(): Generator<Uint8Array> {
      for (let i = 1; i <= 50; i++) yield enc.encode(`FAIL test ${i}\r\n`);
      // A spinner: one line, drawn over and over.
      yield* repeated((n) => `\r\x1b[2Kworking ${n} ${'.'.repeat(n % 60)}`, FLOOD);
    }
    const there = await hidden(program());
    const control = await shown(program());
    expect(there.bytes).toBeGreaterThan(MAX_HIDDEN_BYTES);
    expect(lines(there.term)).toEqual(lines(control));
    expect(lines(there.term).filter((l) => l.startsWith('FAIL test'))).toHaveLength(50);
  }, 60_000);

  it('shows a full-screen program as it is, not as it was', async () => {
    function* program(): Generator<Uint8Array> {
      yield enc.encode('\x1b[?1049h\x1b[?1000h\x1b[2J');
      for (let row = 2; row <= 20; row++) yield enc.encode(`\x1b[${row};1Hrow ${row} start`);
      // Each row changes once, then only the first one ticks.
      for (let row = 2; row <= 20; row++) yield enc.encode(`\x1b[${row};1Hrow ${row} CHANGED`);
      yield* repeated((n) => `\x1b[1;1Htick ${String(n).padStart(8, '0')}`, FLOOD);
      yield enc.encode('\x1b[?1000l');
    }
    const { term } = await hidden(program());
    const control = await shown(program());
    expect(lines(term)).toEqual(lines(control));
    expect(lines(term).filter((l) => l.includes('CHANGED'))).toHaveLength(19);
    expect(term.buffer.active.type).toBe('alternate');
    expect(term.modes.mouseTrackingMode).toBe('none');
  }, 60_000);

  it('answers a program that asks the terminal something', async () => {
    const term = terminal();
    const replies: string[] = [];
    term.onData((data) => replies.push(data));
    const batcher = new OutputBatcher({ write: (d, done) => term.write(d, done), frame: frameOrTimer, soon });
    batcher.push(enc.encode('ready\x1b[6n'));
    await vi.waitFor(() => expect(replies).toEqual(['\x1b[1;6R']), { timeout: 5_000 });
  });

  it('takes a flood in larger pieces, one after the other', async () => {
    const sizes: number[] = [];
    let running = 0;
    const batcher = new OutputBatcher({
      write: (data, done) => {
        expect(++running).toBe(1);
        sizes.push(data.byteLength);
        setTimeout(() => {
          running--;
          done();
        });
      },
      frame: frameOrTimer,
      soon,
      hidden: () => true,
    });
    for (let i = 0; i < 20; i++) batcher.push(new Uint8Array(MIB));
    await vi.waitFor(() => expect(sizes.reduce((a, b) => a + b, 0)).toBe(20 * MIB), { timeout: 5_000 });
    expect(Math.max(...sizes)).toBe(MAX_HIDDEN_BYTES);
  });
});

describe('what the view takes in is told to the core', () => {
  it('in parts, and for output nobody takes in too', () => {
    const acks: number[] = [];
    const io = { write: vi.fn(), resize: vi.fn(), close: vi.fn(), ack: (n: number) => acks.push(n) };
    const source = new BufferedTerminal(io);
    source.ack(ACK_EVERY - 1);
    expect(acks).toEqual([]);
    source.ack(1);
    expect(acks).toEqual([ACK_EVERY]);
    // No view: what is dropped counts as taken in, so a program never waits for nobody.
    for (let i = 0; i < 8; i++) source.push(new ArrayBuffer(MIB));
    expect(acks.reduce((a, b) => a + b, 0)).toBe(ACK_EVERY + 6 * MIB);
    source.close();
    source.ack(10 * MIB);
    expect(acks.reduce((a, b) => a + b, 0)).toBe(ACK_EVERY + 6 * MIB);
    expect(io.write).not.toHaveBeenCalled();
    // The sign-in console has no such thing.
    const console = new BufferedTerminal({ write: vi.fn(), resize: vi.fn(), close: vi.fn() });
    expect(() => console.ack(MIB)).not.toThrow();
  });
});
