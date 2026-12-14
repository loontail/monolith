// The notices: what they look like by their kind, what closes
// them, where they stand, and that their stack never grows past its place.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
import { overlays } from '@monolith/design-system/overlays';
import { layout, notices, updates } from '$lib/stores';
import { NOTICE_MS } from '$lib/stores/notices.svelte';
import Settling from '@monolith/design-system/fixtures/Settling.svelte';
import Notices from './Notices.svelte';
import {
  keepClear,
  keepsClear,
  NOTICE_EDGE,
  NOTICE_FOOT,
  NOTICE_ROOM,
  noticePlace,
  whatMoves,
  wholeFoot,
  type Box,
} from './notices';

// Where it stands and what it does, not how it moves: what moves ends at once (lib/motion).
vi.mock('svelte/motion', async (original) => ({
  ...(await original<typeof import('svelte/motion')>()),
  prefersReducedMotion: { current: true },
}));

const cards = () => all('[data-notice]');
const clear = () => notices.items.forEach((n) => notices.dismiss(n.id));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What the test marked as the composer marks itself (`{@attach keepsClear}`), until the end. */
let unmark: (() => void)[] = [];
const mark = (el: HTMLElement) => unmark.push(keepsClear(el));

/** The browser's ResizeObserver, fired by hand: what it watches, and a change of their sizes. */
class Sizes {
  static all: Sizes[] = [];
  readonly seen = new Set<Element>();
  constructor(readonly fire: () => void) {
    Sizes.all.push(this);
  }
  observe(el: Element) {
    this.seen.add(el);
  }
  unobserve(el: Element) {
    this.seen.delete(el);
  }
  disconnect() {
    this.seen.clear();
    Sizes.all = Sizes.all.filter((s) => s !== this);
  }
}
/** What the stack's observer watches (a card's overlay has one of its own). */
const watched = (stack: Element) => new Set(Sizes.all.find((s) => s.seen.has(stack))?.seen);
/** A size changed: the observers that watch `el` are told, and the stack places itself a frame later. */
async function resized(el: Element): Promise<void> {
  for (const s of Sizes.all.filter((o) => o.seen.has(el))) s.fire();
  await new Promise((done) => requestAnimationFrame(done));
  await settle();
}

beforeEach(clear);
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clear();
  for (const done of unmark) done();
  unmark = [];
  Sizes.all = [];
  layout.setSideBar(true);
  await cleanup();
});

describe('a notice', () => {
  it('is a status, an error an alert; both have a way to close them', async () => {
    notices.push('info', 'Session id copied');
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'side' });
    await settle();
    expect(cards().map((el) => [el.getAttribute('role'), el.dataset.overlay])).toEqual([
      ['status', 'notice'],
      ['alert', 'notice'],
    ]);
    const close = cards()[1]?.querySelector<HTMLElement>('button[aria-label="Close"]');
    expect(close).not.toBeNull();
    if (close) await click(close);
    expect(notices.items.map((n) => n.text)).toEqual(['Session id copied']);
  });

  it('an info goes by itself, an error does not', async () => {
    vi.useFakeTimers();
    notices.push('info', 'Session id copied');
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'side' });
    await vi.advanceTimersByTimeAsync(NOTICE_MS + 50);
    expect(notices.items.map((n) => n.text)).toEqual(['The folder could not be opened']);
    await vi.advanceTimersByTimeAsync(100 * NOTICE_MS);
    expect(notices.items).toHaveLength(1);
  });

  it('closed from the keys, hands them to the next card’s cross, never to the page', async () => {
    notices.push('error', 'First failed');
    notices.push('error', 'Second failed');
    notices.push('error', 'Third failed');
    show(Notices, { place: 'side' });
    await settle();
    const cross = (text: string) =>
      cards()
        .find((el) => el.textContent?.includes(text))
        ?.querySelector<HTMLElement>('button[aria-label="Close"]') ?? null;
    // The newest closes: the one before takes its place.
    cross('Third failed')?.focus();
    if (cross('Third failed')) await click(cross('Third failed') as HTMLElement);
    expect(notices.items.map((n) => n.text)).toEqual(['First failed', 'Second failed']);
    expect(document.activeElement).toBe(cross('Second failed'));
    // One in the middle: the next newer.
    cross('First failed')?.focus();
    await click(cross('First failed') as HTMLElement);
    expect(document.activeElement).toBe(cross('Second failed'));
    // The last one lets go of them: they are not left on a card that goes.
    await click(cross('Second failed') as HTMLElement);
    expect(notices.items).toEqual([]);
    expect(document.activeElement?.closest('[data-notices]') ?? null).toBeNull();
  });

  it('closed from the keys before the update’s card, hands them to its cross', async () => {
    notices.push('error', 'Archive failed');
    updates.state = { kind: 'available', version: '0.2.0' };
    try {
      show(Notices, { place: 'side' });
      await settle();
      const cross = document.querySelector<HTMLElement>('[data-notice] button[aria-label="Close"]');
      if (!cross) throw new Error('no cross');
      cross.focus();
      await click(cross);
      expect(notices.items).toEqual([]);
      const update = document.querySelector('[data-update-notice] button[aria-label="Close"]');
      expect(update).not.toBeNull();
      expect(document.activeElement).toBe(update);
    } finally {
      updates.state = { kind: 'none' };
      updates.closed = null;
    }
  });

  it('runs its action and goes', async () => {
    const run = vi.fn();
    notices.push('info', 'Archived', { action: { label: 'Undo', run } });
    show(Notices, { place: 'side' });
    await settle();
    const undo = all('[data-notice] button').find((el) => el.textContent?.trim() === 'Undo');
    if (!undo) throw new Error('no Undo');
    await click(undo);
    expect(run).toHaveBeenCalledTimes(1);
    expect(notices.items).toEqual([]);
  });

  it('is text, whatever it says', async () => {
    notices.push('error', '<img src=x onerror=alert(1)> failed');
    show(Notices, { place: 'side' });
    await settle();
    expect(document.querySelector('[data-notice] img')).toBeNull();
    expect($('[data-notice]').textContent).toContain('<img src=x onerror=alert(1)> failed');
  });
});

describe('the stack', () => {
  /** The three places, as the window has them. */
  async function places(): Promise<void> {
    show(Notices, { place: 'side' });
    show(Notices, { place: 'floating' });
    show(Notices, { place: 'window' });
    await settle();
  }
  const shownIn = () => all('[data-notices]:has([data-notice])').map((el) => el.dataset.notices);
  /** A dialog or the settings window over the app, until the returned function is called. */
  const over = (kind: 'dialog' | 'sheet') =>
    overlays.add(document.createElement('div'), { kind, radius: 14 });

  it('stands in one place at a time: the side bar, else the foot of the window', async () => {
    notices.push('info', 'Session id copied');
    await places();
    expect(shownIn()).toEqual(['side']);
    layout.setSideBar(false);
    await settle();
    expect(shownIn()).toEqual(['floating']);
  });

  it('is the Settings window’s while it is open, and floats over a dialog', async () => {
    notices.push('info', 'Shortcuts reset', { action: { label: 'Undo', run: () => undefined } });
    await places();
    const settings = over('sheet');
    await settle();
    expect(shownIn()).toEqual(['window']);
    // A dialog over Settings: clear of it, at the window's foot.
    const dialog = over('dialog');
    await settle();
    expect(shownIn()).toEqual(['floating']);
    dialog();
    settings();
    await settle();
    expect(shownIn()).toEqual(['side']);
  });

  it('floats over a dialog that opens, and the dialog stays among what floats', async () => {
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'side' });
    show(Notices, { place: 'floating' });
    show(Settling, { log: () => undefined, kind: 'form' });
    await settle();
    await click('#opener');
    await settle();
    expect(shownIn()).toEqual(['floating']);
    // The cards that moved leave and come in the flush that adds the dialog.
    expect(overlays.list.map((o) => o.kind)).toEqual(['dialog', 'notice']);
  });

  it('stays in the side bar under the command bar, whose light scrim keeps the window in sight', async () => {
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'side' });
    show(Notices, { place: 'floating' });
    show(Settling, { log: () => undefined, kind: 'top' });
    await settle();
    await click('#opener');
    await settle();
    expect($('[data-overlay="dialog"]').hasAttribute('data-command-bar')).toBe(true);
    expect(shownIn()).toEqual(['side']);
  });

  it('lifted over a dialog, keeps its width and its left, and comes in only once', async () => {
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'side' });
    show(Notices, { place: 'floating' });
    await settle();
    const fresh = () => $('[data-notice]').classList.contains('animate-in');
    expect(fresh()).toBe(true);
    // The side bar's stack: 8 px of its own on both sides of its cards.
    const side = $('[data-notices="side"]');
    side.style.padding = '0 8px';
    vi.spyOn(side, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 400, 236, 100));
    window.dispatchEvent(new Event('resize'));
    const dialog = over('dialog');
    await settle();
    expect(shownIn()).toEqual(['floating']);
    const stack = $('[data-notices="floating"]');
    expect([stack.style.left, stack.style.width]).toEqual(['18px', '220px']);
    // It moved: it was there already.
    expect(fresh()).toBe(false);
    dialog();
    await settle();
    expect([shownIn(), fresh()]).toEqual([['side'], false]);
    // Without a side bar it is the window's own stack.
    layout.setSideBar(false);
    await settle();
    expect([stack.style.left, stack.style.width]).toEqual(['', '320px']);
  });

  it('waits unseen where a dialog leaves no card room beside it', async () => {
    vi.stubGlobal('innerHeight', 560);
    notices.push('error', 'The folder could not be opened');
    show(Notices, { place: 'floating' });
    show(Settling, { log: () => undefined, kind: 'form' });
    await settle();
    await click('#opener');
    await settle();
    const stack = $('[data-notices="floating"]');
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, value: 60 });
    Object.defineProperty(stack, 'scrollHeight', { configurable: true, value: 60 });
    vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 0, 320, 60));
    vi.spyOn($('[role="dialog"]'), 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 24, 852, 512));
    window.dispatchEvent(new Event('resize'));
    await settle();
    expect(stack.className).toMatch(/\binvisible\b/u);
    // A dialog with room under it.
    vi.spyOn($('[role="dialog"]'), 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 24, 852, 300));
    window.dispatchEvent(new Event('resize'));
    await settle();
    expect(stack.className).not.toMatch(/\binvisible\b/u);
    expect(stack.style.bottom).toBe(`${NOTICE_FOOT}px`);
  });

  it('sets no timer, empty or with an error that stays: the window stays idle', async () => {
    vi.useFakeTimers();
    layout.setSideBar(false);
    await vi.advanceTimersByTimeAsync(0);
    const before = vi.getTimerCount();
    show(Notices, { place: 'floating' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(before);
    const stack = $('[data-notices="floating"]');
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, value: 60 });
    const looks = vi.spyOn(stack, 'getBoundingClientRect');
    notices.push('error', 'The folder could not be opened');
    await vi.advanceTimersByTimeAsync(0);
    const placed = looks.mock.calls.length;
    expect(placed).toBeGreaterThan(0);
    // An hour of an error that waits to be closed: no timer, no look.
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(vi.getTimerCount()).toBe(before);
    expect(looks.mock.calls.length).toBe(placed);
  });

  it('places itself again when what it keeps clear, or what holds that, changes its size', async () => {
    vi.stubGlobal('ResizeObserver', Sizes);
    document.body.innerHTML =
      '<div data-measure="title-bar"></div><section id="chat"><div id="dock"><div id="composer"></div></div></section>';
    vi.spyOn($('[data-measure="title-bar"]'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 900, 44),
    );
    const composer = $('#composer');
    let top = 440;
    vi.spyOn(composer, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(70, top, 760, 544 - top),
    );
    mark(composer);
    vi.stubGlobal('innerHeight', 560);
    layout.setSideBar(false);
    show(Notices, { place: 'floating' });
    await settle();
    const stack = $('[data-notices="floating"]');
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, value: 52 });
    Object.defineProperty(stack, 'scrollHeight', { configurable: true, value: 52 });
    vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 0, 320, 52));
    notices.push('error', 'The folder could not be opened');
    await settle();
    expect(stack.style.bottom).toBe(`${560 - 440 + NOTICE_EDGE}px`);
    // It watches the stack, the composer and what holds it: the page's frame, not the body.
    expect(watched(stack)).toEqual(new Set([stack, composer, $('#dock'), $('#chat')]));
    expect(whatMoves()).toEqual(new Set([composer, $('#dock'), $('#chat')]));
    // The draft grows to ten lines.
    top = 340;
    await resized(composer);
    expect(stack.style.bottom).toBe(`${560 - 340 + NOTICE_EDGE}px`);
    // What holds it gets lower (the terminal opens under the chat): the composer moves with it.
    top = 240;
    await resized($('#chat'));
    expect(stack.style.bottom).toBe(`${560 - 240 + NOTICE_EDGE}px`);
    // Without a notice nothing is watched.
    clear();
    await settle();
    expect(watched(stack)).toEqual(new Set());
  });

  it('stands clear of what must not be covered as soon as that comes', async () => {
    vi.stubGlobal('ResizeObserver', Sizes);
    document.body.innerHTML = '<div data-measure="title-bar"></div><div id="commit"></div>';
    vi.spyOn($('[data-measure="title-bar"]'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 900, 44),
    );
    vi.spyOn($('#commit'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 500, 300, 36));
    vi.stubGlobal('innerHeight', 560);
    layout.setSideBar(false);
    show(Notices, { place: 'floating' });
    await settle();
    const stack = $('[data-notices="floating"]');
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, value: 52 });
    Object.defineProperty(stack, 'scrollHeight', { configurable: true, value: 52 });
    vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 0, 320, 52));
    notices.push('error', 'Push failed');
    await settle();
    expect(stack.style.bottom).toBe(`${NOTICE_FOOT}px`);
    // All of it has room: it does not scroll, so nothing cuts the card's shadow.
    expect(stack.className).toMatch(/\boverflow-visible\b/u);
    // The Git tab's commit button is drawn once its repository was read.
    mark($('#commit'));
    await settle();
    expect(stack.style.bottom).toBe(`${560 - 500 + NOTICE_EDGE}px`);
    expect(watched(stack).has($('#commit'))).toBe(true);
  });

  it('shows the newest when one comes', async () => {
    show(Notices, { place: 'side' });
    await settle();
    const stack = $('[data-notices="side"]');
    // What its place holds does not scroll: a box that scrolls would cut the cards' shadows.
    notices.push('error', 'Request 1 failed');
    await settle();
    expect(stack.className).toMatch(/\boverflow-visible\b/u);
    Object.defineProperty(stack, 'scrollHeight', { configurable: true, value: 520 });
    for (let i = 2; i <= 10; i++) notices.push('error', `Request ${i} failed`);
    await settle();
    expect(cards()).toHaveLength(10);
    expect(stack.scrollTop).toBe(520);
    // It scrolls in at most 60 % of the side bar's middle.
    expect(stack.className).toMatch(/\bmax-h-\[60%\]/u);
    expect(stack.className).toMatch(/\boverflow-y-auto\b/u);
  });

  it('of ten errors stays under the title bar and over the composer, and scrolls', async () => {
    document.body.innerHTML = '<div data-measure="title-bar"></div><div id="composer"></div>';
    vi.spyOn($('[data-measure="title-bar"]'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 900, 44),
    );
    vi.spyOn($('#composer'), 'getBoundingClientRect').mockReturnValue(new DOMRect(70, 440, 760, 104));
    mark($('#composer'));
    vi.stubGlobal('innerHeight', 560);
    layout.setSideBar(false);
    show(Notices, { place: 'floating' });
    await settle();
    const stack = $('[data-notices="floating"]');
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, value: 300 });
    Object.defineProperty(stack, 'scrollHeight', { configurable: true, value: 10 * 52 });
    vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 0, 320, 300));
    for (let i = 1; i <= 10; i++) notices.push('error', `Request ${i} failed`);
    await settle();
    await wait(30);
    // Over the composer (its top at 440), under the title bar (44 + 12).
    expect([stack.style.bottom, stack.style.maxHeight]).toEqual(['132px', `${440 - 12 - 56}px`]);
    expect(stack.className).toMatch(/\boverflow-y-auto\b/u);
  });
});

describe('without a side bar or over a dialog', () => {
  const stack = { left: 12, width: 320, height: 60 };
  const box = (left: number, top: number, right: number, bottom: number): Box => ({
    left,
    top,
    right,
    bottom,
  });
  const place = (height: number, viewport: number, keep: Box[]) =>
    noticePlace({ ...stack, height }, viewport, 56, keep);

  it('they stand at the foot, 8 px into the island over it', () => {
    expect(NOTICE_FOOT).toBe(16);
    expect(place(60, 900, [])).toEqual({ bottom: NOTICE_FOOT, max: 900 - NOTICE_FOOT - 56 });
    // Beside the composer of a wide window, and under one in the middle of a page.
    expect(place(60, 900, [box(340, 780, 1100, 884)])?.bottom).toBe(NOTICE_FOOT);
    expect(place(60, 900, [box(70, 400, 830, 520)])).toEqual({
      bottom: NOTICE_FOOT,
      max: 900 - NOTICE_FOOT - (520 + NOTICE_EDGE),
    });
  });

  it('over the composer, and over it on the terminal', () => {
    expect(place(60, 560, [box(70, 440, 830, 544)])?.bottom).toBe(120 + NOTICE_EDGE);
    const terminal = box(0, 690, 1440, 900);
    expect(place(60, 900, [terminal])?.bottom).toBe(210 + NOTICE_EDGE);
    // On the terminal they would cover the composer over it.
    expect(place(60, 900, [terminal, box(70, 570, 830, 674)])?.bottom).toBe(330 + NOTICE_EDGE);
  });

  it('where all of them do not fit, in the largest room for a card, and it scrolls', () => {
    expect(place(500, 560, [box(0, 300, 800, 560)])).toEqual({ bottom: 560 - 288, max: 288 - 56 });
    // Under a dialog in the middle there is more room than over it.
    expect(place(300, 900, [box(200, 200, 1240, 600)])).toEqual({
      bottom: NOTICE_FOOT,
      max: 900 - NOTICE_FOOT - (600 + NOTICE_EDGE),
    });
  });

  it('have no place where no card fits beside what must not be covered', () => {
    // Search in the smallest window leaves 40 px under it, and less over it.
    expect(place(120, 560, [box(130, 96, 770, 496)])).toBeNull();
    expect(NOTICE_ROOM).toBeGreaterThan(40);
    // Beside the rest they stand at the foot then, under the title bar.
    expect(wholeFoot(560, 56)).toEqual({ bottom: NOTICE_FOOT, max: 560 - NOTICE_FOOT - 56 });
  });

  it('only what shows is kept clear; over a dialog only the dialog', () => {
    document.body.innerHTML = `<div inert><p id="behind"></p></div>
      <p id="shown"></p><p id="hidden"></p><p id="unmarked"></p>`;
    const sized = (id: string, width: number) =>
      vi.spyOn($(`#${id}`), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, width));
    sized('behind', 100);
    sized('shown', 100);
    sized('hidden', 0);
    sized('unmarked', 100);
    for (const id of ['behind', 'shown', 'hidden']) mark($(`#${id}`));
    expect(keepClear()).toEqual([new DOMRect(0, 0, 100, 100)]);
    expect(whatMoves()).toEqual(new Set([$('#shown'), $('#hidden')]));
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div data-overlay="dialog" data-state="open"><div role="dialog" aria-modal="true" data-state="open" id="panel"></div></div>
       <div data-overlay="dialog" data-state="closed"><div role="dialog" aria-modal="true" data-state="closed" id="going"></div></div>`,
    );
    vi.spyOn($('#panel'), 'getBoundingClientRect').mockReturnValue(new DOMRect(190, 130, 520, 300));
    sized('going', 400);
    expect(keepClear()).toEqual([new DOMRect(190, 130, 520, 300)]);
    expect(whatMoves()).toEqual(new Set([$('#panel'), $('#panel').parentElement]));
    document.body.innerHTML = '';
  });
});

describe('what they never cover', () => {
  it('is marked where it is drawn: the composer, the terminal, a commit’s message and button', () => {
    const sources = import.meta.glob<string>('/src/lib/components/**/*.svelte', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    const marked = Object.entries(sources)
      .filter(([, text]) => /\{@attach keepsClear\}/u.test(text))
      .map(([path]) => path.replace('/src/lib/components/', ''))
      .sort();
    expect(marked).toEqual([
      'composer/PromptBox.svelte',
      'git/CommitBlock.svelte',
      'shell/TerminalPlace.svelte',
    ]);
  });
});
