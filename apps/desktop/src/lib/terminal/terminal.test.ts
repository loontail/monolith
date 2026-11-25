import { describe, expect, it, vi } from 'vitest';
import {
  BufferedTerminal,
  chunkText,
  MAX_COLS,
  MAX_ROWS,
  MAX_WRITE_BYTES,
  PENDING_LIMIT,
} from '$lib/runtime/terminal';
import { terminalFindTheme, terminalSearch, terminalTheme } from '$lib/palette';
import { KeymapStore } from '$lib/stores/keymap.svelte';
import { applyLook, codeFamily, type LookSettings } from '$lib/theme.svelte';
import { MAX_FRAME_BYTES, OutputBatcher } from './batch';
import { contextMenuAction, terminalKeyAction, xtermHandlesKey, type TerminalKeyLike } from './keys';
import { findLinks } from './links';
import { findOptions, sizeFor, terminalLook } from './theme';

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

describe('terminal keys (brief 8.7)', () => {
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
    expect(action(key({ code: 'KeyM', ctrlKey: true, shiftKey: true }))).toBe('pty');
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

describe('OutputBatcher', () => {
  it('joins the chunks of one frame into a single write', () => {
    const writes: Uint8Array[] = [];
    const frames: (() => void)[] = [];
    const batcher = new OutputBatcher(
      (d) => writes.push(d),
      (run) => frames.push(run),
    );
    batcher.push(new Uint8Array([1, 2]).buffer);
    batcher.push(new Uint8Array([3]).buffer);
    batcher.push(new Uint8Array([]).buffer);
    expect(frames).toHaveLength(1);
    expect(writes).toHaveLength(0);
    frames.shift()?.();
    expect(writes).toEqual([new Uint8Array([1, 2, 3])]);
    expect(batcher.pending).toBe(0);
  });

  it('spreads a flood over frames, in order', () => {
    const writes: Uint8Array[] = [];
    const frames: (() => void)[] = [];
    const batcher = new OutputBatcher(
      (d) => writes.push(d),
      (run) => frames.push(run),
    );
    const half = new Uint8Array(MAX_FRAME_BYTES / 2 + 1);
    half[0] = 7;
    batcher.push(half);
    batcher.push(new Uint8Array(MAX_FRAME_BYTES / 2 + 1));
    batcher.push(new Uint8Array([9]));
    frames.shift()?.();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[0]).toBe(7);
    expect(frames).toHaveLength(1);
    frames.shift()?.();
    expect(writes).toHaveLength(2);
    expect(writes[1]?.at(-1)).toBe(9);
    expect(batcher.pending).toBe(0);
  });

  it('writes nothing after dispose', () => {
    const write = vi.fn();
    const frames: (() => void)[] = [];
    const batcher = new OutputBatcher(write, (run) => frames.push(run));
    batcher.push(new Uint8Array([1]));
    batcher.dispose();
    frames.shift()?.();
    batcher.push(new Uint8Array([2]));
    expect(write).not.toHaveBeenCalled();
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
    t.emit({ type: 'title', title: 'x' });
    t.emit({ type: 'exited', exitCode: 0 });
    expect(t.closed).toBe(true);
    const events: string[] = [];
    t.attach(
      () => {},
      (e) => events.push(e.type),
    );
    expect(events).toEqual(['title', 'exited']);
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
    applyLook({ dataset: {}, style: { setProperty: () => {} } } as unknown as HTMLElement, chosen, true);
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
    expect(findOptions()).toEqual({ decorations: terminalSearch('light') });
    expect(terminalLook(true).theme).toEqual(terminalFindTheme('light'));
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
  });
});
