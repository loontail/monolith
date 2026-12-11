// A link in Markdown (a chat's answer, a README) has the app's link look: the accent is ink, so the
// `link` utility's line under it, not a hue, tells it from the words around; a code span in it keeps
// that line too, and words that are no link have none.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, show } from '@monolith/design-system/dom';
import MarkdownOf from './Markdown.svelte';

const Markdown = MarkdownOf as unknown as Component<Record<string, unknown>>;

afterEach(cleanup);

describe('a Markdown link', () => {
  it('has the link look, with nothing of its own over it', () => {
    show(Markdown, {
      text: 'See [the notes](https://example.com/notes), [`run.sh`](https://example.com/run) and plain words.',
    });
    // The two links have it, the plain words not.
    const links = all('.md .link');
    expect(links.map((a) => a.textContent?.trim())).toEqual(['the notes', 'run.sh']);
    for (const link of links)
      expect(link.className).not.toMatch(/(?:^|\s)(?:underline|no-underline|decoration-\S+)(?:\s|$)/);
  });
});
