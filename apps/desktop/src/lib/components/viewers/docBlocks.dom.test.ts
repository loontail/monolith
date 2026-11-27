// A document's blocks in the page (W5-05): a run of list items is one list, so a screen reader hears
// a list and not items without one.

import { afterEach, describe, expect, it } from 'vitest';
import type { DocBlock, RootInfo } from '$lib/ipc/bindings';
import { all, cleanup, show } from '../ui/dom';
import DocBlocks from './DocBlocks.svelte';

afterEach(cleanup);

const root = { id: 'r', fileBase: '', thumbBase: '' } as unknown as RootInfo;
const run = (text: string) => ({
  text,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  mono: false,
  href: null,
});
const item = (text: string, level = 0, marker = '') => ({ t: 'listItem', level, marker, runs: [run(text)] });
const para = (text: string) => ({ t: 'paragraph', align: 'start', runs: [run(text)] });
const words = (el: Element) => el.textContent?.replace(/\s+/gu, ' ').trim();

describe('the lists of a document', () => {
  it('are each run of items, with the items in their order and depth', () => {
    const blocks = [item('a', 0, '1.'), item('b', 1, 'a.'), para('between'), item('c'), para('after')];
    show(DocBlocks, { blocks: blocks as DocBlock[], root, path: 'a.docx' });
    expect(all('[role="list"]').map((list) => [...list.children].map(words))).toEqual([
      ['1. a', 'a. b'],
      ['• c'],
    ]);
    const items = all('[role="listitem"]');
    expect(items.every((i) => i.parentElement?.getAttribute('role') === 'list')).toBe(true);
    expect(items.map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '1']);
    // What is not a list stays where it was, outside them.
    expect([...document.body.children].map((el) => el.getAttribute('role') ?? words(el))).toEqual([
      'list',
      'between',
      'list',
      'after',
    ]);
  });
});
