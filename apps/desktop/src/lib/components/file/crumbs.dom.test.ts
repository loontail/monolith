// A file's name and its folders in a header: the name stays whole while the folders give way, the
// first ones first and each one whole, to "…", then "…" too; with nothing left the name is what is
// cut.

import { createRawSnippet, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, measureCuts, resizeCuts, settle, show } from '@monolith/design-system/dom';
import CrumbsOf from './FileCrumbs.svelte';

const FileCrumbs = CrumbsOf as unknown as Component<Record<string, unknown>>;

/** What each part needs, px, as the ruler measures it; and the room of the header. */
const WIDTHS: Record<string, number> = { name: 200, more: 12, step: 14, crumb: 40 };
let room = 600;

const CRUMBS = ['docs', 'ai', 'modules', 'packages'].map((name, i, names) => ({
  name,
  path: names.slice(0, i + 1).join('/'),
}));

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = WIDTHS[this.hasAttribute('data-crumb-sep') ? 'step' : (this.dataset.ruler ?? '')] ?? 0;
    return { width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('[data-file-crumbs]') ? room : 0;
  });
});
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

const words = () =>
  all('[data-folders] > *')
    .map((el) => el.textContent?.trim())
    .filter(Boolean);

async function header(width: number) {
  room = width;
  show(FileCrumbs, {
    title: createRawSnippet(() => ({ render: () => '<span data-name>hermes-booking-calendar.md</span>' })),
    text: 'hermes-booking-calendar.md',
    crumbs: CRUMBS,
    folder: CRUMBS.at(-1)?.path ?? '',
    onreveal: () => {},
    'data-folders': '',
  });
  await settle();
}

describe('the folders of a file’s header', () => {
  it('all show where there is room', async () => {
    await header(600);
    expect(words()).toEqual(['docs', 'ai', 'modules', 'packages']);
  });

  it('give way from the first one, each whole, the nearest one last', async () => {
    // 300: the name 200, 100 left; "…" › "packages" is 66.
    await header(300);
    expect(words()).toEqual(['…', 'packages']);
    expect(all('[data-file-crumbs-more]')[0]?.dataset.fileCrumbsMore).toBe('3');
  });

  it('end as "…" alone while it fits beside the whole name', async () => {
    await header(220);
    expect(words()).toEqual(['…']);
    expect(all('[data-file-crumb]')).toHaveLength(0);
  });

  it('go, "…" too, before the name gives way: the name is never cut beside a lone "…"', async () => {
    measureCuts(() => room);
    // 205: the name 200, 5 left, under the 12 of "…".
    await header(205);
    expect(all('[data-folders]')).toHaveLength(0);
    expect(all('[data-file-crumbs-more], [data-file-crumb]')).toHaveLength(0);
    expect(all('[data-name]')).toHaveLength(1);
    // A wider header has them again.
    await resizeCuts(() => (room = 300));
    expect(words()).toEqual(['…', 'packages']);
  });
});
