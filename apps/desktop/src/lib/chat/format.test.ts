// How the app says a moment that may be on another day.

import { describe, expect, it } from 'vitest';
import { formatDateTime, formatMoment, formatSpan, formatStamp, formatTook } from './format';

describe('formatMoment', () => {
  const now = new Date(2026, 10, 25, 14, 0).getTime();
  const at = (year: number, month: number, day: number, hour = 9, minute = 0) =>
    formatMoment(new Date(year, month, day, hour, minute).getTime(), now);

  it('is the time today, the day within six days, else the date', () => {
    expect(at(2026, 10, 25, 20, 15)).toBe('20:15');
    expect(at(2026, 10, 25, 0, 5)).toBe('00:05');
    expect(at(2026, 10, 26)).toBe('Thu 09:00');
    expect(at(2026, 10, 30)).toBe('Mon 09:00');
    expect(at(2026, 11, 1, 23, 59)).toBe('Tue 23:59');
    expect(at(2026, 11, 2)).toBe('Dec 2');
    expect(at(2026, 11, 24, 20, 15)).toBe('Dec 24');
    expect(at(2027, 10, 25)).toBe('Nov 25');
  });

  it('counts calendar days, past ones too', () => {
    // Less than a day away, and still tomorrow.
    expect(at(2026, 10, 26, 0, 1)).toBe('Thu 00:01');
    expect(at(2026, 10, 24, 23, 59)).toBe('Tue 23:59');
    expect(at(2026, 10, 18)).toBe('Nov 18');
    // Over the end of daylight saving time, wherever the test runs.
    const october = new Date(2026, 9, 20, 23, 30).getTime();
    expect(formatMoment(new Date(2026, 9, 26, 0, 30).getTime(), october)).toBe('Mon 00:30');
    expect(formatMoment(new Date(2026, 9, 27, 0, 30).getTime(), october)).toBe('Oct 27');
  });
});

describe('formatStamp', () => {
  const now = new Date(2026, 10, 25, 20, 0).getTime();

  it('is the time today, with the date before any other day', () => {
    expect(formatStamp(new Date(2026, 10, 25, 19, 42).getTime(), now)).toBe('19:42');
    expect(formatStamp(new Date(2026, 10, 24, 9, 5).getTime(), now)).toBe('Nov 24, 09:05');
  });
});

describe('formatDateTime', () => {
  const now = new Date(2026, 10, 26, 20, 0).getTime();

  it('is month first, as every other time of the chat, with the year only when it is another', () => {
    expect(formatDateTime(new Date(2026, 10, 26, 19, 30).getTime(), now)).toBe('Nov 26, 19:30');
    expect(formatDateTime(new Date(2026, 0, 3, 9, 5).getTime(), now)).toBe('Jan 3, 09:05');
    expect(formatDateTime(new Date(2025, 11, 23, 19, 42).getTime(), now)).toBe('Dec 23, 2025, 19:42');
  });
});

describe('formatSpan', () => {
  it('reads as a clock', () => {
    expect(formatSpan(14_900)).toBe('0:14');
    expect(formatSpan(62_000)).toBe('1:02');
    expect(formatSpan(3_605_000)).toBe('1:00:05');
    expect(formatSpan(-5)).toBe('0:00');
  });
});

describe('formatTook', () => {
  it('says whole seconds, never a clock, and nothing under half a second', () => {
    expect(formatTook(8_400)).toBe('8s');
    expect(formatTook(42_000)).toBe('42s');
    expect(formatTook(59_600)).toBe('1m');
    expect(formatTook(94_000)).toBe('1m 34s');
    expect(formatTook(3_720_000)).toBe('1h 2m');
    expect(formatTook(7_200_000)).toBe('2h');
    expect(formatTook(499)).toBe('');
    expect(formatTook(null)).toBe('');
  });
});
