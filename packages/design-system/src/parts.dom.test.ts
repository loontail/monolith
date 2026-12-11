// Tabs, folding cards, edges, questions, notices and diffs with keys and clicks.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { overlays } from './base/overlays.svelte';
import { $, all, cleanup, click, focused, press, show, trusted } from './dom';
import Parts from './fixtures/Parts.svelte';
import type { DiffLine } from './types';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeEach(() => void (seen = []));
afterEach(cleanup);

const button = (name: string) => {
  const el = all('button').find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);
  if (!el) throw new Error(`no button ${name}`);
  return el as HTMLButtonElement;
};

describe('tabs', () => {
  const picked = () => all('[role="tab"]').map((t) => t.getAttribute('aria-selected'));

  it('are one stop for Tab, and the arrows move and switch', async () => {
    show(Parts, { part: 'tabs', log });
    expect($('[role="tablist"]').getAttribute('aria-label')).toBe('Context');
    expect(all('[role="tab"]').map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    expect(all('[role="tab"]').map((t) => t.getAttribute('aria-controls'))).toEqual([
      'panel',
      'panel',
      'panel',
    ]);
    all('[role="tab"]')[0]?.focus();
    await press('ArrowRight');
    expect(focused()).toBe('Usage');
    expect(picked()).toEqual(['false', 'true', 'false']);
    expect($('#panel').textContent).toBe('usage');
    await press('Home');
    expect(picked()).toEqual(['true', 'false', 'false']);
  });

  it('that cannot be used are reached and say why, and do not switch', async () => {
    show(Parts, { part: 'tabs', log });
    all('[role="tab"]')[0]?.focus();
    await press('End');
    expect(focused()).toBe('Log');
    expect(document.activeElement?.getAttribute('aria-description')).toBe('Nothing was logged');
    expect(picked()).toEqual(['true', 'false', 'false']);
    await click(all('[role="tab"]')[2] as HTMLElement);
    expect(picked()).toEqual(['true', 'false', 'false']);
  });

  it('with a listener show what the parent says', async () => {
    show(Parts, { part: 'tabs-held', log });
    await click(all('[role="tab"]')[1] as HTMLElement);
    expect(seen).toEqual(['usage']);
    expect(picked()).toEqual(['true', 'false', 'false']);
    // Focus that a closed dialog hands back asks for nothing; the keys do, once.
    all('[role="tab"]')[0]?.focus();
    all('[role="tab"]')[1]?.focus();
    expect(seen).toEqual(['usage']);
    all('[role="tab"]')[0]?.focus();
    await press('ArrowRight');
    expect(seen).toEqual(['usage', 'usage']);
    expect(focused()).toBe('Usage');
  });
});

describe('an edge', () => {
  const edge = () => $('[role="separator"]');
  const value = () => Number(edge().getAttribute('aria-valuenow'));
  const pointer = (type: string, x: number, y = 0, more: PointerEventInit = {}) => {
    edge().dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        ...more,
      }),
    );
    flushSync();
  };
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = () => undefined;
  });

  it('is a separator with its value, and moves with the arrows, Home and End', async () => {
    show(Parts, { part: 'resize', log });
    expect(edge().getAttribute('aria-orientation')).toBe('vertical');
    expect([edge().getAttribute('aria-valuemin'), edge().getAttribute('aria-valuemax')]).toEqual([
      '200',
      '400',
    ]);
    edge().focus();
    await press('ArrowRight');
    expect(value()).toBe(316);
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(value()).toBe(284);
    await press('End');
    await press('ArrowRight');
    expect(value()).toBe(400);
    await press('Home');
    expect(value()).toBe(200);
    // Nothing moved at the end: nothing to keep.
    expect(seen).toEqual(['end 316', 'end 300', 'end 284', 'end 400', 'end 200']);
    const other = await press('ArrowUp');
    expect(other.defaultPrevented).toBe(false);
    // The caller's own keys are heard, too.
    await press('F2');
    expect(seen.at(-1)).toBe('own F2');
  });

  it('is dragged inside its limits, and kept once, at the end', () => {
    show(Parts, { part: 'resize', log });
    pointer('pointerdown', 100);
    pointer('pointermove', 150);
    expect(value()).toBe(350);
    pointer('pointermove', 900);
    expect(value()).toBe(400);
    pointer('pointermove', 120);
    expect(seen).toEqual([]);
    pointer('pointerup', 120);
    pointer('lostpointercapture', 120);
    expect(seen).toEqual(['end 320']);
    pointer('pointermove', 400);
    expect(value()).toBe(320);
    // Another button of the mouse drags nothing.
    pointer('pointerdown', 100, 0, { button: 2 });
    pointer('pointermove', 180);
    expect(value()).toBe(320);
  });

  it('goes back with a double click', () => {
    show(Parts, { part: 'resize', log });
    edge().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    flushSync();
    expect(value()).toBe(280);
    expect(seen).toEqual(['end 280']);
  });

  it('with a listener asks its parent, and after it a part grows the other way', async () => {
    show(Parts, { part: 'resize-held', log });
    expect(edge().getAttribute('aria-orientation')).toBe('horizontal');
    edge().focus();
    await press('ArrowUp');
    expect(seen).toEqual(['change 316']);
    expect(value()).toBe(300);
  });
});

describe('a card that folds', () => {
  it('opens and closes by its label', async () => {
    show(Parts, { part: 'fold', log });
    expect(all('#inside')).toHaveLength(1);
    await click(button('Instructions'));
    expect(all('#inside')).toHaveLength(0);
    expect(button('Instructions').getAttribute('aria-expanded')).toBe('false');
    await click(button('Instructions'));
    expect(all('#inside')).toHaveLength(1);
  });

  it('with a listener shows what the parent says', async () => {
    show(Parts, { part: 'fold', log });
    await click(button('Held'));
    expect(seen).toEqual(['fold false']);
    expect(all('#held')).toHaveLength(1);
  });
});

describe('rows of which one is the answer', () => {
  const chosen = () => all('[role="radio"]').map((r) => r.getAttribute('aria-checked'));

  it('are radios: one stop, the arrows choose, a click anywhere on the row does', async () => {
    show(Parts, { part: 'options', log });
    expect($('[role="radiogroup"]').getAttribute('aria-label')).toBe('Auth method');
    expect(chosen()).toEqual(['true', 'false', 'false']);
    all('[role="radio"]')[0]?.focus();
    await press('ArrowDown');
    expect(chosen()).toEqual(['false', 'true', 'false']);
    await click(all('[role="radio"]')[0] as HTMLElement);
    expect(chosen()).toEqual(['true', 'false', 'false']);
    await click(all('[role="radio"]')[2] as HTMLElement);
    expect(chosen()).toEqual(['true', 'false', 'false']);
    expect(all('[role="radio"]')[2]?.getAttribute('aria-description')).toBe('Set by your organization');
  });
});

describe('a question of a page', () => {
  it('takes a no at once and a yes once it was on screen, a click of the user each', async () => {
    show(Parts, { part: 'question', log });
    expect(button('Allow').disabled).toBe(true);
    await trusted(button('Allow'));
    await click(button('Block'));
    expect(seen).toEqual(['no']);
    await wait(140);
    flushSync();
    expect(button('Allow').disabled).toBe(false);
    await click(button('Allow'));
    await trusted(button('Allow'), 2);
    expect(seen).toEqual(['no']);
    await trusted(button('Allow'));
    expect(seen).toEqual(['no', 'yes']);
    await click($('[role="checkbox"]'));
    await trusted(button('Allow'));
    expect(seen).toEqual(['no', 'yes', 'yes, always']);
  });

  it('takes no focus, and Esc and Enter elsewhere answer nothing', async () => {
    show(Parts, { part: 'question', log });
    expect(document.activeElement).toBe(document.body);
    $('#elsewhere').focus();
    await wait(140);
    await press('Enter');
    await press('Escape');
    expect(seen).toEqual([]);
    expect(focused()).toBe('elsewhere');
    expect(overlays.list).toEqual([]);
  });
});

describe('a notice of an outcome', () => {
  it('is in the registry while it is shown, and closes by its button', async () => {
    show(Parts, { part: 'notice', log });
    expect(overlays.list.map((o) => [o.kind, o.radius])).toEqual([['notice', 10]]);
    // Nothing that closes menus closes it.
    overlays.closeFloating();
    expect(seen).toEqual([]);
    await click(button('Undo'));
    await click(button('Close'));
    expect(seen).toEqual(['undo', 'close']);
    await cleanup();
    expect(overlays.list).toEqual([]);
  });
});

describe('a diff', () => {
  const rows = (n: number): DiffLine[] =>
    Array.from({ length: n }, (_, i) => ({ kind: 'context', old: i + 1, new: i + 1, text: `line ${i}` }));
  const drawn = () => all('[data-diff]').length;

  it('comes in pieces, at its whole height from the start', async () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
    try {
      show(Parts, { part: 'diff', log, rows: rows(100) });
      const counts = [drawn()];
      expect(all('[role="group"] > div')[1]?.getAttribute('style')).toContain('60 * var(--lh-code)');
      while (frames.length > 0) {
        frames.splice(0).forEach((f) => f(0));
        flushSync();
        counts.push(drawn());
      }
      expect(counts).toEqual([40, 80, 100]);
      expect(all('[role="group"] > div')).toHaveLength(1);
    } finally {
      raf.mockRestore();
    }
  });

  it('is cut at its cap until all of it is asked for, and keeps its own style', async () => {
    show(Parts, { part: 'diff', log, rows: rows(30), cap: 10 });
    expect(drawn()).toBe(10);
    expect($('[role="group"]').getAttribute('style')).toContain('color: red');
    button('Show all').focus();
    await click(button('Show all'));
    expect(drawn()).toBe(30);
    // The button went; the focus is on the first row that came in its place.
    expect(focused()).toContain('line 10');
    (document.activeElement as HTMLElement).blur();
    expect(all('[role="group"] [tabindex]')).toEqual([]);
  });

  it('says which fold was asked for', async () => {
    const fold: DiffLine = { kind: 'fold', from: 3, count: 40, text: '40 unchanged lines' };
    show(Parts, { part: 'diff', log, rows: [...rows(2), fold, ...rows(2)] });
    await click(button('40 unchanged lines'));
    expect(seen).toEqual(['unfold 2']);
  });

  describe('of a file of code', () => {
    const code: DiffLine[] = [
      { kind: 'context', old: 1, new: 1, text: 'fn resize(cols: u16) {' },
      { kind: 'del', old: 2, new: null, text: '    self.pty.resize(cols);' },
      { kind: 'add', old: null, new: 2, text: '    if cols > 0 { return; }' },
      { kind: 'context', old: 3, new: 3, text: '}' },
    ];
    /** The words drawn in a role. */
    const role = (name: string) => all(`.syn-${name}`).map((el) => el.textContent?.trim());

    it('is in the editor’s colours, every line of it, its unchanged ones in the text’s colour', async () => {
      show(Parts, { part: 'diff', log, rows: code, path: 'src/session.rs' });
      await vi.waitFor(() => expect(role('function')).toEqual(['resize']), { timeout: 5000 });
      expect(role('type')).toEqual(['u16']);
      expect(role('method')).toEqual(['resize']);
      expect(role('property')).toEqual(['pty']);
      expect(role('control')).toEqual(['if', 'return']);
      expect(all('[data-diff="context"]').every((row) => row.classList.contains('text-fg'))).toBe(true);
    });

    it('is plain without a file, or of one the editor has no grammar for', async () => {
      show(Parts, { part: 'diff', log, rows: code });
      await wait(300);
      expect(all('[class^="syn-"]')).toEqual([]);
      expect(all('[data-diff="context"]').every((row) => row.classList.contains('text-faint'))).toBe(true);
      cleanup();
      show(Parts, { part: 'diff', log, rows: code, path: 'notes.unknown-kind' });
      await wait(300);
      expect(all('[class^="syn-"]')).toEqual([]);
    });
  });
});

describe('an error', () => {
  it('unfolds its raw message, which can be copied', async () => {
    const copied: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: (words: string) => Promise.resolve(void copied.push(words)) },
    });
    try {
      show(Parts, { part: 'error', log });
      expect(document.body.textContent).not.toContain('E_RAW');
      await click(button('Details'));
      expect($('pre').textContent).toBe('E_RAW 17');
      await click(button('Copy'));
      expect(copied).toEqual(['E_RAW 17']);
      expect(button('Copy').querySelector('svg.lucide-check')).not.toBeNull();
      await click(button('Details'));
      expect(all('pre')).toEqual([]);
      await click(button('Try again'));
      expect(seen).toEqual(['again']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a block of code', () => {
  it('copies its code; what failed is not called copied', async () => {
    let refuse = true;
    const copied: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: {
        writeText: (words: string) =>
          refuse ? Promise.reject(new Error('busy')) : Promise.resolve(void copied.push(words)),
      },
    });
    const checked = () => $('button').querySelector('svg.lucide-check') !== null;
    try {
      show(Parts, { part: 'code', log });
      expect($('button').getAttribute('aria-label')).toBe('Copy');
      await click($('button'));
      expect(checked()).toBe(false);
      refuse = false;
      await click($('button'));
      expect(copied).toEqual(['let x = 1;']);
      expect(checked()).toBe(true);
      expect($('button').getAttribute('aria-label')).toBe('Copy');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
