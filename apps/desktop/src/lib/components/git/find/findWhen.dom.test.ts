// The Date chip of Find in a DOM, over the dev mocks' long history of atlas: its menu (from
// `date:`'s Pick days, or the chip once a time is set) opens with the focus in From over two months of the app's own calendar (no field of the
// browser's); two days are a range, the first leaving the filter as it was, the pointer between
// them a preview that To shows; a typed date moves the months and Enter goes on to To; what is no
// date says so; the keys walk the days and pick both ends; Rolling sets times that move with today
// and closes; Last's number moves with the arrows. The clock stands on Tue Nov 24, 2026, 19:30, as
// the reference has it.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { scopeOf } from '$lib/git/solo';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import BarOf from './FindBar.svelte';

const FindBar = BarOf as unknown as Component<Record<string, unknown>>;

let repo: RepoState;

const day = (month: number, date: number, year = 2026) => new Date(year, month - 1, date).getTime();
const cell = (month: number, date: number, year = 2026) => $(`[data-day="${day(month, date, year)}"]`);
const chip = () => $('button[data-find-chip="date"]').getAttribute('aria-label');
const field = (side: 'from' | 'to') => $(`input[data-find-${side}]`) as HTMLInputElement;
const months = () => all('[data-calendar-month]').map((m) => m.dataset.calendarMonth);
const active = () => document.activeElement as HTMLElement | null;

async function type(side: 'from' | 'to', text: string) {
  const input = field(side);
  input.focus();
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

/** The Date chip's menu: the chip where a time is set, else `date:` in the field and Pick days. */
async function open() {
  if (document.querySelector('button[data-find-chip="date"]') !== null)
    await click('button[data-find-chip="date"]');
  else {
    const input = $('input[data-find-text]') as HTMLInputElement;
    input.focus();
    input.value = 'date:';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await click('[data-find-list="date"] [data-pick-row][data-value="days"]');
  }
  for (let i = 0; i < 20 && document.querySelector('[data-find-when]') === null; i++) await settle();
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 10, 24, 19, 30), toFake: ['Date'] });
  await installDevMocks('ref,git-history');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
  await repo.needRefs();
  const refs = repo.refs;
  if (!refs) throw new Error('no refs');
  repo.find.open(false);
  repo.find.follow(scopeOf(null, refs.tips, refs.locals, repo.graph.head));
  for (let i = 0; i < 40 && repo.find.days.counts.length === 0; i++) await settle();
  show(FindBar, { projectId: ATLAS, repo, narrow: false });
  await settle();
});
afterEach(async () => {
  repo.find.close();
  await cleanup();
  vi.useRealTimers();
});

describe("Find's Date filter", () => {
  it('opens on two months of its own calendar, the focus in From, the days without commits paler', async () => {
    await open();
    expect(active()?.hasAttribute('data-find-from')).toBe(true);
    expect(months()).toEqual(['October 2026', 'November 2026']);
    expect(all('input[type="date"]')).toHaveLength(0);
    expect([field('from').placeholder, field('to').placeholder]).toEqual([
      'Pick the first day',
      'Pick the last day',
    ]);
    // The mocks' quiet days of October and November; today ringed, the days after it off.
    expect(all('.num.faint')).toHaveLength(22);
    expect(cell(10, 3).classList.contains('faint')).toBe(true);
    expect(cell(10, 5).classList.contains('faint')).toBe(false);
    expect(cell(11, 24).getAttribute('aria-current')).toBe('date');
    expect((cell(11, 25) as HTMLButtonElement).disabled).toBe(true);
    // Before the first commit's month ‹ goes no further.
    expect(repo.find.days.counts.length).toBeGreaterThan(900);
  });

  it('takes a range in two clicks: the first waits, the pointer previews, the second sets it', async () => {
    await open();
    await click(cell(10, 26));
    expect(field('from').value).toBe('Oct 26, 2026');
    expect(active()?.hasAttribute('data-find-to')).toBe(true);
    expect(repo.find.conditions.when).toEqual({ kind: 'any' });
    cell(11, 13).dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect(field('to').placeholder).toBe('Nov 13, 2026');
    expect(all('.cell.lighter').length).toBeGreaterThan(18);
    expect(cell(11, 13).classList.contains('dashed')).toBe(true);
    await click(cell(11, 13));
    expect(repo.find.conditions.when).toEqual({ kind: 'range', from: day(10, 26), to: day(11, 13) });
    expect(chip()).toBe('Date: Oct 26 – Nov 13');
    expect([field('from').value, field('to').value]).toEqual(['Oct 26, 2026', 'Nov 13, 2026']);
    expect($('[data-find-when]')).toBeTruthy();
    // The other way round, the two in their order; one day twice is that day.
    await click(cell(11, 20));
    await click(cell(11, 9));
    expect(chip()).toBe('Date: Nov 9 – 20');
    await click(cell(11, 19));
    await click(cell(11, 19));
    expect(chip()).toBe('Date: Nov 19');
    // To in focus moves the end alone.
    field('to').focus();
    await settle();
    await click(cell(11, 23));
    expect(chip()).toBe('Date: Nov 19 – 23');
  });

  it('reads a typed date: the months jump to it, Enter goes to To, there the range is set', async () => {
    await open();
    await type('from', 'jun 2 2025');
    expect(months()).toEqual(['June 2025', 'July 2025']);
    await press('Enter');
    expect(active()?.hasAttribute('data-find-to')).toBe(true);
    expect(field('from').value).toBe('Jun 2, 2025');
    await type('to', 'jul 18 2025');
    await press('Enter');
    expect(repo.find.conditions.when).toEqual({ kind: 'range', from: day(6, 2, 2025), to: day(7, 18, 2025) });
    expect(chip()).toBe('Date: Jun 2 – Jul 18, 2025');
    // A field changed makes a rolling time fixed: its other end stays as it was today.
    await click('[data-find-rolling] [data-pick-row][data-value="7"]');
    expect(chip()).toBe('Date: 7 days');
    await open();
    expect([field('from').value, field('from').placeholder, field('to').placeholder]).toEqual([
      '',
      'Nov 18, 2026',
      'Today',
    ]);
    await type('from', 'nov 9');
    await press('Enter');
    expect(repo.find.conditions.when).toEqual({ kind: 'range', from: day(11, 9), to: day(11, 24) });
  });

  it('says what is no date, and sets nothing', async () => {
    await open();
    await type('from', 'feb 31');
    await press('Enter');
    expect(field('from').getAttribute('aria-invalid')).toBe('true');
    expect($('[data-find-wrong]').textContent).toContain('Not a date');
    expect(field('from').getAttribute('aria-describedby')).toBe($('[data-find-wrong]').id);
    expect(repo.find.conditions.when).toEqual({ kind: 'any' });
    await type('from', 'dec 3 2026');
    await press('Enter');
    expect($('[data-find-wrong]').textContent?.trim()).toBe('Dec 3, 2026 is after today');
    await type('from', 'nov 3');
    expect(all('[data-find-wrong]')).toHaveLength(0);
  });

  it('walks the days with the keys and picks both ends', async () => {
    await open();
    await press('ArrowDown');
    expect(active()?.dataset.day).toBe(String(day(11, 24)));
    await press('ArrowUp');
    await press('ArrowLeft');
    expect(active()?.dataset.day).toBe(String(day(11, 16)));
    await press('Enter');
    expect(field('from').value).toBe('Nov 16, 2026');
    expect(active()?.dataset.day).toBe(String(day(11, 16)));
    await press('PageUp');
    expect(active()?.dataset.day).toBe(String(day(10, 16)));
    await press('Home');
    expect(active()?.dataset.day).toBe(String(day(10, 11)));
    await press('Enter');
    expect(repo.find.conditions.when).toEqual({ kind: 'range', from: day(10, 11), to: day(11, 16) });
    // Not past today; a year back moves the months.
    await press('End');
    await press('PageDown');
    await press('PageDown');
    expect(active()?.dataset.day).toBe(String(day(11, 24)));
    await press('PageUp', { shiftKey: true });
    expect(months()).toEqual(['October 2025', 'November 2025']);
  });

  it('sets a rolling time from Rolling, and its own Last with the arrows', async () => {
    await open();
    await click('[data-find-rolling] [data-pick-row][data-value="year"]');
    expect(repo.find.conditions.when).toEqual({ kind: 'year' });
    expect(chip()).toBe('Date: This year');
    expect(all('[data-find-when]')).toHaveLength(0);
    await open();
    $('input[data-find-last-count]').focus();
    await press('ArrowUp');
    expect(repo.find.conditions.when).toEqual({ kind: 'last', n: 3, span: 'weeks' });
    expect(chip()).toBe('Date: 3 weeks');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(chip()).toBe('Date: 1 week');
    await press('ArrowDown');
    expect(chip()).toBe('Date: 1 week');
    await press('Enter');
    expect(all('[data-find-when]')).toHaveLength(0);
  });
});
