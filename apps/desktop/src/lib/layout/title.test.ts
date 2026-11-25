import { describe, expect, it } from 'vitest';
import { MAX_PLACE, MAX_TITLE, plainPlace, plainTitle } from './title';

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
    expect(plainTitle(wide.repeat(MAX_TITLE))).toBe(wide.repeat(MAX_TITLE));
    expect([...plainTitle(`x${wide.repeat(5 * MAX_TITLE)}`)]).toHaveLength(MAX_TITLE);
  });
});

describe('places', () => {
  it('are spelled as they are, without control and direction characters', () => {
    expect(plainPlace('C:\\a  b\\c.rs')).toBe('C:\\a  b\\c.rs');
    expect(plainPlace(`C:\\src\\a${char(0x202e)}gnp.exe${char(7)}`)).toBe('C:\\src\\a gnp.exe ');
    expect(plainPlace('x'.repeat(MAX_TITLE + 1))).toHaveLength(MAX_TITLE + 1);
    expect(plainPlace('x'.repeat(MAX_PLACE + 1))).toHaveLength(MAX_PLACE);
  });
});
