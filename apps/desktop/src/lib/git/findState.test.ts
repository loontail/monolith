import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Channel } from '@tauri-apps/api/core';
import type { ChangesChunk, GitApi } from './api';
import { fakeGitApi, ok } from './fake';
import { NO_CONDITIONS } from './find';
import { FindState, WAIT_MS } from './find.svelte';
import { GitStorage } from './storage';

function memory() {
  const data = new Map<string, string>();
  return new GitStorage({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) });
}

/** A channel the fake api answers through. */
const channel = <T>() => ({ onmessage: () => {} }) as unknown as Channel<T>;

function findWith(over: Partial<GitApi>, storage = memory()) {
  const api = fakeGitApi(over);
  return { find: new FindState('atlas', { api, storage, channel }), storage, api };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Find of a checkout', () => {
  it('reads nothing while nothing filters and the strip is closed', () => {
    const gitFilter = vi.fn();
    const { find } = findWith({ gitFilter });
    find.follow(['a'.repeat(40)]);
    expect(gitFilter).not.toHaveBeenCalled();
    expect(find.lit).toBeNull();
  });

  it('reads the commits a filter keeps at once, then a moment after the last change', async () => {
    vi.useFakeTimers();
    const gitFilter = vi.fn<GitApi['gitFilter']>((_repo, _tips, _filter, _days, ch) => {
      ch.onmessage({ ids: ['k1', 'k2'] });
      return ok({
        matched: 2,
        total: 9,
        more: false,
        authors: [{ name: 'Kim', email: 'kim@x', key: 'kim@x', count: 2 }],
        days: Array.from({ length: 30 }, (_, i) => i),
        barDays: 4,
      });
    });
    const { find, storage } = findWith({ gitFilter });
    find.set({ text: 'resize' });
    find.follow(['t1']);
    expect(gitFilter).toHaveBeenCalledTimes(1);
    // The bars of the whole history, the last one ending with today.
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    expect(gitFilter.mock.calls[0]?.[3]).toEqual({ end: tomorrow.getTime(), count: 30 });
    await vi.runAllTimersAsync();
    expect([...(find.lit ?? [])]).toEqual(['k1', 'k2']);
    expect([find.count, find.total, find.authors[0]?.key]).toEqual([2, 9, 'kim@x']);
    expect([find.bars.counts.length, find.bars.days]).toEqual([30, 4]);
    // Where a kept commit is among them.
    expect([find.placeOf('k2'), find.placeOf('other')]).toEqual([2, 0]);
    // The same again reads nothing; another text, once typing stops.
    find.follow(['t1']);
    find.set({ text: 'resiz' });
    find.follow(['t1']);
    find.set({ text: 'resize2' });
    find.follow(['t1']);
    expect(gitFilter).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(WAIT_MS + 10);
    expect(gitFilter).toHaveBeenCalledTimes(2);
    expect(gitFilter.mock.calls[1]?.[2].text).toBe('resize2');
    // A new start shows every commit again, Solo and Hide of branches gone; only Only matches is kept.
    find.hide = true;
    find.focus = { mode: 'hide', names: ['local main'] };
    storage.flush();
    const again = new FindState('atlas', { api: fakeGitApi({ gitFilter }), storage, channel });
    expect([again.conditions, again.focus, again.shown, again.hide]).toEqual([
      NO_CONDITIONS,
      null,
      false,
      true,
    ]);
  });

  it('looks into the changes on demand, lights what it finds, and stops', async () => {
    const asked: { send?: (c: ChangesChunk) => void; end?: () => void } = {};
    const gitSearchStop = vi.fn(async () => ok(null));
    const { find } = findWith({
      gitSearchChanges: (_repo, _tips, filter, query, ch) => {
        expect([filter.text, query.text]).toEqual(['', 'clamp(']);
        asked.send = (c) => ch.onmessage(c);
        return new Promise((resolve) => {
          asked.end = () =>
            resolve({ status: 'ok', data: { done: 4, total: 9, found: 1, more: false, stopped: true } });
        });
      },
      gitSearchStop,
    });
    find.set({ text: 'clamp(', changes: true });
    expect(find.lit).toBeNull();
    const running = find.searchChanges();
    expect(find.search?.running).toBe(true);
    expect(find.lit?.size).toBe(0);
    const { send, end } = asked;
    if (!send || !end) throw new Error('the look was not asked for');
    send({ done: 4, total: 9, hits: [{ id: 'h1', lines: [], more: 0 }] });
    expect([...(find.lit ?? [])]).toEqual(['h1']);
    find.stopChanges();
    expect(gitSearchStop).toHaveBeenCalledWith('atlas');
    end();
    await running;
    expect(find.search).toMatchObject({ running: false, stopped: true, done: 4 });
    // Other conditions: what it found is not theirs.
    find.set({ merges: 'only' });
    expect(find.search).toBeNull();
  });

  it('shows while anything filters; Clear keeps it open, × closes it with all it filters by', () => {
    const { find } = findWith({});
    // Something that filters, Solo too, shows it without its being opened.
    find.set({ authors: [{ key: 'k', name: 'K' }] });
    expect(find.shown).toBe(true);
    find.focus = { mode: 'solo', names: ['local main'] };
    find.set({ authors: [] });
    expect([find.filtering, find.shown]).toEqual([true, true]);
    find.clear();
    expect([find.conditions, find.focus, find.shown]).toEqual([NO_CONDITIONS, null, false]);
    // Opened, Clear leaves it open; × closes it and every condition goes.
    find.open(false);
    find.set({ text: 'resize', cased: true, merges: 'only' });
    find.focus = { mode: 'solo', names: ['local main'] };
    find.clear();
    expect([find.conditions, find.focus, find.shown]).toEqual([NO_CONDITIONS, null, true]);
    find.set({ when: { kind: 'today' } });
    find.close();
    expect([find.conditions, find.shown]).toEqual([NO_CONDITIONS, false]);
  });

  it("the toolbar's Find opens it, closes it while nothing is in it, else goes to its field", () => {
    const { find } = findWith({});
    find.toggle();
    expect([find.shown, find.wantsFocus]).toEqual([true, true]);
    find.wantsFocus = false;
    find.toggle();
    expect(find.shown).toBe(false);
    find.set({ paths: ['crates/'] });
    find.toggle();
    expect([find.shown, find.wantsFocus]).toEqual([true, true]);
    find.toggle();
    expect(find.shown).toBe(true);
  });

  it('under Only matches shows runs again until the conditions, the branches or the mode change', () => {
    const { find } = findWith({});
    find.showRun(['a', 'b']);
    find.showRun(['c']);
    expect([...find.opened]).toEqual(['a', 'b', 'c']);
    find.set({ text: 'x' });
    expect(find.opened.size).toBe(0);
    find.showRun(['a']);
    find.focus = { mode: 'solo', names: ['local main'] };
    expect(find.opened.size).toBe(0);
    find.showRun(['a']);
    find.hide = !find.hide;
    expect(find.opened.size).toBe(0);
  });

  it('takes what a menu asks for and opens', () => {
    const { find } = findWith({});
    find.byAuthor('Kim Lee', 'Kim@X.example');
    find.byAuthor('Kim Lee', 'kim@x.example');
    find.byPath('crates/pty/');
    find.toDay(new Date(2026, 10, 29, 17, 30).getTime());
    expect(find.conditions).toMatchObject({
      authors: [{ key: 'kim@x.example', name: 'Kim Lee' }],
      paths: ['crates/pty/'],
      when: { kind: 'range', from: new Date(2026, 10, 29).getTime(), to: new Date(2026, 10, 29).getTime() },
    });
    expect([find.shown, find.wantsFocus]).toEqual([true, false]);
    find.searchText('resize');
    expect([find.conditions.text, find.wantsFocus]).toEqual(['resize', true]);
  });
});
