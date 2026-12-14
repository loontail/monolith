// A Markdown table's columns stand as its delimiter row says: a column of figures (`--:`) at the
// right, a centred one (`:-:`) in the middle, the rest where the text starts.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, show } from '@monolith/design-system/dom';
import MarkdownOf from './Markdown.svelte';

const Markdown = MarkdownOf as unknown as Component<Record<string, unknown>>;

afterEach(cleanup);

describe('a Markdown table', () => {
  it('aligns its columns as its delimiter row says', () => {
    show(Markdown, { text: '| File | Kind | Lines |\n|---|:-:|--:|\n| a.rs | Rust | 212 |' });
    const aligns = (css: string) => all(css).map((cell) => (cell as HTMLElement).style.textAlign);
    expect(aligns('.md th')).toEqual(['', 'center', 'right']);
    expect(aligns('.md td')).toEqual(['', 'center', 'right']);
  });
});
