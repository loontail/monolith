// A Markdown image the view's resolver answered before (a chat's row drawn again as it scrolls back)
// is the image from its first frame, not its text first; one not known yet is its text until then.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, settle, show } from '@monolith/design-system/dom';
import ImagesOf from './fixtures/Images.svelte';
import type { MarkdownImage, MarkdownImages } from './images';

const Images = ImagesOf as unknown as Component<Record<string, unknown>>;
const SRC = 'http://monolith-fs.localhost/r/r1/docs/shot.png';

afterEach(cleanup);

/** A resolver that answers `docs/shot.png` once `open` lets it, and knows it from then on. */
function resolver() {
  let known: MarkdownImage | null | undefined;
  const waiting: (() => void)[] = [];
  const images: MarkdownImages = {
    resolve: async (href) => {
      await new Promise<void>((done) => waiting.push(done));
      known = href === 'docs/shot.png' ? { src: SRC } : null;
      return known;
    },
    peek: () => known,
  };
  return {
    images,
    async open() {
      for (const done of waiting.splice(0)) done();
      await settle();
    },
  };
}

describe('a Markdown image', () => {
  it('is its text until the resolver answers, then the image; drawn again, the image at once', async () => {
    const { images, open } = resolver();
    const text = 'See ![the shot](docs/shot.png).';
    show(Images, { text, images });
    await settle();
    expect(all('[data-md-image]')).toHaveLength(0);
    await open();
    expect(all('[data-md-image]').map((img) => img.getAttribute('src'))).toEqual([SRC]);
    await cleanup();
    show(Images, { text, images });
    expect(all('[data-md-image]').map((img) => img.getAttribute('src'))).toEqual([SRC]);
  });
});
