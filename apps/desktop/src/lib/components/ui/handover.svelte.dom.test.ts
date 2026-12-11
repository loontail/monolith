// `Handover` in a DOM: a view switched to is made unseen behind the one that shows, which stays as it
// was (busy) for a moment, then gives way, unseen where it stands, to a spinner in the middle of the
// box, until the new one has something to show, which then takes its place in one step.

import { flushSync, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, settle, show } from './dom';
import HandedOverOf from './fixtures/HandedOver.svelte';
import { GIVE_MS } from './Handover.svelte';
import { ALONE_MS, FADE_MS, GRACE_MS } from './hold.svelte';

const HandedOver = HandedOverOf as unknown as Component<Record<string, unknown>>;

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

/** Reads that answer when told to, by key. */
function reads() {
  const waiting = new Map<string, (text: string) => void>();
  return {
    read: (key: string) => new Promise<string>((done) => waiting.set(key, done)),
    async give(key: string, text = key.toUpperCase()) {
      waiting.get(key)?.(text);
      await settle();
    },
  };
}

const shown = () => all('[data-read]').map((p) => p.textContent);
const loading = () => all('[data-state-view="loading"]').length;
const box = () => all('[data-handed]')[0];
const views = () => all('[data-handover-view]').map((v) => v.dataset.handoverView);
/** As `views`, one that gave way to the spinner counted as going: on a loaded machine the moment may pass. */
const onWay = () => views().map((v) => (v === 'hidden' ? 'going' : v));

describe('Handover', () => {
  it('shows the first view at once, with its own wait', async () => {
    const r = reads();
    show(HandedOver, { at: { key: 'a', value: '1' }, read: r.read });
    await settle();
    expect([shown(), loading(), views(), box()?.dataset.handover]).toEqual([[], 1, ['shown'], 'ready']);
    await r.give('a');
    expect([shown(), loading()]).toEqual([['A 1'], 0]);
  });

  it('keeps the view that showed over the next until the next has read, then shows the next alone', async () => {
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    const before = all('[data-read="a"]')[0];
    at.key = 'b';
    at.value = '2';
    flushSync();
    await settle();
    // The view that showed is the same element, as it was, with the value it had.
    expect([shown(), all('[data-read="a"]')[0] === before]).toEqual([['A 1'], true]);
    expect([onWay(), box()?.dataset.handover, box()?.getAttribute('aria-busy')]).toEqual([
      ['going', 'coming'],
      'pending',
      'true',
    ]);
    await r.give('b');
    expect([shown(), views(), box()?.dataset.handover, all('[data-steady-late]').length]).toEqual([
      ['B 2'],
      ['shown'],
      'ready',
      0,
    ]);
  });

  it('leaves the view that goes as it was, and lays the next out over its box unseen', async () => {
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    const layer = () => all('[data-handover-view]');
    const was = layer()[0]?.className;
    // No layer of its own: what it holds lies over the viewer frames' host as it would without it
    // (a viewer's bar, its covers).
    expect(
      [...(layer()[0]?.classList ?? [])].filter(
        (c) => c === 'isolate' || /^z-|^absolute$|^relative$/u.test(c),
      ),
    ).toEqual([]);
    at.key = 'b';
    flushSync();
    await settle();
    const [going, coming] = layer();
    // As it was, but unseen once the moment passed.
    expect([
      going?.className.replace(/ invisible$/u, '') === was,
      coming?.classList.contains('invisible'),
    ]).toEqual([true, true]);
    expect(coming?.classList.contains('absolute')).toBe(true);
    // What each holds knows where it stands: the next one acts on the page once it shows.
    const places = () => all('[data-place]').map((p) => p.dataset.place);
    expect(places().map((p) => (p === 'hidden' ? 'going' : p))).toEqual(['going', 'coming']);
    await r.give('b');
    expect([places(), layer()[0]?.className === was]).toEqual([['shown'], true]);
  });

  it('hides the view that showed past the moment, under a spinner, until the next has read', async () => {
    vi.useFakeTimers();
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    void r.give('a');
    await vi.advanceTimersByTimeAsync(20);
    flushSync();
    at.key = 'b';
    flushSync();
    await vi.advanceTimersByTimeAsync(GRACE_MS - 10);
    expect([views(), all('[data-steady-late]').length]).toEqual([['going', 'coming'], 0]);
    await vi.advanceTimersByTimeAsync(10);
    flushSync();
    const [going] = all('[data-handover-view]');
    const spinner = all('[data-handed] > [data-steady-late]')[0];
    // The spinner comes at once, fading in over it: seen still, its frames too, giving way.
    expect([views(), going?.classList.contains('give-way'), all('[data-place]')[0]?.dataset.place]).toEqual([
      ['going', 'coming'],
      true,
      'going',
    ]);
    expect([spinner?.dataset.loading, spinner?.getAttribute('style')]).toEqual(['panel', '--late: 0ms;']);
    // Faded in: laid out still where it stood, unseen, its frames too (`hidden`).
    await vi.advanceTimersByTimeAsync(FADE_MS);
    flushSync();
    expect([views(), going?.classList.contains('invisible'), all('[data-place]')[0]?.dataset.place]).toEqual([
      ['hidden', 'coming'],
      true,
      'hidden',
    ]);
    // Back to it: it shows again, as it was, once the spinner stood its time.
    at.key = 'a';
    flushSync();
    await vi.advanceTimersByTimeAsync(ALONE_MS);
    flushSync();
    expect([shown(), views(), all('[data-steady-late]').length]).toEqual([['A 1'], ['shown'], 0]);
    expect(all('[data-handover-view]')[0]?.classList.contains('invisible')).toBe(false);
    at.key = 'b';
    flushSync();
    await vi.advanceTimersByTimeAsync(GRACE_MS);
    flushSync();
    void r.give('b');
    await vi.advanceTimersByTimeAsync(50);
    flushSync();
    expect([shown(), views(), all('[data-steady-late]').length]).toEqual([['B 1'], ['shown'], 0]);
  });

  it('never blinks: one read right after the spinner stood alone waits under it for its time', async () => {
    vi.useFakeTimers();
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    void r.give('a');
    await vi.advanceTimersByTimeAsync(20);
    flushSync();
    at.key = 'b';
    flushSync();
    // Past the moment, and the spinner faded in over what showed: what showed is unseen now.
    await vi.advanceTimersByTimeAsync(GRACE_MS + FADE_MS);
    flushSync();
    expect([views(), all('[data-steady-late]').length]).toEqual([['hidden', 'coming'], 1]);
    // The next reads a frame later: it takes the place, unseen, under the spinner.
    void r.give('b');
    await vi.advanceTimersByTimeAsync(16);
    flushSync();
    const [view] = all('[data-handover-view]');
    expect([views(), view?.classList.contains('invisible'), all('[data-steady-late]').length]).toEqual([
      ['hidden'],
      true,
      1,
    ]);
    expect(box()?.dataset.handover).toBe('pending');
    // Once the spinner stood its time alone, it shows.
    await vi.advanceTimersByTimeAsync(ALONE_MS);
    flushSync();
    expect([shown(), views(), all('[data-steady-late]').length, box()?.dataset.handover]).toEqual([
      ['B 1'],
      ['shown'],
      0,
      'ready',
    ]);
  });

  it('gives the view of the same key what changes, at once', async () => {
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    at.value = '2';
    flushSync();
    expect([shown(), views()]).toEqual([['A 2'], ['shown']]);
  });

  it('drops what was coming when the key that shows is asked again', async () => {
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    at.key = 'b';
    flushSync();
    at.key = 'a';
    flushSync();
    await settle();
    expect([shown(), views(), box()?.dataset.handover]).toEqual([['A 1'], ['shown'], 'ready']);
  });

  it('drops a view that never showed for a newer one, and keeps the one that shows', async () => {
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    at.key = 'b';
    flushSync();
    at.key = 'c';
    flushSync();
    await settle();
    expect([shown(), onWay()]).toEqual([['A 1'], ['going', 'coming']]);
    // The older answer comes to nothing that shows.
    await r.give('b');
    expect(shown()).toEqual(['A 1']);
    await r.give('c');
    expect(shown()).toEqual(['C 1']);
  });

  it('is not held by a row that waits on its own', async () => {
    const r = reads();
    const at = $state<{ key: string; value: string; row?: boolean }>({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    at.key = 'b';
    at.row = true;
    flushSync();
    await settle();
    expect([shown(), views(), loading()]).toEqual([[], ['shown'], 1]);
  });

  it('looks at what comes as a frame is drawn, not between two handlers of one event', async () => {
    const r = reads();
    const at = $state<{ key: string; value: string; row?: boolean }>({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    await r.give('a');
    // The first handler makes the next view, which does not wait yet; microtasks run; the next
    // handler makes it wait (a search typed: its field's value, then its pause).
    at.key = 'b';
    at.row = true;
    flushSync();
    await Promise.resolve();
    at.row = false;
    flushSync();
    await settle();
    expect([shown(), onWay()]).toEqual([['A 1'], ['going', 'coming']]);
    await r.give('b');
    expect([shown(), views()]).toEqual([['B 1'], ['shown']]);
  });

  it('shows what comes past its moment, whatever it shows yet', async () => {
    vi.useFakeTimers();
    const r = reads();
    const at = $state({ key: 'a', value: '1' });
    show(HandedOver, { at, read: r.read });
    void r.give('a');
    await vi.advanceTimersByTimeAsync(100);
    flushSync();
    at.key = 'b';
    flushSync();
    await vi.advanceTimersByTimeAsync(GIVE_MS - 100);
    expect(views()).toEqual(['hidden', 'coming']);
    await vi.advanceTimersByTimeAsync(200);
    flushSync();
    expect([shown(), views(), loading()]).toEqual([[], ['shown'], 1]);
  });
});
