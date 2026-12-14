// A head's path (`Crumbs`, `Crumb`): its separators, its steps that are quiet links and those that
// are words, and how far a separator moves to stand as far from the ink on each side of it.
// scripts/ui/crumbs.mjs measures the ink where the app draws it.

import { afterEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, show } from './dom';
import { shiftOf, translateOf } from './crumbs';
import Paths from './fixtures/Paths.svelte';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);

afterEach(async () => {
  seen = [];
  await cleanup();
});

const path = (name: string) => $(`[data-path="${name}"]`);
const parts = (name: string) =>
  [...path(name).children].map((el) =>
    el.hasAttribute('data-crumb-sep')
      ? `sep ${el.textContent.trim() || 'chevron'}`
      : el.getAttribute('data-crumb'),
  );

describe('a head’s path', () => {
  it('has a separator before each step but the first, which a screen reader does not read', () => {
    show(Paths, { log });
    expect(parts('folders')).toEqual(['words', 'sep chevron', 'link', 'sep chevron', 'words']);
    expect(parts('picker')).toEqual([null, 'sep /', 'link']);
    for (const sep of all('[data-crumb-sep]')) expect(sep.getAttribute('aria-hidden')).toBe('true');
  });

  it('makes a step that does something a link with nothing round its words, a chevron where it opens a picker', async () => {
    show(Paths, { log });
    const picker = path('picker').querySelector<HTMLElement>('[data-crumb="link"]');
    expect(picker?.tagName).toBe('BUTTON');
    expect(picker?.getAttribute('aria-label')).toBe('Repository: atlas');
    expect(picker?.querySelectorAll('svg')).toHaveLength(2);
    expect(picker?.querySelector('[data-cut-text]')?.textContent.trim()).toBe('atlas');
    const folder = path('folders').querySelector<HTMLElement>('[data-crumb="link"]');
    expect(folder?.querySelector('svg')).toBeNull();
    if (picker && folder) {
      await click(picker);
      await click(folder);
    }
    expect(seen).toEqual(['picker', 'runtime']);
  });

  it('keeps a step that does nothing as words', () => {
    show(Paths, { log });
    const words = $('[data-words]');
    expect(words.tagName).toBe('SPAN');
    expect(words.dataset.crumb).toBe('words');
    expect(words.querySelector('button')).toBeNull();
    expect(words.previousElementSibling?.textContent.trim()).toBe('/');
  });
});

describe('a separator between the ink of its neighbours', () => {
  it('moves by half of how much more room there is after its ink than before it', () => {
    // 6 px before its ink, 8 after: a pixel to the right.
    expect(shiftOf(10, [16, 20], 28)).toBe(1);
    // 7 before, 5 after: a pixel to the left.
    expect(shiftOf(10, [17, 21], 26)).toBe(-1);
    expect(shiftOf(10, [16, 20], 26)).toBe(0);
  });

  it('lands where the row puts it, whatever moved it before', () => {
    // 6.5 px before its ink, 7 after: a quarter of a pixel to the right.
    expect(translateOf(10, [16.5, 20], 27, 0)).toBe('0.25px');
    // Measured again while an earlier measure (of fonts still loading) had moved it, or where it goes.
    expect(translateOf(10, [16.79, 20.29], 27, 0.29)).toBe('0.25px');
    expect(translateOf(10, [14.5, 18], 27, -2)).toBe('0.25px');
    expect(translateOf(10, [16.75, 20.25], 27, 0.25)).toBe('0.25px');
    // Less than a twentieth of a pixel: none, also where it was moved before.
    expect(translateOf(10, [16, 20], 26.08, 0)).toBe('');
    expect(translateOf(10, [16.3, 20.3], 26.08, 0.3)).toBe('');
  });
});
