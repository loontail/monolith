// A commit's body as blocks: the lines git or an editor wrapped at its column joined again, every
// other break kept, lists, quotes, tables and code in their shape.

import { describe, expect, it } from 'vitest';
import { messageBlocks, type Block } from './reflow';

/** A paragraph of words wrapped at 72 columns, as git's editor leaves it. */
const WRAPPED = [
  'The terminal took every size the window reported while it was dragged, and',
  'the runtime replayed all of them on a reconnect. Sizes now go through one',
  'clamp and the last one is kept for a replay.',
].join('\n');

const lines = (blocks: Block[]) => blocks.map((b) => (b.kind === 'code' ? b.text : b.lines));

describe('a commit body’s blocks', () => {
  it('joins a paragraph wrapped at 72 columns', () => {
    expect(messageBlocks(WRAPPED)).toEqual([
      {
        kind: 'text',
        lines: [
          'The terminal took every size the window reported while it was dragged, and the runtime replayed all of them on a reconnect. Sizes now go through one clamp and the last one is kept for a replay.',
        ],
        gap: 'line',
      },
    ]);
  });

  it('keeps the breaks of short lines written so on purpose', () => {
    const text = `${WRAPPED}\n\nFirst this.\nThen that.\nAnd one more thing to say.`;
    const blocks = messageBlocks(text);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toEqual({
      kind: 'text',
      lines: ['First this.', 'Then that.', 'And one more thing to say.'],
      gap: 'para',
    });
  });

  it('keeps every break of a message never wrapped: its longest line under 50', () => {
    const text = 'Short lines all the way,\nas a poem has them,\nnone of them full.';
    expect(lines(messageBlocks(text))).toEqual([
      ['Short lines all the way,', 'as a poem has them,', 'none of them full.'],
    ]);
  });

  it('takes no wrap column from a lone address, and never splits one', () => {
    const url = 'https://example.com/a/very/long/path/that/goes/on/and/on/for/more/than/eighty/columns/x';
    const text = `See the issue:\n${url}\nfor the rest.`;
    expect(lines(messageBlocks(text))).toEqual([['See the issue:', url, 'for the rest.']]);
    const long = `${WRAPPED}\n\nThe log is at\n${url}\nand shows it.`;
    const last = messageBlocks(long).at(-1);
    expect(last?.kind === 'text' && last.lines.some((l) => l.includes(url))).toBe(true);
    expect(last?.kind === 'text' && last.lines.join(' ').split(url)).toHaveLength(2);
  });

  it('hangs list items, their 2-space continuations joined, an unindented one by the width rule', () => {
    const text = [
      WRAPPED,
      '',
      'The audit went through every crate and the shell, and found two places:',
      '- the PTY takes ConPTY on Windows and openpty elsewhere, through one small',
      '  trait in its own file;',
      '* the adapter builds its environment from the login shell on macOS, and it',
      'reads the user block on Windows.',
      'Done.',
    ].join('\n');
    const blocks = messageBlocks(text);
    expect(blocks.slice(1)).toEqual([
      {
        kind: 'text',
        lines: ['The audit went through every crate and the shell, and found two places:'],
        gap: 'para',
      },
      {
        kind: 'item',
        marker: '-',
        ordered: false,
        lines: [
          'the PTY takes ConPTY on Windows and openpty elsewhere, through one small trait in its own file;',
        ],
        gap: 'line',
      },
      {
        kind: 'item',
        marker: '*',
        ordered: false,
        lines: [
          'the adapter builds its environment from the login shell on macOS, and it reads the user block on Windows.',
        ],
        gap: 'line',
      },
      { kind: 'text', lines: ['Done.'], gap: 'line' },
    ]);
  });

  it('numbers items past nine as written', () => {
    const items = Array.from({ length: 11 }, (_, i) => `${i + 1}. step ${i + 1}`).join('\n');
    const blocks = messageBlocks(`${WRAPPED}\n\n${items}`).slice(1);
    expect(blocks.map((b) => (b.kind === 'item' ? [b.marker, b.ordered] : b.kind))).toEqual(
      Array.from({ length: 11 }, (_, i) => [`${i + 1}.`, true]),
    );
    expect(blocks[9]).toMatchObject({ lines: ['step 10'] });
  });

  it('keeps fenced and indented code as written, blank lines too', () => {
    const fenced = messageBlocks(
      `${WRAPPED}\n\n\`\`\`\nnode scripts/check.mjs --fast\n\n  pnpm test\n\`\`\`\nAfter.`,
    );
    expect(fenced.slice(1)).toEqual([
      { kind: 'code', text: 'node scripts/check.mjs --fast\n\n  pnpm test', gap: 'para' },
      { kind: 'text', lines: ['After.'], gap: 'line' },
    ]);
    const indented = messageBlocks(`${WRAPPED}\n\n    cargo test -p core\n\tcargo fmt\n\nAfter.`);
    expect(indented.slice(1)).toEqual([
      { kind: 'code', text: 'cargo test -p core\ncargo fmt', gap: 'para' },
      { kind: 'text', lines: ['After.'], gap: 'para' },
    ]);
  });

  it('keeps a break after two spaces or a backslash', () => {
    const text = [
      'The terminal took every size the window reported while it was dragged,  ',
      'and the runtime replayed all of them on a reconnect. Sizes now go through\\',
      'one clamp.',
    ].join('\n');
    expect(lines(messageBlocks(text))).toEqual([
      [
        'The terminal took every size the window reported while it was dragged,',
        'and the runtime replayed all of them on a reconnect. Sizes now go through',
        'one clamp.',
      ],
    ]);
  });

  it('joins a word wrapped at its hyphen without a space', () => {
    const text = [
      'The pane keeps the head’s height free over its first row (--head-',
      'room), so what scrolls under the glass head starts where the head ends.',
    ].join('\n');
    expect(lines(messageBlocks(text))).toEqual([
      [
        'The pane keeps the head’s height free over its first row (--head-room), so what scrolls under the glass head starts where the head ends.',
      ],
    ]);
  });

  it('reads CRLF as LF and drops blank lines at both ends', () => {
    expect(messageBlocks(`\r\n${WRAPPED.replaceAll('\n', '\r\n')}\r\n\r\n`)).toEqual(messageBlocks(WRAPPED));
  });

  it('keeps a line that ends in a colon before its list', () => {
    const text = `${WRAPPED}\n\nTwo things changed:\n- one\n- two`;
    expect(lines(messageBlocks(text)).slice(1)).toEqual([['Two things changed:'], ['one'], ['two']]);
  });

  it('never joins a line before a Key: value line, a quote or a table', () => {
    const text = [
      'The terminal took every size the window reported while it was dragged, and',
      'Refs: #412',
      'The runtime replayed all of them on a reconnect, which took a long while to',
      '> a quoted line',
      '> and another',
      'The runtime replayed all of them on a reconnect, which took a long while to',
      '| a | table |',
      '| - | ----- |',
    ].join('\n');
    expect(messageBlocks(text)).toEqual([
      {
        kind: 'text',
        lines: [
          'The terminal took every size the window reported while it was dragged, and',
          'Refs: #412',
          'The runtime replayed all of them on a reconnect, which took a long while to',
        ],
        gap: 'line',
      },
      { kind: 'quote', lines: ['> a quoted line', '> and another'], gap: 'line' },
      {
        kind: 'text',
        lines: [
          'The runtime replayed all of them on a reconnect, which took a long while to',
          '| a | table |',
          '| - | ----- |',
        ],
        gap: 'line',
      },
    ]);
  });
});
