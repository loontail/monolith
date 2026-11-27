// W2-09: stored images and structured tool results in the UI (roadmap W2-09 "Accept": a
// replayed chat shows its sent image; tool rows show screenshot thumbnails).
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UserBubble from '$lib/components/chat/rows/UserBubble.svelte';
import ImageStrip from '$lib/components/chat/rows/cards/ImageStrip.svelte';
import AttachmentImage from '$lib/components/chat/AttachmentImage.svelte';
import { SENT_HASH, SHOT_HASH } from '$lib/dev/mocks/attachments';
import type { Value } from '$lib/ipc/client';
import { notConnected, runtime, useRuntime } from '$lib/runtime';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { chatEvent, imageRefs, structuredOf, type ChatEvent } from './events';
import { clearThumbnails, MAX_URLS, thumbnailUrl } from './thumbnails';
import { ChatTimeline, ToolItem, UserItem } from './timeline.svelte';

const HASH_A = 'ab'.repeat(32);
const HASH_B = '0f'.repeat(32);

let seq = 0;
function ev(kind: string, payload: Record<string, Value>, extra: Partial<SessionEvent> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's-img',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

/** The stored history of a chat whose user sent an image and whose tool took a screenshot. */
function history(): SessionEvent[] {
  return [
    ev(
      'userPrompt',
      {
        text: 'Does this match?',
        attachments: [
          {
            kind: 'image',
            name: 'mockup.png',
            mediaType: 'image/png',
            bytes: 900,
            hash: HASH_A,
            stored: true,
            width: 640,
            height: 400,
          },
          { kind: 'file', name: 'notes.txt', mediaType: 'text/plain', bytes: 12 },
        ],
      },
      { itemId: 'u1' },
    ),
    ev('toolCallStarted', {
      toolUseId: 't1',
      name: 'mcp__browser__screenshot',
      kind: 'mcp',
      input: {},
      mcpServer: 'browser',
    }),
    ev('toolCallFinished', {
      toolUseId: 't1',
      result: {
        text: 'Took a screenshot.',
        truncated: false,
        bytes: 18,
        images: 1,
        attachments: [
          { hash: HASH_B, mediaType: 'image/png', bytes: 5000, stored: true, width: 2048, height: 1280 },
        ],
      },
      structured: { v: 1, kind: 'mcp', tool: 'mcp__browser__screenshot', resourceLinks: [] },
    }),
  ];
}

/** A runtime whose `thumbnail` answers from `images` and counts its calls. */
function withThumbnails(images: Record<string, Uint8Array>) {
  const calls: string[] = [];
  useRuntime({
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      thumbnail: async (sessionId, hash): Promise<Result<ArrayBuffer>> => {
        calls.push(`${sessionId}/${hash}`);
        const bytes = images[hash];
        return bytes
          ? { status: 'ok', data: bytes.slice().buffer }
          : { status: 'error', error: { kind: 'notFound', code: null, message: 'not stored' } };
      },
    },
  });
  return calls;
}

afterEach(() => {
  clearThumbnails();
  useRuntime(notConnected);
  vi.restoreAllMocks();
});

describe('image references (W2-09)', () => {
  it('reads stored references only, by a valid hash, once each', () => {
    const refs = imageRefs(
      [
        { hash: HASH_A, mediaType: 'image/png', stored: true, width: 3, height: 2 },
        { hash: HASH_A, mediaType: 'image/png', stored: true },
        { hash: HASH_B, stored: false },
        { hash: '../../etc/passwd' },
        { hash: HASH_A.toUpperCase() },
        'nope',
      ],
      's1',
    );
    expect(refs).toEqual([{ sessionId: 's1', hash: HASH_A, mediaType: 'image/png', width: 3, height: 2 }]);
  });

  it('keeps a structured result of the version it knows, and drops others', () => {
    expect(structuredOf({ v: 1, kind: 'edit', tool: 'Edit', filePath: 'a' })?.kind).toBe('edit');
    expect(structuredOf({ v: 2, kind: 'edit', tool: 'Edit' })).toBeNull();
    expect(structuredOf({ kind: 'edit' })).toBeNull();
    expect(structuredOf('x')).toBeNull();
  });

  it('a replayed chat keeps its sent image and its screenshot by hash', () => {
    const timeline = new ChatTimeline(() => {});
    timeline.apply(events(...history()));
    const user = timeline.items.find((i) => i instanceof UserItem) as UserItem;
    expect(user.attachments.map((a) => [a.kind, a.image?.hash ?? null, a.url])).toEqual([
      ['image', HASH_A, null],
      ['file', null, null],
    ]);
    expect(user.attachments[0].image?.sessionId).toBe('s-img');
    const tool = timeline.items.find((i) => i instanceof ToolItem) as ToolItem;
    expect(tool.result?.images?.map((i) => [i.hash, i.width])).toEqual([[HASH_B, 2048]]);
    expect(tool.result?.structured?.kind).toBe('mcp');
  });
});

describe('thumbnails (W2-09)', () => {
  it('come from the runtime as blob addresses, once per image', async () => {
    const calls = withThumbnails({ [HASH_A]: new Uint8Array([137, 80, 78, 71]) });
    const url = await thumbnailUrl('s-img', HASH_A);
    expect(url).toMatch(/^blob:/);
    expect(await thumbnailUrl('s-img', HASH_A)).toBe(url);
    expect(calls).toEqual([`s-img/${HASH_A}`]);
    // A chat is its own scope: the same hash in another chat is another request.
    await thumbnailUrl('s-other', HASH_A);
    expect(calls).toHaveLength(2);
  });

  it('an image the runtime no longer keeps is null and asked again later', async () => {
    const calls = withThumbnails({});
    expect(await thumbnailUrl('s-img', HASH_B)).toBeNull();
    expect(await thumbnailUrl('s-img', HASH_B)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('revokes the least recently used addresses past the cap', async () => {
    const images: Record<string, Uint8Array> = {};
    const hashes = Array.from({ length: MAX_URLS + 2 }, (_, i) => i.toString(16).padStart(64, '0'));
    for (const h of hashes) images[h] = new Uint8Array([1]);
    withThumbnails(images);
    const revoked = vi.spyOn(URL, 'revokeObjectURL');
    const first = await thumbnailUrl('s', hashes[0]);
    for (const h of hashes.slice(1)) await thumbnailUrl('s', h);
    await Promise.resolve();
    expect(revoked).toHaveBeenCalledWith(first);
    expect(revoked).toHaveBeenCalledTimes(2);
  });

  it('the runtime port is in place outside the app', async () => {
    useRuntime(notConnected);
    expect((await runtime().sessions.thumbnail('s', HASH_A)).status).toBe('error');
  });
});

describe('rows with images (W2-09)', () => {
  it('a replayed user bubble asks for its thumbnail by hash; a new one shows its preview', () => {
    const replayed = new UserItem(
      'user:u1',
      1,
      'look',
      [
        {
          kind: 'image',
          name: 'mockup.png',
          mediaType: 'image/png',
          url: null,
          image: { sessionId: 's', hash: HASH_A, mediaType: 'image/png', width: 640, height: 400 },
        },
      ],
      false,
    );
    const html = render(UserBubble, { props: { item: replayed } }).body;
    expect(html).toContain(`data-attachment="${HASH_A}"`);
    expect(html).not.toContain('<img');
    const local = new UserItem(
      'local:1',
      1,
      'look',
      [{ kind: 'image', name: 'mockup.png', mediaType: 'image/png', url: 'data:image/png;base64,AA==' }],
      true,
    );
    expect(render(UserBubble, { props: { item: local } }).body).toContain('src="data:image/png;base64,AA=="');
    // A file attachment stays a name chip.
    const file = new UserItem(
      'user:u2',
      1,
      '',
      [{ kind: 'file', name: 'n.txt', mediaType: 'text/plain', url: null }],
      false,
    );
    expect(render(UserBubble, { props: { item: file } }).body).not.toContain('data-attachment');
  });

  it('a new message’s PDF is a chip with its name, never a picture of its data (N1)', () => {
    const pdf = new UserItem(
      'local:2',
      1,
      'see',
      [
        {
          kind: 'file',
          name: 'a.pdf',
          mediaType: 'application/pdf',
          url: 'data:application/pdf;base64,JVBE',
        },
      ],
      true,
    );
    const html = render(UserBubble, { props: { item: pdf } }).body;
    expect(html).not.toContain('<img');
    expect(html).not.toContain('data:application/pdf');
    expect(html).toContain('a.pdf');
  });

  it('an opened step shows the images of its result, each a thumbnail (W3-06b)', () => {
    const timeline = new ChatTimeline(() => {});
    timeline.apply(events(...history()));
    const tool = timeline.items.find((i) => i instanceof ToolItem) as ToolItem;
    const html = render(ImageStrip, { props: { images: tool.result?.images ?? [] } }).body;
    expect(html).toContain('data-tool-images="1"');
    expect(html).toContain(`data-attachment="${HASH_B}"`);
  });

  it('pages of a PDF are named by their number; how many the document has is not known', () => {
    const page = (hash: string) => ({
      sessionId: 's',
      hash,
      mediaType: 'image/png',
      width: 600,
      height: 800,
    });
    const html = render(ImageStrip, { props: { images: [page(HASH_A), page(HASH_B)], page: 3 } }).body;
    expect(html).toContain('aria-label="Page 3"');
    expect(html).toContain('aria-label="Page 4"');
    expect(html).not.toMatch(/Page \d+ of/u);
  });

  it('an image with neither a preview nor a stored copy says it is not kept', () => {
    const html = render(AttachmentImage, { props: { image: null, alt: 'x' } }).body;
    expect(html).toContain('Image not kept');
    expect(SENT_HASH).toMatch(/^[0-9a-f]{64}$/);
    expect(SHOT_HASH).toMatch(/^[0-9a-f]{64}$/);
  });
});
