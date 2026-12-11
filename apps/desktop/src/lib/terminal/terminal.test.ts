import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BufferedTerminal,
  chunkText,
  MAX_COLS,
  MAX_ROWS,
  MAX_WRITE_BYTES,
  PENDING_LIMIT,
} from '$lib/runtime/terminal';
import { terminalTheme } from '$lib/terminal/theme';
import { KeymapStore } from '$lib/stores/keymap.svelte';
import { useOs } from '$lib/platform';
import { applyLook, codeFamily, type LookSettings } from '@monolith/design-system/theme';
import { frameOrTimer, MAX_FRAME_BYTES, MAX_HIDDEN_BYTES, OutputBatcher } from './batch';
import { contextMenuAction, terminalKeyAction, xtermHandlesKey, type TerminalKeyLike } from './keys';
import { findLinks } from './links';
import { PANEL_INSET, sizeFor, terminalLook } from './theme';

const key = (init: Partial<TerminalKeyLike>): TerminalKeyLike => ({
  type: 'keydown',
  key: '',
  code: '',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init,
});

const keymap = new KeymapStore({ read: async () => null, write: async () => true, hand: () => {} });
/** What the panel asks: one of the app's actions has the chord in a terminal. */
const bound = (e: TerminalKeyLike) => keymap.match(e, { terminal: true, modal: false, chat: false }) !== null;
const action = (e: TerminalKeyLike, selection = false) => terminalKeyAction(e, selection, bound);

describe('terminal keys', () => {
  it('Ctrl+C copies a selection and otherwise sends ^C', () => {
    expect(action(key({ key: 'c', code: 'KeyC', ctrlKey: true }), true)).toBe('copy');
    expect(action(key({ key: 'c', code: 'KeyC', ctrlKey: true }))).toBe('pty');
    // Any layout: the physical key decides.
    expect(action(key({ key: 'с', code: 'KeyC', ctrlKey: true }), true)).toBe('copy');
  });

  it('pastes with Ctrl+V, Ctrl+Shift+V and Shift+Insert', () => {
    expect(action(key({ code: 'KeyV', ctrlKey: true }))).toBe('paste');
    expect(action(key({ code: 'KeyV', ctrlKey: true, shiftKey: true }))).toBe('paste');
    expect(action(key({ code: 'Insert', shiftKey: true }))).toBe('paste');
    expect(action(key({ code: 'KeyC', ctrlKey: true, shiftKey: true }))).toBe('copy');
  });

  it('leaves only the bound Ctrl+Shift chords, Ctrl+` and the tab switchers to the window', () => {
    expect(action(key({ code: 'KeyP', ctrlKey: true, shiftKey: true }))).toBe('app');
    expect(action(key({ code: 'KeyN', ctrlKey: true, shiftKey: true }))).toBe('app');
    // Claude Code's own keys stay in the terminal.
    for (const code of ['KeyK', 'KeyW', 'KeyY', 'KeyJ', 'KeyB', 'Comma', 'KeyF', 'KeyR'])
      expect(action(key({ code, ctrlKey: true })), code).toBe('pty');
    expect(action(key({ key: 'Escape', code: 'Escape' }))).toBe('pty');
    expect(action(key({ key: 'Tab', code: 'Tab', shiftKey: true }))).toBe('pty');
    expect(action(key({ key: 'a', code: 'KeyA' }))).toBe('pty');
    expect(action(key({ code: 'Backquote', ctrlKey: true }))).toBe('app');
    expect(action(key({ code: 'Tab', ctrlKey: true }))).toBe('app');
    expect(action(key({ code: 'PageUp', ctrlKey: true }))).toBe('app');
    // A chord no action has goes to the program, like every key of a terminal without the app's.
    expect(action(key({ code: 'KeyU', ctrlKey: true, shiftKey: true }))).toBe('pty');
    const none = () => false;
    expect(terminalKeyAction(key({ code: 'KeyP', ctrlKey: true, shiftKey: true }), false, none)).toBe('pty');
    expect(terminalKeyAction(key({ code: 'Backquote', ctrlKey: true }), false, none)).toBe('pty');
    // Nothing bound takes Copy and Paste from a terminal.
    const all = () => true;
    expect(terminalKeyAction(key({ code: 'KeyC', ctrlKey: true, shiftKey: true }), false, all)).toBe('copy');
    expect(terminalKeyAction(key({ code: 'KeyV', ctrlKey: true, shiftKey: true }), false, all)).toBe('paste');
    expect(terminalKeyAction(key({ code: 'KeyC', ctrlKey: true }), false, all)).toBe('pty');
  });

  it('tells xterm.js to handle only PTY keys', () => {
    expect(xtermHandlesKey('pty')).toBe(true);
    expect(xtermHandlesKey('copy')).toBe(false);
    expect(xtermHandlesKey('paste')).toBe(false);
    expect(xtermHandlesKey('app')).toBe(false);
  });

  it('right-click copies a selection, else pastes', () => {
    expect(contextMenuAction(true)).toBe('copy');
    expect(contextMenuAction(false)).toBe('paste');
  });
});

describe('terminal keys on macOS', () => {
  afterEach(() => useOs(null));

  it('⌘C copies a selection, ⌘V pastes, and Control is the program’s', () => {
    useOs('macos');
    expect(action(key({ code: 'KeyC', metaKey: true }), true)).toBe('copy');
    expect(action(key({ code: 'KeyC', metaKey: true }))).toBe('app');
    expect(action(key({ code: 'KeyV', metaKey: true }))).toBe('paste');
    expect(action(key({ code: 'KeyV', metaKey: true, shiftKey: true }))).toBe('paste');
    // ⌃C is ^C, with a selection too; ⌃V and ⌃⇧C are the program's.
    expect(action(key({ code: 'KeyC', ctrlKey: true }), true)).toBe('pty');
    expect(action(key({ code: 'KeyV', ctrlKey: true }))).toBe('pty');
    expect(action(key({ code: 'KeyC', ctrlKey: true, shiftKey: true }))).toBe('pty');
    expect(action(key({ code: 'Insert', shiftKey: true }))).toBe('paste');
  });

  it('never gives ⌘ to the program, and leaves ⌃` and the tab switchers to the window when bound', () => {
    useOs('macos');
    for (const code of ['KeyK', 'KeyP', 'KeyW', 'KeyU', 'Comma'])
      expect(action(key({ code, metaKey: true })), code).toBe('app');
    expect(action(key({ code: 'KeyB', metaKey: true, altKey: true }))).toBe('app');
    // Claude Code's own keys (⌃K, ⌃R, ⌃J) stay in the terminal.
    for (const code of ['KeyK', 'KeyR', 'KeyJ', 'KeyW'])
      expect(action(key({ code, ctrlKey: true })), code).toBe('pty');
    expect(action(key({ code: 'Backquote', ctrlKey: true }))).toBe('app');
    expect(action(key({ code: 'Tab', ctrlKey: true }))).toBe('app');
    expect(action(key({ code: 'Tab', ctrlKey: true, shiftKey: true }))).toBe('app');
    expect(terminalKeyAction(key({ code: 'Backquote', ctrlKey: true }), false, () => false)).toBe('pty');
    // Option is the program's (Meta, or a character of the layout).
    expect(action(key({ code: 'KeyB', altKey: true }))).toBe('pty');
  });
});

describe('OutputBatcher', () => {
  /** A batcher whose frames, next tasks and parsed pieces the test drives. */
  function batch(options: { hidden?: () => boolean } = {}) {
    const writes: Uint8Array[] = [];
    const frames: (() => void)[] = [];
    const tasks: (() => void)[] = [];
    const dones: (() => void)[] = [];
    let parsed = 0;
    const batcher = new OutputBatcher({
      write: (data, done) => {
        writes.push(data);
        dones.push(done);
      },
      frame: (run) => frames.push(run),
      soon: (run) => tasks.push(run),
      parsed: (n) => (parsed += n),
      ...options,
    });
    return {
      batcher,
      writes,
      frames,
      tasks,
      dones,
      frame: () => frames.shift()?.(),
      task: () => tasks.shift()?.(),
      done: () => dones.shift()?.(),
      parsed: () => parsed,
    };
  }

  it('joins the chunks of one frame into a single write', () => {
    const b = batch();
    b.batcher.push(new Uint8Array([1, 2]).buffer);
    b.batcher.push(new Uint8Array([3]).buffer);
    b.batcher.push(new Uint8Array([]).buffer);
    expect(b.frames).toHaveLength(1);
    expect(b.writes).toHaveLength(0);
    b.frame();
    expect(b.writes).toEqual([new Uint8Array([1, 2, 3])]);
    expect(b.batcher.pending).toBe(0);
    // Parsed, with nothing more to do: the next output waits for a frame again.
    b.done();
    expect([b.frames.length, b.tasks.length, b.parsed()]).toEqual([0, 0, 3]);
    b.batcher.push(new Uint8Array([4]));
    expect(b.frames).toHaveLength(1);
  });

  it('hands a flood over in pieces, in order, the next when the one before is parsed', () => {
    const b = batch();
    const half = new Uint8Array(MAX_FRAME_BYTES / 2 + 1);
    half[0] = 7;
    b.batcher.push(half);
    b.batcher.push(new Uint8Array(MAX_FRAME_BYTES / 2 + 1));
    b.batcher.push(new Uint8Array([9]));
    b.frame();
    expect(b.writes).toHaveLength(1);
    expect(b.writes[0]?.[0]).toBe(7);
    // What comes meanwhile waits: the terminal parses.
    b.batcher.push(new Uint8Array([10]));
    expect([b.frames.length, b.tasks.length, b.writes.length]).toEqual([0, 0, 1]);
    b.done();
    expect(b.parsed()).toBe(half.byteLength);
    expect([b.frames.length, b.tasks.length]).toEqual([0, 1]);
    b.task();
    expect(b.writes).toHaveLength(2);
    expect([...(b.writes[1]?.slice(-2) ?? [])]).toEqual([9, 10]);
    expect(b.batcher.pending).toBe(0);
    b.done();
    expect(b.parsed()).toBe(2 * half.byteLength + 2);
  });

  it('drops nothing while the page has no frames, and takes larger pieces then', () => {
    let hidden = true;
    const b = batch({ hidden: () => hidden });
    const part = (n: number) => {
      const bytes = new Uint8Array(MAX_FRAME_BYTES);
      bytes[0] = n;
      return bytes;
    };
    for (let n = 1; n <= 20; n++) b.batcher.push(part(n));
    expect(b.batcher.pending).toBe(20 * MAX_FRAME_BYTES);
    b.frame();
    expect(b.writes[0]?.byteLength).toBe(MAX_HIDDEN_BYTES);
    // On screen again: the pieces are a frame's, and the rest comes in order.
    hidden = false;
    for (let n = 0; n < 40 && b.batcher.pending > 0; n++) {
      b.done();
      b.task();
    }
    const firsts = b.writes.flatMap((w) =>
      Array.from({ length: w.byteLength / MAX_FRAME_BYTES }, (_, i) => w[i * MAX_FRAME_BYTES]),
    );
    expect(firsts).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(b.writes.at(-1)?.byteLength).toBe(MAX_FRAME_BYTES);
    // A chunk larger than a piece is handed over whole.
    b.done();
    b.batcher.push(new Uint8Array(2 * MAX_FRAME_BYTES));
    b.frame();
    expect(b.writes.at(-1)?.byteLength).toBe(2 * MAX_FRAME_BYTES);
  });

  it('a parse that ends within the write goes on', () => {
    // xterm.js parses the first write after a key at once.
    const writes: number[] = [];
    const tasks: (() => void)[] = [];
    const batcher = new OutputBatcher({
      write: (data, done) => {
        writes.push(data.byteLength);
        done();
      },
      frame: (run) => tasks.push(run),
    });
    batcher.push(new Uint8Array(MAX_FRAME_BYTES));
    batcher.push(new Uint8Array(5));
    while (tasks.length > 0) tasks.shift()?.();
    expect(writes).toEqual([MAX_FRAME_BYTES, 5]);
  });

  it('hands over everything before something else is written', () => {
    const b = batch();
    b.batcher.push(new Uint8Array([1]));
    b.frame();
    b.batcher.push(new Uint8Array([2]));
    b.batcher.push(new Uint8Array([3]));
    b.batcher.drain();
    expect(b.writes.map((w) => [...w])).toEqual([[1], [2, 3]]);
    b.batcher.drain();
    expect(b.writes).toHaveLength(2);
    b.done();
    b.done();
    expect(b.parsed()).toBe(3);
    b.batcher.push(new Uint8Array([4]));
    b.frame();
    expect(b.writes).toHaveLength(3);
  });

  it('writes nothing after dispose, and says that nobody takes the rest in', () => {
    const b = batch();
    b.batcher.push(new Uint8Array([1, 2]));
    b.frame();
    b.batcher.push(new Uint8Array([3]));
    b.batcher.dispose();
    expect(b.parsed()).toBe(3);
    b.done();
    b.task();
    b.frame();
    b.batcher.push(new Uint8Array([4]));
    b.batcher.drain();
    b.batcher.dispose();
    expect(b.writes).toHaveLength(1);
    expect(b.parsed()).toBe(3);
  });

  it('the next frame, or a timer where none comes (a hidden page)', () => {
    vi.useFakeTimers();
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    try {
      const ran: string[] = [];
      frameOrTimer(() => ran.push('frame'));
      frames.shift()?.();
      vi.runAllTimers();
      expect(ran).toEqual(['frame']);
      frameOrTimer(() => ran.push('timer'));
      vi.runAllTimers();
      frames.shift()?.();
      expect(ran).toEqual(['frame', 'timer']);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe('BufferedTerminal', () => {
  const io = () => ({ write: vi.fn(), resize: vi.fn(), close: vi.fn() });

  it('keeps output until a view attaches, then delivers in order', () => {
    const t = new BufferedTerminal(io(), 't1');
    t.push(new Uint8Array([1]).buffer, true);
    t.push(new Uint8Array([2]).buffer);
    const got: [number, boolean][] = [];
    const detach = t.attach((chunk, replay) => got.push([new Uint8Array(chunk)[0] ?? -1, replay]));
    t.push(new Uint8Array([3]).buffer);
    expect(got).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    detach();
    t.push(new Uint8Array([4]).buffer);
    expect(got).toHaveLength(3);
    t.attach((chunk) => got.push([new Uint8Array(chunk)[0] ?? -1, false]));
    expect(got.at(-1)).toEqual([4, false]);
  });

  it('bounds what it keeps for a missing view', () => {
    const t = new BufferedTerminal(io());
    const big = new ArrayBuffer(PENDING_LIMIT / 2 + 1);
    t.push(big);
    t.push(big);
    t.push(big);
    let bytes = 0;
    t.attach((chunk) => (bytes += chunk.byteLength));
    expect(bytes).toBeLessThanOrEqual(PENDING_LIMIT);
    expect(bytes).toBeGreaterThan(0);
  });

  it('forwards typing in parts and clamps sizes; nothing after close', () => {
    const sink = io();
    const t = new BufferedTerminal(sink);
    t.write('');
    expect(sink.write).not.toHaveBeenCalled();
    t.write('x'.repeat(MAX_WRITE_BYTES + 5));
    expect(sink.write).toHaveBeenCalledTimes(2);
    t.resize(5000, 9000);
    expect(sink.resize).toHaveBeenLastCalledWith(MAX_COLS, MAX_ROWS);
    t.resize(1, 1);
    expect(sink.resize).toHaveBeenCalledTimes(1);
    t.close();
    t.close();
    expect(sink.close).toHaveBeenCalledTimes(1);
    t.write('a');
    expect(sink.write).toHaveBeenCalledTimes(2);
  });

  it('keeps events for the view and closes on exit', () => {
    const t = new BufferedTerminal(io());
    t.emit({ type: 'started', mode: 'console' });
    t.emit({ type: 'exited', exitCode: 0 });
    expect(t.closed).toBe(true);
    const events: string[] = [];
    t.attach(
      () => {},
      (e) => events.push(e.type),
    );
    expect(events).toEqual(['started', 'exited']);
  });
});

describe('chunkText', () => {
  it('splits on characters, never inside one', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('abc', 2)).toEqual(['ab', 'c']);
    // "é" is 2 bytes, "🚀" is 4.
    expect(chunkText('éé🚀', 4)).toEqual(['éé', '🚀']);
    expect(chunkText('🚀', 2)).toEqual(['🚀']);
    const parts = chunkText('я'.repeat(100_000));
    expect(parts.join('')).toBe('я'.repeat(100_000));
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(MAX_WRITE_BYTES);
  });
});

describe('findLinks', () => {
  it('finds http(s) addresses and trims sentence punctuation', () => {
    expect(findLinks('see https://example.com/a?b=1, then')).toEqual([
      { start: 4, end: 29, url: 'https://example.com/a?b=1' },
    ]);
    expect(findLinks('(docs: http://x.io/y)').map((l) => l.url)).toEqual(['http://x.io/y']);
    expect(findLinks('https://en.wikipedia.org/wiki/Foo_(bar)').map((l) => l.url)).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
  });

  it('ignores other schemes and bare prefixes', () => {
    expect(findLinks('javascript:alert(1) file:///c:/x ftp://h https://')).toEqual([]);
  });
});

describe('the look', () => {
  const apply = (chosen: LookSettings) =>
    applyLook(
      { dataset: {}, style: { setProperty: () => {}, removeProperty: () => '' } } as unknown as HTMLElement,
      chosen,
      true,
    );
  const NORMAL: LookSettings = { theme: 'dark', textSize: 'normal', codeFont: 'geistMono' };

  it('is the app’s theme, text size and code font', () => {
    apply(NORMAL);
    expect(terminalLook()).toEqual({
      theme: terminalTheme('dark'),
      fontFamily: codeFamily('geistMono'),
      fontSize: 12.5,
    });
    apply({ theme: 'light', textSize: 'large', codeFont: 'consolas' });
    expect(terminalLook()).toEqual({
      theme: terminalTheme('light'),
      fontFamily: codeFamily('consolas'),
      fontSize: 13.5,
    });
    // A bigger text fits fewer cells.
    expect(sizeFor(900, 400)).toEqual({ cols: 108, rows: 16 });
    apply(NORMAL);
    expect(sizeFor(900, 400)).toEqual({ cols: 116, rows: 18 });
  });
});

describe('sizeFor', () => {
  it('estimates columns and rows with sane minimums', () => {
    // Normal text: cells of 7.5 × 20.625 inside 12 px of padding.
    expect(sizeFor(24 + 7.5 * 100 + 1, 24 + 20.625 * 30 + 1)).toEqual({ cols: 100, rows: 30 });
    expect(sizeFor(0, 0)).toEqual({ cols: 20, rows: 6 });
    // The panel keeps 16 px on both sides and nothing above or below.
    expect(sizeFor(32 + 7.5 * 100 + 1, 20.625 * 8 + 1, PANEL_INSET)).toEqual({ cols: 100, rows: 8 });
  });
});
