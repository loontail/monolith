// The words of a card's row (ItemRow) and of a row that hangs off it (KidRow) are cut with their
// ellipsis right after what fits, never after a space, whole in their tooltip while they are; a row
// that says why it is off keeps that as its only tooltip. A name and its value, and a plate under
// the composer's details, are cut the same way.

import { createRawSnippet, type Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { $ as one, all, cleanup, measureCuts, settle, show } from './dom';
import ItemRow from './ItemRow.svelte';
import KeyValueRow from './KeyValueRow.svelte';
import KidRow from './KidRow.svelte';
import FileRow from './FileRow.svelte';
import Plate from './Plate.svelte';
import type { ItemRowProps, KidRowProps } from './types';

afterEach(cleanup);

const showItem = (props: ItemRowProps) =>
  show(ItemRow as unknown as Component<Record<string, unknown>>, { ...props });
const showKid = (props: KidRowProps) =>
  show(KidRow as unknown as Component<Record<string, unknown>>, { ...props });

/** What a cut text shows: its words, then the ellipsis where it has one. */
const seen = (el: Element): string =>
  [...el.childNodes]
    .map((child) =>
      child.nodeType === Node.TEXT_NODE
        ? (child.textContent ?? '')
        : child instanceof HTMLElement && child.classList.contains('mark')
          ? '…'
          : '',
    )
    .join('');

/** The row's cut texts, in order: its `i`th. */
function cutText(i: number): HTMLElement {
  const el = all('[data-cut-text]')[i];
  if (!el) throw new Error(`no cut text ${i}`);
  return el;
}

describe('a row of a card', () => {
  it('cuts its name and its second line flush, each whole in its tooltip', async () => {
    // 22 places of 7 px: 21 characters and the ellipsis.
    measureCuts(() => 154);
    showItem({
      title: 'Compare every account with its entries',
      detail: 'Failed in Compare the entries, phase 2 of 3',
      value: '0:42',
    });
    await settle();
    const [title, detail] = [cutText(0), cutText(1)];
    expect(seen(title)).toBe('Compare every account…');
    expect(title.dataset.tip).toBe('Compare every account with its entries');
    expect(seen(detail)).toBe('Failed in Compare the…');
    // What fits is not cut and has no tooltip.
    const value = one('[data-value]');
    expect([seen(value), value.dataset.tip]).toEqual(['0:42', undefined]);
  });

  it('lets where it comes from give way first, and says why it is off as its only tooltip', async () => {
    measureCuts(() => 154);
    showItem({ title: 'release-notes and changelog', source: 'plugin ui-kit', why: 'Off in this chat' });
    await settle();
    const title = cutText(0);
    expect(seen(title)).toBe('release-notes and cha…');
    expect(all('[data-cut-text][data-tip]')).toHaveLength(0);
  });
});

describe('a row that hangs off another', () => {
  it('cuts its name flush, whole in its tooltip', async () => {
    measureCuts(() => 154);
    showKid({ title: 'Map the session runtime and every caller', value: '1:02' });
    await settle();
    const title = cutText(0);
    expect(seen(title)).toBe('Map the session runti…');
    expect(title.dataset.tip).toBe('Map the session runtime and every caller');
  });
});

describe('a plate under the composer', () => {
  it('reports clipped details only while they are on the plate', async () => {
    // 7 places of 7 px: 6 characters and the ellipsis.
    measureCuts(() => 49);
    const plate = $state({ cut: false, detail: ['Extra high', 'Ultracode'] });
    show(Plate as unknown as Component<Record<string, unknown>>, {
      get detail() {
        return plate.detail;
      },
      get cut() {
        return plate.cut;
      },
      set cut(value: boolean) {
        plate.cut = value;
      },
      children: createRawSnippet(() => ({ render: () => '<span>Opus</span>' })),
    });
    await settle();
    expect([seen(cutText(0)), seen(cutText(1))]).toEqual(['Extra…', 'Ultrac…']);
    expect(plate.cut).toBe(true);

    plate.detail = ['High'];
    await settle();
    expect(all('[data-cut-text]').map(seen)).toEqual(['High']);
    expect(plate.cut).toBe(false);
  });
});

describe('a name and its value', () => {
  it('cut each flush, whole in its tooltip', async () => {
    measureCuts(() => 154);
    show(KeyValueRow as unknown as Component<Record<string, unknown>>, {
      name: 'Folder',
      value: 'C:/src/atlas/.claude/worktrees/review-hooks',
      mono: true,
    });
    await settle();
    expect([seen(cutText(0)), cutText(0).dataset.tip]).toEqual(['Folder', undefined]);
    expect(seen(cutText(1))).toBe('C:/src/atlas/.claude…');
    expect(cutText(1).dataset.tip).toBe('C:/src/atlas/.claude/worktrees/review-hooks');
  });
});

describe('a changed file’s folder', () => {
  it('gives way from its start and, cut, stands right after the name, its whole path read', async () => {
    // The name has room for itself; the folder for "…/chat/dock".
    measureCuts((el) => (el.textContent === 'dock.ts' ? 100 : 80));
    show(FileRow as unknown as Component<Record<string, unknown>>, {
      status: 'M',
      name: 'dock.ts',
      path: 'apps/desktop/src/lib/components/chat/dock',
      onclick: () => undefined,
    });
    await settle();
    const [name, folder] = all('[data-cut-text]');
    expect(name?.dataset.cut).toBeUndefined();
    expect(folder?.dataset.cut).toBe('start');
    expect(folder?.dataset.cutAlign).toBe('start');
    expect(folder?.textContent).toBe('apps/desktop/src/lib/components/chat/dock');
    expect(folder?.className).toContain('flex-[1_1_0%]');
  });
});
