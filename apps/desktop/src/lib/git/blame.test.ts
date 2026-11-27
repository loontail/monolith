import { describe, expect, it } from 'vitest';
import type { BlameCommit } from './api';
import { blameLines, decodeBlob, textLines, whoOf } from './blame';

const DAY = 86_400_000;
const commit = (id: string, name: string, days: number, uncommitted = false): BlameCommit => ({
  id: id.repeat(40),
  author: { name, email: `${name.toLowerCase().replace(/\s/gu, '')}@example.invalid` },
  time: 1_000 * DAY - days * DAY,
  summary: name,
  uncommitted,
});

describe('Blame of a text (2.7)', () => {
  it('says who on the first line of each run, nothing on lines not committed', () => {
    const view = {
      commits: [commit('a', 'Sam Reed', 3), commit('b', 'Kim', 40), commit('0', '', 0, true)],
      lines: [0, 0, 1, 0, 2, 2],
      truncated: false,
    };
    const lines = blameLines(['a', 'b', 'c', 'd', 'e', 'f'], view);
    expect(lines.map((l) => (l.first ? l.commit?.summary : ''))).toEqual([
      'Sam Reed',
      '',
      'Kim',
      'Sam Reed',
      '',
      '',
    ]);
    expect(lines.map((l) => l.commit === null)).toEqual([false, false, false, false, true, true]);
    expect(whoOf(view.commits[0] as BlameCommit, 1_000 * DAY)).toBe('Sam 3 d');
    expect(whoOf(view.commits[1] as BlameCommit, 1_000 * DAY)).toBe('Kim 5 w');
  });

  it('counts lines as git does, whatever their ends', () => {
    expect(textLines('a\r\nb\nc\n')).toEqual(['a', 'b', 'c']);
    expect(textLines('a\nb')).toEqual(['a', 'b']);
    expect(textLines('')).toEqual(['']);
  });

  it('reads a blob as UTF-8 or UTF-16 by its mark, and not a binary one', () => {
    const bytes = (...b: number[]) => new Uint8Array(b).buffer;
    expect(decodeBlob(new TextEncoder().encode('fn main() {}').buffer as ArrayBuffer)).toBe('fn main() {}');
    expect(decodeBlob(bytes(0xff, 0xfe, 0x61, 0, 0x62, 0))).toBe('ab');
    expect(decodeBlob(bytes(0x89, 0x50, 0, 0))).toBeNull();
  });
});
