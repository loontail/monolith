// The limits of an account as the UI says them: one state for every
// place, the core's limit watch has the same table of cases (limits.rs `blocked_until`).
import { describe, expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { AccountLimits, PlanWindow } from '$lib/runtime/types';
import {
  cardFoot,
  cardWindows,
  limitState,
  limitText,
  limitWord,
  seenAt,
  updated,
  windowRows,
} from './limits';

const t = i18n.t;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Tuesday evening, 19:30 local time. */
const NOW = new Date(2026, 10, 24, 19, 30).getTime();
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, day, hours, minutes).getTime();

const w = (window: string, used: number | null, over: Partial<PlanWindow> = {}): PlanWindow => ({
  window,
  label: null,
  usedPercent: used,
  resetsAt: NOW + 2 * HOUR,
  status: 'allowed',
  at: NOW - 10 * 60_000,
  ...over,
});
const of = (windows: PlanWindow[], usingExtra = false): AccountLimits => ({ windows, usingExtra });
const text = (limits: AccountLimits | null, now = NOW) => limitText(limitState(limits, now), now, t);

describe('the state of an account’s limits', () => {
  it('is unknown without figures, ok below 80 %, low above it', () => {
    expect(limitState(null, NOW)).toEqual({ kind: 'unknown' });
    expect(limitState(of([]), NOW)).toEqual({ kind: 'unknown' });
    expect(limitState(of([w('five_hour', null, { status: null })]), NOW)).toEqual({ kind: 'unknown' });
    expect(limitState(of([w('five_hour', null)]), NOW)).toEqual({ kind: 'ok' });
    expect(limitState(of([w('five_hour', 80)]), NOW)).toEqual({ kind: 'ok' });
    expect(
      limitState(of([w('five_hour', 38), w('seven_day', 91, { resetsAt: NOW + 3 * DAY })]), NOW),
    ).toEqual({
      kind: 'low',
      left: 9,
      resetsAt: NOW + 3 * DAY,
      window: 'seven_day',
    });
    expect(text(of([w('seven_day', 91)]))).toBe('9% left');
    // 99.6 % is not all of it: at least 1 % is left.
    expect(text(of([w('five_hour', 99.6)]))).toBe('1% left');
    expect(text(of([w('five_hour', 80.5)]))).toBe('19% left');
  });

  it('is reached when the CLI refuses, or all is used, until the last of them resets', () => {
    const today = of([w('five_hour', 100, { status: 'rejected', resetsAt: at(24, 21) })]);
    expect(limitState(today, NOW)).toEqual({ kind: 'reached', until: at(24, 21) });
    expect(text(today)).toBe('Limit until 21:00');
    const both = of([
      w('five_hour', 100, { status: 'rejected', resetsAt: at(24, 21) }),
      w('seven_day', 100, { status: 'rejected', resetsAt: at(27, 9) }),
    ]);
    expect(text(both)).toBe('Limit until Fri 09:00');
    expect(text(of([w('seven_day', null, { status: 'rejected', resetsAt: at(31, 9) })]))).toBe(
      'Limit until Dec 1',
    );
    // Refused without a time: no moment to name.
    expect(text(of([w('five_hour', null, { status: 'rejected', resetsAt: null })]))).toBe('Limit reached');
    expect(
      limitState(
        of([
          w('five_hour', 100, { status: 'rejected', resetsAt: null }),
          w('seven_day', 100, { status: 'rejected' }),
        ]),
        NOW,
      ),
    ).toEqual({ kind: 'reached', until: null });
    // A check's answer has no status: all of it used is the limit.
    expect(text(of([w('five_hour', 100, { status: null, resetsAt: at(24, 21) })]))).toBe('Limit until 21:00');
    expect(text(of([w('five_hour', 99.6, { status: null })]))).toBe('1% left');
  });

  it('counts only the account’s windows that did not reset since', () => {
    // A model's window and extra usage never make a word.
    expect(
      limitState(
        of([w('seven_day_opus', 100, { status: 'rejected' }), w('model_scoped', 95, { label: 'Fable' })]),
        NOW,
      ),
    ).toEqual({
      kind: 'unknown',
    });
    expect(limitState(of([w('overage', 100, { status: 'rejected' }), w('five_hour', 10)]), NOW)).toEqual({
      kind: 'ok',
    });
    expect(limitState(of([w('seven_day_oauth_apps', 100, { status: 'rejected' })]), NOW)).toEqual({
      kind: 'unknown',
    });
    // The stream's bucket of the models extra usage covers is one model's (the CLI's Fable limit).
    const included = of([w('seven_day_overage_included', 100, { status: 'rejected' }), w('seven_day', 10)]);
    expect(limitState(included, NOW)).toEqual({ kind: 'ok' });
    expect(windowRows(included, NOW, t).map((r) => r.label)).toEqual(['Week', 'Week, Fable']);
    // Reset since it was reported: it says nothing any more.
    expect(limitState(of([w('five_hour', 100, { status: 'rejected', resetsAt: NOW - 1 })]), NOW)).toEqual({
      kind: 'unknown',
    });
    expect(limitState(of([w('five_hour', 95, { resetsAt: NOW - 1 }), w('seven_day', 20)]), NOW)).toEqual({
      kind: 'ok',
    });
    // A window this build does not know is the account's.
    expect(text(of([w('ten_hour', 92)]))).toBe('8% left');
  });

  it('is never reached while the CLI goes on with extra usage', () => {
    const extra = of([w('five_hour', 104, { status: 'rejected' }), w('seven_day', 85)], true);
    expect(limitState(extra, NOW)).toEqual({
      kind: 'low',
      left: 15,
      resetsAt: NOW + 2 * HOUR,
      window: 'seven_day',
    });
    expect(limitState(of([w('five_hour', 104, { status: 'allowed' })], true), NOW)).toEqual({ kind: 'ok' });
  });

  it('follows the calendar, not 24 hours, also over a change of the clock', () => {
    const late = new Date(2026, 10, 24, 23, 50).getTime();
    expect(text(of([w('five_hour', 100, { status: 'rejected', resetsAt: at(25, 0, 20) })]), late)).toBe(
      'Limit until Wed 00:20',
    );
    // Europe moves its clocks on the last Sunday of March: the next day is still one day on.
    const spring = new Date(2027, 2, 27, 22, 0).getTime();
    const sunday = new Date(2027, 2, 28, 22, 0).getTime();
    const next = limitState(of([w('five_hour', 100, { status: 'rejected', resetsAt: sunday })]), spring);
    expect(limitText(next, spring, t)).toBe('Limit until Sun 22:00');
    const week = new Date(2027, 2, 27 + 7, 9, 0).getTime();
    const far = limitState(of([w('seven_day', 100, { status: 'rejected', resetsAt: week })]), spring);
    expect(limitText(far, spring, t)).toBe('Limit until Apr 3');
  });

  it('names its window where nothing around it does', () => {
    const word = (limits: AccountLimits) => limitWord(limitState(limits, NOW), NOW, t);
    expect(word(of([w('five_hour', 38), w('seven_day', 91)]))).toBe('Week: 9% left');
    expect(word(of([w('five_hour', 99.6), w('seven_day', 91)]))).toBe('5 hours: 1% left');
    expect(word(of([w('ten_hour', 92)]))).toBe('Ten hour: 8% left');
    // Until when is what counts at a limit; nothing to say below 80 %.
    expect(word(of([w('five_hour', 100, { status: 'rejected', resetsAt: at(24, 21) })]))).toBe(
      'Limit until 21:00',
    );
    expect(word(of([w('seven_day', 40)]))).toBeNull();
  });
});

describe('the rows of the Limits card', () => {
  it('are listed by window, each with when it resets', () => {
    const rows = windowRows(
      of([
        w('overage', 41, { status: null, resetsAt: NOW + 9 * DAY }),
        w('seven_day_opus', 84, { resetsAt: at(26, 9) }),
        w('seven_day', 91, { resetsAt: at(27, 9) }),
        w('five_hour', 38, { resetsAt: at(24, 22, 10) }),
        w('model_scoped', 12, { label: 'Fable', resetsAt: null }),
        w('seven_day_oauth_apps', 3, { resetsAt: at(24, 20) }),
      ]),
      NOW,
      t,
    );
    expect(rows.map((r) => [r.label, r.value, r.detail])).toEqual([
      ['5 hours', '38%', 'Resets at 22:10, in 2 h 40 min'],
      ['Week', '91%', 'Resets on Friday at 09:00'],
      ['Week, Opus', '84%', 'Resets on Thursday at 09:00'],
      ['Week, Fable', '12%', null],
      ['Week, other apps', '3%', 'Resets at 20:00, in 30 min'],
      ['Extra usage', '41%', 'Resets on Dec 3'],
    ]);
  });

  it('say when a window reset, and what has no figure', () => {
    const rows = windowRows(
      of([
        w('five_hour', 100, { status: 'rejected', resetsAt: at(24, 21) }),
        w('seven_day', null, { resetsAt: at(31, 9) }),
        w('five_hour_b', 70, { resetsAt: at(24, 18) }),
        w('seven_day_x', 99.6, { resetsAt: at(20, 9) }),
        w('ten_hour', 10, { resetsAt: at(24, 19, 30) + 20_000 }),
      ]),
      NOW,
      t,
    );
    expect(rows.map((r) => [r.value, r.percent, r.detail])).toEqual([
      ['100%', 100, 'Resets at 21:00, in 1 h 30 min'],
      ['-', null, 'Resets on Dec 1'],
      ['-', null, 'Reset at 18:00'],
      ['-', null, 'Reset on Friday'],
      // Under a minute is a minute.
      ['10%', 10, 'Resets at 19:30, in 1 min'],
    ]);
    // Not all of it reads as all only when it is.
    expect(windowRows(of([w('five_hour', 99.6)]), NOW, t)[0]?.value).toBe('99%');
    expect(
      windowRows(
        of([
          w('five_hour', 100, { status: 'rejected', usedPercent: null, resetsAt: at(24, 21, 0) + 2 * HOUR }),
        ]),
        NOW,
        t,
      )[0],
    ).toMatchObject({ value: '100%', detail: 'Resets at 23:00, in 3 h 30 min' });
  });

  it('count down to a reset under a day away, past midnight too', () => {
    const late = at(24, 23, 0);
    expect(
      windowRows(
        of([w('five_hour', 40, { resetsAt: at(25, 3) }), w('seven_day', 5, { resetsAt: at(25, 22) })]),
        late,
        t,
      ).map((r) => r.detail),
    ).toEqual(['Resets tomorrow at 03:00, in 4 h', 'Resets tomorrow at 22:00, in 23 h']);
    // A day and more away: the day says it.
    expect(windowRows(of([w('seven_day', 5, { resetsAt: at(25, 23, 30) })]), late, t)[0]?.detail).toBe(
      'Resets on Wednesday at 23:30',
    );
  });

  it('say over them when the figures came', () => {
    const seen = (ago: number) => updated(of([w('five_hour', 20, { at: NOW - ago })]), NOW, t);
    expect(updated(of([]), NOW, t)).toBeNull();
    expect(seen(20_000)).toBe('Updated just now');
    expect(seen(4 * 60_000 + 5_000)).toBe('Updated 4 min ago');
    expect(seen(5 * HOUR)).toBe('Updated at 14:30');
    expect(updated(of([w('five_hour', 20, { at: at(22, 9) })]), NOW, t)).toBe('Updated on Sunday');
    // The newest figure counts.
    expect(
      updated(
        of([w('five_hour', 20, { at: NOW - 5 * HOUR }), w('seven_day', 3, { at: NOW - 60_000 })]),
        NOW,
        t,
      ),
    ).toBe('Updated 1 min ago');
    expect(seenAt(null)).toBeNull();
    expect(seenAt(of([w('a', 1, { at: 5 }), w('b', 1, { at: 9 })]))).toBe(9);
  });
});

describe('the card of a chat’s account', () => {
  it('shows the account’s own windows and its models’, each with when it resets in words', () => {
    const windows = cardWindows(
      of([
        w('seven_day', 8, { resetsAt: at(27, 9) }),
        w('five_hour', 38, { resetsAt: at(24, 21) }),
        w('seven_day_opus', 84, { resetsAt: at(26, 9) }),
        w('seven_day_overage_included', 12, { resetsAt: at(27, 9) }),
        w('overage', 41, { status: null }),
        w('seven_day_oauth_apps', 3),
      ]),
      NOW,
      t,
    );
    expect(windows.map((x) => [x.label, x.value, x.resets, x.reached, x.resetsText])).toEqual([
      ['5 hours', '38%', 'resets 21:00', false, 'Resets at 21:00, in 1 h 30 min'],
      ['Week', '8%', 'resets Fri', false, 'Resets on Friday at 09:00'],
      ['Week, Opus', '84%', 'resets Thu', false, 'Resets on Thursday at 09:00'],
      ['Week, Fable', '12%', 'resets Fri', false, 'Resets on Friday at 09:00'],
    ]);
    // Far, unknown, and reset since it was reported.
    expect(
      cardWindows(
        of([
          w('five_hour', 100, { status: 'rejected', resetsAt: NOW - 1 }),
          w('seven_day', 50, { resetsAt: at(31, 9) }),
          w('ten_hour', null, { status: 'rejected', resetsAt: null }),
        ]),
        NOW,
        t,
      ).map((x) => [x.label, x.percent, x.value, x.resets, x.reached]),
    ).toEqual([
      ['5 hours', null, '-', null, false],
      ['Week', 50, '50%', 'resets Dec 1', false],
      ['Ten hour', 100, '100%', null, true],
    ]);
    // A five hours' window late in the evening resets after midnight: the clock, not the day.
    const late = at(24, 23, 0);
    expect(
      cardWindows(
        of([w('five_hour', 40, { resetsAt: at(25, 3) }), w('seven_day', 5, { resetsAt: at(26, 9) })]),
        late,
        t,
      ).map((x) => [x.resets, x.resetsText]),
    ).toEqual([
      ['resets 03:00', 'Resets tomorrow at 03:00, in 4 h'],
      ['resets Thu', 'Resets on Thursday at 09:00'],
    ]);
  });

  it('says until when a window is reached, unless extra usage goes on', () => {
    const limits = (usingExtra: boolean) =>
      of(
        [
          w('five_hour', 100, { status: 'rejected', resetsAt: at(24, 21) }),
          w('seven_day', 34, { resetsAt: at(28, 9) }),
          w('seven_day_overage_included', 100, { status: 'rejected', resetsAt: at(28, 9) }),
        ],
        usingExtra,
      );
    expect(cardWindows(limits(false), NOW, t).map((x) => [x.label, x.resets, x.reached])).toEqual([
      ['5 hours', 'until 21:00', true],
      ['Week', 'resets Sat', false],
      ['Week, Fable', 'until Sat', true],
    ]);
    expect(cardWindows(limits(true), NOW, t).map((x) => [x.resets, x.reached])).toEqual([
      ['resets 21:00', false],
      ['resets Sat', false],
      ['resets Sat', false],
    ]);
    // A check's answer has no status: all of it used is the limit.
    expect(
      cardWindows(of([w('five_hour', 100, { status: null, resetsAt: at(24, 21) })]), NOW, t)[0]?.resets,
    ).toBe('until 21:00');
  });

  it('has one row per name: the stream’s Fable week and a check’s are one limit', () => {
    const both = of([
      w('model_scoped', 30, { label: 'Fable', at: NOW - 60_000 }),
      w('seven_day', 34),
      w('seven_day_overage_included', 12, { at: NOW - 5 * 60_000 }),
    ]);
    expect(cardWindows(both, NOW, t).map((x) => [x.label, x.value])).toEqual([
      ['Week', '34%'],
      ['Week, Fable', '30%'],
    ]);
  });

  it('says under them what the figures are and when they came', () => {
    const seen = (ago: number) => cardFoot(of([w('five_hour', 20, { at: NOW - ago })]), NOW, t);
    expect(cardFoot(of([]), NOW, t)).toBeNull();
    expect(seen(20_000)).toBe('Used of each limit · updated just now');
    expect(seen(4 * 60_000 + 5_000)).toBe('Used of each limit · updated 4 min ago');
    expect(seen(5 * HOUR)).toBe('Used of each limit · updated at 14:30');
    expect(cardFoot(of([w('five_hour', 20, { at: at(22, 9) })]), NOW, t)).toBe(
      'Used of each limit · updated on Sunday',
    );
  });
});
