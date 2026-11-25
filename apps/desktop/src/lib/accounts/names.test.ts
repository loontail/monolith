import { describe, expect, it } from 'vitest';
import { accountLetter } from './names';

describe('the letter of an account', () => {
  it('is the first one of its name, the vendor word aside', () => {
    expect(accountLetter('Claude Personal')).toBe('P');
    expect(accountLetter('claude work')).toBe('W');
    expect(accountLetter('Work')).toBe('W');
    expect(accountLetter('  Личный ')).toBe('Л');
    expect(accountLetter('(dev) one')).toBe('D');
    expect(accountLetter('2nd')).toBe('2');
  });

  it('is there for every label', () => {
    expect(accountLetter('Claude')).toBe('C');
    expect(accountLetter('Claude ')).toBe('C');
    expect(accountLetter('Claudette')).toBe('C');
    expect(accountLetter('--')).toBe('-');
    expect(accountLetter('')).toBe('?');
  });
});
