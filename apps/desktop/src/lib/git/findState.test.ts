import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Channel } from '@tauri-apps/api/core';
import type { GitApi } from './api';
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
  it('keeps what is lit while the commits of other conditions are read', async () => {
    const answers: (() => void)[] = [];
    const gitFilter = vi.fn<GitApi['gitFilter']>(
      (_repo, _tips, filter, _days, ch) =>
        new Promise((done) =>
          answers.push(() => {
            ch.onmessage({ ids: filter.text === 'a' ? ['k1'] : ['k2', 'k3'] });
            done(ok({ matched: filter.text === 'a' ? 1 : 2, total: 9, more: false, authors: [], days: [] }));
          }),
        ),
    );
    const { find } = findWith({ gitFilter });
    const answer = async () => {
      for (const give of answers.splice(0)) give();
      await vi.waitFor(() => expect(find.busy).toBe(false));
    };
    // Nothing lit while the first answer is on its way: no row goes off the band, or out of Only matches.
    find.set({ text: 'a' });
    find.follow(['t1']);
    expect([find.busy, find.lit]).toEqual([true, null]);
    await answer();
    expect([...(find.lit ?? [])]).toEqual(['k1']);
    // Other conditions: what was lit stays until their answer.
    find.set({ text: 'b' });
    vi.useFakeTimers();
    find.follow(['t1']);
    await vi.advanceTimersByTimeAsync(WAIT_MS + 10);
    vi.useRealTimers();
    expect([find.busy, [...(find.lit ?? [])]]).toEqual([true, ['k1']]);
    await answer();
    expect([...(find.lit ?? [])]).toEqual(['k2', 'k3']);
    // None at all: nothing is lit at once.
    find.clear();
    find.follow(['t1']);
    expect(find.lit).toBeNull();
  });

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
        days: [4, 0, 1],
      });
    });
    const { find, storage } = findWith({ gitFilter });
    find.set({ text: 'resize' });
    find.follow(['t1']);
    expect(gitFilter).toHaveBeenCalledTimes(1);
    // Each day's commits of the whole history, the last day today.
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    expect(gitFilter.mock.calls[0]?.[3]).toEqual({ end: tomorrow.getTime() });
    await vi.runAllTimersAsync();
    expect([...(find.lit ?? [])]).toEqual(['k1', 'k2']);
    expect([find.count, find.total, find.authors[0]?.key]).toEqual([2, 9, 'kim@x']);
    expect(find.days).toEqual({ counts: [4, 0, 1], end: tomorrow.getTime() });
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

  it('says what it found for a text typed with a space after it, which is the same search', async () => {
    vi.useFakeTimers();
    const gitFilter = vi.fn<GitApi['gitFilter']>((_repo, _tips, _filter, _days, ch) => {
      ch.onmessage({ ids: [] });
      return ok({ matched: 0, total: 9, more: false, authors: [], days: [] });
    });
    const { find } = findWith({ gitFilter });
    // The window opened: nothing filters, nothing is lit.
    find.open(false);
    find.follow(['t1']);
    await vi.runAllTimersAsync();
    expect(find.lit).toBeNull();
    // Typed on, its space within the moment Find waits: the space asks nothing new, and the answer of
    // the text is the answer of the text with it: nothing kept, and that is said.
    find.set({ text: 'author:kim' });
    find.follow(['t1']);
    find.set({ text: 'author:kim ' });
    find.follow(['t1']);
    await vi.runAllTimersAsync();
    expect(gitFilter).toHaveBeenCalledTimes(2);
    expect(find.lit?.size).toBe(0);
    // An author named otherwise by the same key is the same search too.
    find.set({ text: '', authors: [{ key: 'kim@x', name: 'Kim' }] });
    find.follow(['t1']);
    find.set({ authors: [{ key: 'kim@x', name: 'K. Kim' }] });
    find.follow(['t1']);
    await vi.runAllTimersAsync();
    expect(gitFilter).toHaveBeenCalledTimes(3);
    expect(find.lit?.size).toBe(0);
  });

  it('keeps the commits whose ids come after the answer, as a large chunk does', async () => {
    vi.useFakeTimers();
    const ids = Array.from({ length: 226 }, (_, i) => i.toString(16).padStart(40, '0'));
    const gitFilter = vi.fn<GitApi['gitFilter']>((_repo, _tips, _filter, _days, ch) => {
      // The webview fetches a chunk of 8 KB or more after the core answered.
      setTimeout(() => ch.onmessage({ ids }), 30);
      return ok({ matched: ids.length, total: 900, more: false, authors: [], days: [] });
    });
    const { find } = findWith({ gitFilter });
    find.set({ authors: [{ key: 'kim@x', name: 'Kim' }] });
    find.follow(['t1']);
    await vi.advanceTimersByTimeAsync(10);
    // Answered, the ids not here yet: it reads on, and nothing is kept for nothing.
    expect([find.busy, find.matched]).toEqual([true, null]);
    await vi.advanceTimersByTimeAsync(30);
    expect([find.busy, find.lit?.size, find.order.length, find.count]).toEqual([false, 226, 226, 226]);
    expect(find.placeOf(ids[225] ?? '')).toBe(226);
  });

  it('counts a search only when its conditions are new and it kept some commits', async () => {
    vi.useFakeTimers();
    let kept = ['k1'];
    const gitFilter = vi.fn<GitApi['gitFilter']>((_repo, _tips, _filter, _days, ch) => {
      if (kept.length > 0) ch.onmessage({ ids: kept });
      return ok({ matched: kept.length, total: 9, more: false, authors: [], days: [] });
    });
    const { find } = findWith({ gitFilter });
    find.set({ text: 'resize' });
    find.follow(['t1']);
    await vi.runAllTimersAsync();
    expect(find.searched).toBe(1);
    // New commits, the same conditions: no new search.
    find.follow(['t1', 't2']);
    await vi.runAllTimersAsync();
    expect([gitFilter.mock.calls.length, find.searched]).toEqual([2, 1]);
    // Another text that keeps none, then one that keeps some.
    kept = [];
    find.set({ text: 'resize-none' });
    find.follow(['t1', 't2']);
    await vi.runAllTimersAsync();
    kept = ['k2'];
    find.set({ text: 'resiz' });
    find.follow(['t1', 't2']);
    await vi.runAllTimersAsync();
    expect([gitFilter.mock.calls.length, find.searched]).toEqual([4, 2]);
    // Cleared, and the same text again: a new search.
    find.clear();
    find.follow(['t1', 't2']);
    await vi.runAllTimersAsync();
    find.set({ text: 'resiz' });
    find.follow(['t1', 't2']);
    await vi.runAllTimersAsync();
    expect(find.searched).toBe(3);
  });

  it('keeps a rolling time rolling: called on the next day, it reads that day’s days', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 10, 24, 19, 30));
    const gitFilter = vi.fn<GitApi['gitFilter']>(() =>
      ok({ matched: 0, total: 0, more: false, authors: [], days: [] }),
    );
    const { find } = findWith({ gitFilter });
    find.set({ when: { kind: 'last', n: 2, span: 'weeks' } });
    find.follow(['t1']);
    find.follow(['t1']);
    expect(gitFilter).toHaveBeenCalledTimes(1);
    expect(gitFilter.mock.calls[0]?.[2].since).toBe(new Date(2026, 10, 11).getTime());
    // Past midnight the same time is two weeks to the new today.
    vi.setSystemTime(new Date(2026, 10, 25, 0, 5));
    find.follow(['t1']);
    await vi.advanceTimersByTimeAsync(WAIT_MS + 10);
    expect(gitFilter).toHaveBeenCalledTimes(2);
    expect(gitFilter.mock.calls[1]?.[2].since).toBe(new Date(2026, 10, 12).getTime());
    expect(gitFilter.mock.calls[1]?.[3]).toEqual({ end: new Date(2026, 10, 26).getTime() });
    // Fixed days stay those days.
    find.set({
      when: { kind: 'range', from: new Date(2026, 9, 26).getTime(), to: new Date(2026, 10, 13).getTime() },
    });
    find.follow(['t1']);
    await vi.advanceTimersByTimeAsync(WAIT_MS + 10);
    vi.setSystemTime(new Date(2026, 10, 26, 9, 0));
    find.follow(['t1']);
    await vi.advanceTimersByTimeAsync(WAIT_MS + 10);
    expect(gitFilter.mock.calls.slice(2).map((call) => [call[2].since, call[2].until])).toEqual([
      [new Date(2026, 9, 26).getTime(), new Date(2026, 10, 14).getTime()],
      [new Date(2026, 9, 26).getTime(), new Date(2026, 10, 14).getTime()],
    ]);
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
    find.set({ text: 'resize', cased: true });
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
    find.set({ when: { kind: 'today' } });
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
    find.toDay(new Date(2026, 10, 29, 17, 30).getTime());
    expect(find.conditions).toMatchObject({
      authors: [{ key: 'kim@x.example', name: 'Kim Lee' }],
      when: { kind: 'range', from: new Date(2026, 10, 29).getTime(), to: new Date(2026, 10, 29).getTime() },
    });
    expect([find.shown, find.wantsFocus]).toEqual([true, false]);
    find.searchText('resize');
    expect([find.conditions.text, find.wantsFocus]).toEqual(['resize', true]);
  });
});
