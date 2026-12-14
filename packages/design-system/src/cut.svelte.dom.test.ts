// A cut text: whole until its room is known, then cut with the ellipsis against its last word, the
// rest on the line unseen; it follows its room, its text and its font, and a thousand rows are cut
// in one pass that reads no layout.

import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureWith, widthsOf } from './cut';
import { $ as one, all, cleanup, measureCuts, resizeCuts, settle, show } from './dom';
import CutList from './fixtures/CutList.svelte';

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

const TITLE = 'Monolith Git host browser sign-in';
/** Its first 26 characters and the ellipsis, at 7 px each: "Monolith Git host browser " and "…". */
const ROOM = 189;

/** What a cut text shows: its words, then the ellipsis where it has one. */
function seen(el: HTMLElement): string {
  const words = (node: Node): string =>
    [...node.childNodes]
      .map((child) =>
        child.nodeType === Node.TEXT_NODE
          ? (child.textContent ?? '')
          : child instanceof HTMLElement && child.classList.contains('mark')
            ? '…'
            : child instanceof HTMLElement && child.tagName === 'BDI'
              ? words(child)
              : '',
      )
      .join('');
  return words(el);
}

describe('a cut text', () => {
  it('is the whole text under CSS truncation until something measures it', async () => {
    show(CutList, { texts: [TITLE] });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.dataset.cut).toBeUndefined();
    expect(text.textContent).toBe(TITLE);
    expect(text.className).toMatch(/\bblock\b.*\bmin-w-0\b.*\btruncate\b/u);
    expect(text.getAttribute('dir')).toBe('auto');
  });

  it('cuts with its ellipsis right against the last word, the rest on the line and read, unseen', async () => {
    measureCuts(() => ROOM);
    show(CutList, { texts: [TITLE] });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.dataset.cut).toBe('end');
    expect(seen(text)).toBe('Monolith Git host browser…');
    // The whole text is still there, for a selection, a copy and a screen reader.
    expect(text.textContent).toBe(TITLE);
    expect(text.querySelector('.mark')?.getAttribute('aria-hidden')).toBe('true');
    expect(text.querySelector('.hidden-part')?.textContent).toBe(' sign-in');
    // Its owner knows.
    expect(one('[data-first-cut]').dataset.firstCut).toBe('true');
  });

  it('cuts a path at its start, the separator before its tail kept, its text left to right', async () => {
    measureCuts(() => 65);
    show(CutList, { texts: ['C:/src/atlas/docs/ai'], at: 'start' });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.dataset.cut).toBe('start');
    expect(text.querySelector('bdi')?.getAttribute('dir')).toBe('ltr');
    expect(seen(text)).toBe('…/docs/ai');
    expect(text.textContent).toBe('C:/src/atlas/docs/ai');
  });

  it('stands at its box’s start where it is asked to, the ellipsis first, the whole text read', async () => {
    measureCuts(() => 65);
    show(CutList, { texts: ['C:/src/atlas/docs/ai', 'docs/ai'], at: 'start', align: 'start' });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.dataset.cut).toBe('start');
    expect(text.dataset.cutAlign).toBe('start');
    // Left to right from its start: no right-to-left box that would push it to its end.
    expect(text.className).not.toContain('[direction:rtl]');
    expect(seen(text)).toBe('…/docs/ai');
    // The ellipsis has its own room, before what shows; what does not show is off the line, still
    // there for a selection, a copy and a screen reader.
    const bdi = text.querySelector('bdi');
    expect(
      [...(bdi?.children ?? [])].map((el) => el.className.split(' ').filter((c) => !c.startsWith('svelte-'))),
    ).toEqual([['gone'], ['mark', 'own']]);
    expect(text.textContent).toBe('C:/src/atlas/docs/ai');
    // One that fits is as without it.
    const whole = one('[data-cut-row="1"]');
    expect([whole.dataset.cut, whole.dataset.cutAlign, whole.textContent]).toEqual([
      undefined,
      undefined,
      'docs/ai',
    ]);
    expect(whole.className).toContain('[direction:rtl]');
  });

  it('says its whole text as its tooltip only while it is cut, and follows its room', async () => {
    measureCuts(() => ROOM);
    show(CutList, { texts: [TITLE], tip: true });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.dataset.tip).toBe(TITLE);
    await resizeCuts(() => 400);
    expect([text.dataset.cut, text.dataset.tip, seen(text)]).toEqual([undefined, undefined, TITLE]);
    expect(one('[data-first-cut]').dataset.firstCut).toBe('false');
    await resizeCuts(() => 126);
    expect(seen(text)).toBe('Monolith Git host…');
  });

  it('keeps a line of code as it is: its indentation, its runs of spaces; none before its ellipsis', async () => {
    // 27 places of 7 px: 26 characters and the ellipsis.
    measureCuts(() => 189);
    show(CutList, { texts: ['    let size = clamp(cols,  rows, limits);'], pre: true });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(text.className).toMatch(/\bwhitespace-pre\b/u);
    // 26 characters end on "clamp(cols, ": its space and comma go, the indentation stays.
    expect(seen(text)).toBe('    let size = clamp(cols…');
    expect(text.textContent).toBe('    let size = clamp(cols,  rows, limits);');
  });

  it('follows its text', async () => {
    measureCuts(() => ROOM);
    const props = $state({ texts: [TITLE] });
    show(CutList, props);
    await settle();
    props.texts = ['Short'];
    await settle();
    expect(seen(one('[data-cut-row="0"]'))).toBe('Short');
    props.texts = ['Review the latest merge - conflicts first'];
    await settle();
    expect(seen(one('[data-cut-row="0"]'))).toBe('Review the latest merge…');
  });

  it('follows its font: a style or class that changes it is measured again', async () => {
    measureCuts(() => ROOM);
    measureWith((font) => (text) => [...text].length * (font.includes(' 700 ') ? 10 : 7));
    show(CutList, { texts: [TITLE] });
    await settle();
    const text = one('[data-cut-row="0"]');
    expect(seen(text)).toBe('Monolith Git host browser…');
    text.style.fontWeight = '700';
    await settle();
    // 18 places of 10 px: "Monolith Git host " and the ellipsis.
    expect(seen(text)).toBe('Monolith Git host…');
  });

  it('does not keep a false font correction when a resize precedes the cut check', async () => {
    measureCuts(() => ROOM);
    const box = { width: ROOM };
    layOut(box);
    show(CutList, { texts: [TITLE] });
    await Promise.resolve();
    flushSync();
    const row = one('[data-cut-row="0"]');
    expect(seen(row)).toBe('Monolith Git host browser…');

    // The box has shrunk by the next frame, but the observer has yet to report the new width.
    box.width = 126;
    await settle();
    await resizeCuts(() => box.width);
    expect(seen(row)).toBe('Monolith Git host…');
  });

  it('moves its cut in where the page draws the ellipsis past the room', async () => {
    measureCuts(() => ROOM);
    // The page's letters are 11 px wider in all than the canvas says (digits of tabular-nums).
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(ROOM);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const left = this.classList.contains('mark')
        ? (this.previousSibling?.textContent?.length ?? 0) * 7 + 11
        : 0;
      const width = this.classList.contains('mark') ? 0 : ROOM;
      return { left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 } as DOMRect;
    });
    show(CutList, { texts: [TITLE] });
    await settle();
    await settle();
    // 24 characters, 11 px over and the ellipsis: 186 of 189.
    expect(seen(one('[data-cut-row="0"]'))).toBe('Monolith Git host browse…');
  });
});

/**
 * The page's layout where nothing is laid out: every cut text's box `box.width` px wide and its whole
 * text as wide as `perChar` px a character (its hidden part stays on the line), an ellipsis's mark
 * where its words end.
 */
function layOut(box: { width: number }, perChar: (text: string) => number = (text) => text.length * 7): void {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box.width);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => box.width);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return perChar(this.textContent ?? '');
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const mark = this.classList.contains('mark');
    const left = mark ? (this.previousSibling?.textContent?.length ?? 0) * 7 : 0;
    const width = mark ? 0 : box.width;
    return { left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0 } as DOMRect;
  });
}

describe('a text the page lays out whole', () => {
  it('is not cut where the canvas measures it wider than the page draws it', async () => {
    measureCuts(() => ROOM);
    // The page lays the title out in its room (digits of tabular-nums narrower than the canvas's).
    layOut({ width: ROOM }, () => ROOM);
    show(CutList, { texts: [TITLE] });
    await settle();
    await settle();
    const row = one('[data-cut-row="0"]');
    expect(row.hasAttribute('data-cut')).toBe(false);
    expect(seen(row)).toBe(TITLE);
  });

  it('is whole in its first picture where the canvas takes it a hair wider than its room', async () => {
    // "Working" is 49 px by canvas widths, its box as wide as the page lays it out: 48.5 (a count, a
    // time in `tabular-nums`, as wide as its own text).
    measureCuts(() => 48.5);
    layOut({ width: 48 }, () => 48);
    show(CutList, { texts: ['Working', 'Working!'] });
    // The observer tells its room; what it draws then is its first picture.
    await Promise.resolve();
    flushSync();
    const row = one('[data-cut-row="0"]');
    expect(row.hasAttribute('data-cut')).toBe(false);
    expect(seen(row)).toBe('Working');
    // More than a hair over: cut, as the canvas says.
    expect(one('[data-cut-row="1"]').dataset.cut).toBe('end');
    await settle();
    expect(row.hasAttribute('data-cut')).toBe(false);
  });

  it('measures digits of `tabular-nums` as the page lays them out', () => {
    measureWith(null);
    // Every character 5 px on the canvas; the page lays out ten tabular digits 80 px wide.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          font: '',
          measureText: (text: string) => ({ width: [...text].length * 5 }),
        }) as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = /^[0-9]{10}$/u.test(this.textContent ?? '') ? 80 : 0;
      return { left: 0, right: width, width, top: 0, bottom: 20, height: 20, x: 0, y: 0 } as DOMRect;
    });
    const font = '13px "Geist Variable", sans-serif';
    expect(widthsOf(`${font}|||tabular-nums`)?.('1:22 · 3k')).toBe(4 * 8 + 5 * 5);
    expect(widthsOf(`${font}|||`)?.('1:22 · 3k')).toBe(9 * 5);
    // Nothing of the page's probe is left behind.
    expect(document.body.children).toHaveLength(0);
  });

  it('is told apart from the next text: a cut checked after its text went on leaves the next ones as they are', async () => {
    measureCuts(() => ROOM);
    layOut({ width: ROOM });
    const props = $state({ texts: [TITLE] });
    show(CutList, props);
    await Promise.resolve();
    flushSync();
    const row = one('[data-cut-row="0"]');
    expect(row.dataset.cut).toBe('end');
    // A live line goes on before the frame its cut is checked in: the page lays out the new, short
    // text whole, which says nothing of the title's cut.
    props.texts = ['Short'];
    flushSync();
    await settle();
    props.texts = ['Monolith Git host browser sign'];
    await settle();
    expect(seen(row)).toBe('Monolith Git host browser…');
  });

  it('is measured against the room the page gives it now, not the one of its last, shorter text', async () => {
    measureCuts(() => 49);
    const box = { width: 49 };
    layOut(box);
    const props = $state({ texts: ['Working'] });
    show(CutList, props);
    await settle();
    const row = one('[data-cut-row="0"]');
    // The text grows: cut to the old room until the observer tells the new one, by when the page has
    // laid the box out as wide as the whole text.
    props.texts = ['Running cargo test -p monolith'];
    flushSync();
    expect(row.dataset.cut).toBe('end');
    box.width = 210;
    await settle();
    expect(seen(row)).toBe('Running cargo test -p monolith');
    // Then other words beside it take some of its room.
    box.width = ROOM;
    await resizeCuts(() => ROOM);
    await settle();
    expect(seen(row)).toBe('Running cargo test -p mono…');
  });
});

describe('a cut text in a view kept behind another tab', () => {
  it('reads no style while it is kept, and is cut for the room it has once it shows', async () => {
    measureCuts(() => 400);
    show(CutList, { texts: [TITLE] });
    await settle();
    const row = one('[data-cut-row="0"]');
    expect(seen(row)).toBe(TITLE);
    const view = one('[data-first-cut]');
    view.setAttribute('data-kept', '');
    await settle();
    const style = vi.spyOn(window, 'getComputedStyle');
    // The page's look changes and its room narrows while it is kept: nothing is read, nothing cut.
    document.documentElement.setAttribute('data-look-probe', 'large');
    await resizeCuts(() => ROOM);
    await settle();
    expect(style.mock.calls.filter(([el]) => view.contains(el))).toHaveLength(0);
    expect(seen(row)).toBe(TITLE);
    // It shows: its font is read, and it is cut for its room.
    view.removeAttribute('data-kept');
    await settle();
    expect(style.mock.calls.some(([el]) => el === row)).toBe(true);
    expect(seen(row)).toBe('Monolith Git host browser…');
    document.documentElement.removeAttribute('data-look-probe');
  });
});

describe('a thousand cut texts', () => {
  it('are cut in one pass that reads no layout, under a millisecond each', async () => {
    const words = ['Fix', 'the', 'Git', 'host', 'browser', 'sign-in', 'flow', 'for', 'tabs', 'pills'];
    const texts = Array.from({ length: 1000 }, (_, i) =>
      Array.from({ length: 3 + (i % 8) }, (_, j) => words[(i + j * 3) % words.length]).join(' '),
    );
    measureCuts(() => 150);
    const reads = [
      vi.spyOn(Element.prototype, 'getBoundingClientRect'),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get'),
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get'),
      vi.spyOn(Element.prototype, 'scrollWidth', 'get'),
    ];
    show(CutList, { texts });
    // The observer tells every row its room at once; each is cut and drawn.
    const start = performance.now();
    await Promise.resolve();
    flushSync();
    const took = performance.now() - start;
    const cut = all('[data-cut]').length;
    expect(cut).toBe(texts.filter((text) => text.length * 7 > 150).length);
    expect(cut).toBeGreaterThan(400);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    // happy-dom draws far slower than a browser; still well under a frame's worth for each row.
    expect(took / texts.length).toBeLessThan(1);
  });
});
