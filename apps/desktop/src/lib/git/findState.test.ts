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
  it('reads nothing while nothing filters and the window is closed', () => {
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
    // A new start shows every commit again; only Dim or Hide is kept.
    find.hide = true;
    storage.flush();
    const again = new FindState('atlas', { api: fakeGitApi({ gitFilter }), storage, channel });
    expect([again.conditions, again.focus, again.shown, again.hide]).toEqual([
      NO_CONDITIONS,
      null,
      'closed',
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

  it('clears every condition and the branches, and its chip goes', () => {
    const { find } = findWith({});
    find.set({ authors: [{ key: 'k', name: 'K' }] });
    find.focus = { mode: 'solo', names: ['local main'] };
    find.fold();
    expect(find.shown).toBe('chip');
    find.clear();
    expect([find.conditions, find.focus, find.shown]).toEqual([NO_CONDITIONS, null, 'closed']);
    // Solo alone: its strip says so; the window folds away.
    find.focus = { mode: 'solo', names: ['local main'] };
    find.open();
    find.fold();
    expect(find.shown).toBe('closed');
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
    expect([find.shown, find.focusAsked]).toEqual(['open', 0]);
    find.searchText('resize');
    expect([find.conditions.text, find.focusAsked]).toEqual(['resize', 1]);
  });
});
