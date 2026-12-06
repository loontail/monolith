import { describe, expect, it } from 'vitest';
import { fullTime, longAge, mediumTime, MINUTE, shortAge } from './age';

describe('how long ago and when', () => {
  const now = new Date(2026, 10, 24, 19, 30).getTime();

  it('says how long ago in a list’s letters, and in words', () => {
    expect(shortAge(now - 12 * MINUTE, now)).toBe('12 min');
    expect(longAge(now - 12 * MINUTE, now)).toBe('12 min ago');
    expect(longAge(now, now)).toBe('now');
  });

  it('writes a date and a time to the minute, the day first and the clock of 24 hours', () => {
    expect(mediumTime(new Date(2026, 10, 24, 19, 18, 42).getTime())).toBe('24 Nov 2026, 19:18');
    expect(mediumTime(new Date(2025, 0, 3, 7, 5).getTime())).toBe('3 Jan 2025, 07:05');
    expect(mediumTime(new Date(2026, 5, 1, 0, 0).getTime())).toBe('1 Jun 2026, 00:00');
  });

  it('writes the whole date and time as the shorter one is, whatever the system’s language', () => {
    // The zone's name is the machine's; the rest is the app's English.
    expect(fullTime(new Date(2026, 10, 24, 19, 18, 1).getTime())).toMatch(
      /^Tuesday,? 24 November 2026 at 19:18:01 \S/u,
    );
    expect(fullTime(new Date(2025, 0, 3, 7, 5, 9).getTime())).toMatch(
      /^Friday,? 3 January 2025 at 07:05:09 /u,
    );
  });
});
