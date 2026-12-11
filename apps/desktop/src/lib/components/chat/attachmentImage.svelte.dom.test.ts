// A stored image whose message shows another: the thumbnail that shows stays until the other's is
// read, then the other's takes its place.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImageRef } from '$lib/chat/events/attachments';
import { clearThumbnails } from '$lib/chat/thumbnails';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Result } from '$lib/runtime/types';
import { $ as one, all, cleanup, settle, show } from '@monolith/design-system/dom';
import ImageOf from './AttachmentImage.svelte';

const AttachmentImage = ImageOf as unknown as Component<Record<string, unknown>>;
const image = (hash: string): ImageRef => ({
  sessionId: 's-pic',
  hash,
  mediaType: 'image/png',
  width: 4,
  height: 3,
});
const A = 'a1'.repeat(32);
const B = 'b2'.repeat(32);

afterEach(async () => {
  await cleanup();
  clearThumbnails();
  useRuntime(notConnected);
});

describe('another image', () => {
  it('leaves the thumbnail that shows until its own is read', async () => {
    const waiting: (() => void)[] = [];
    useRuntime({
      ...notConnected,
      available: true,
      sessions: {
        ...notConnected.sessions,
        thumbnail: async (_id, hash): Promise<Result<ArrayBuffer>> => {
          if (hash === B) await new Promise<void>((done) => waiting.push(done));
          return { status: 'ok', data: new Uint8Array([137, 80, 78, 71]).buffer };
        },
      },
    });
    const props = $state<{ image: ImageRef; alt: string }>({ image: image(A), alt: 'mockup' });
    show(AttachmentImage, props);
    await settle();
    const first = one('img').getAttribute('src');
    expect(first).toMatch(/^blob:/u);
    props.image = image(B);
    await settle();
    expect(waiting).toHaveLength(1);
    expect([all('img').length, one('img').getAttribute('src')]).toEqual([1, first]);
    for (const done of waiting.splice(0)) done();
    await settle();
    expect(one('img').getAttribute('src')).not.toBe(first);
    expect(one('img').dataset.attachment).toBe(B);
  });
});
