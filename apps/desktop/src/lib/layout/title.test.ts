import { describe, expect, it } from 'vitest';
import { MAX_TITLE, plainTitle } from './title';

const char = (...codes: number[]) => String.fromCodePoint(...codes);

describe('titles', () => {
  it('are text on one line, without control and direction characters', () => {
    expect(plainTitle('  Sessions \n of\tthe week ')).toBe('Sessions of the week');
    expect(plainTitle(`a${char(0)}b${char(0x1b)}[31mc${char(0x9f)}d`)).toBe('a b [31mc d');
    // A name that would read backwards, or hide its end.
    expect(plainTitle(`report${char(0x202e)}txt.exe`)).toBe('report txt.exe');
    expect(plainTitle(`${char(0x2066)}x${char(0x2069, 0x200f, 0x61c)}`)).toBe('x');
    expect(plainTitle('<b>&amp;</b>')).toBe('<b>&amp;</b>');
    expect(plainTitle(char(7, 8))).toBe('');
  });

  it('are cut at 200 characters, whole ones', () => {
    expect(plainTitle('x'.repeat(MAX_TITLE))).toHaveLength(MAX_TITLE);
    const wide = char(0x1f9e0);
    const cut = plainTitle(wide.repeat(MAX_TITLE + 1));
    expect([...cut]).toHaveLength(MAX_TITLE);
    expect(cut.endsWith(`${wide}…`)).toBe(true);
  });
});
