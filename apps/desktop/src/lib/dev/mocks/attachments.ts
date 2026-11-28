// DEV ONLY. Stored images in the dev mocks: with `images`,
// m1's history adds a message with a sent image and a screenshot tool call whose result
// carries an image, both by hash as the runtime stores them; `sessions.thumbnail` draws
// them here (nothing is read from disk). `images-gone` answers notFound, as for an image
// the chat no longer keeps.

import type { MockArea } from './registry';
import { fail, ok } from './registry';
import { Script } from './script';

/** Hashes of the mock images (64 hex digits, as the runtime's SHA-256 names). */
export const SENT_HASH = '5e1f'.repeat(16);
export const SHOT_HASH = 'c0ffee00'.repeat(8);

/** A 1x1 grey PNG for environments without a canvas (unit tests). */
const FALLBACK =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4ceYSAATGAmeh+uVAAAAAAElFTkSuQmCC';

function fallback(): ArrayBuffer {
  const bin = atob(FALLBACK);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** Draws a mock image: a header mockup (the sent image) or a browser screenshot. */
async function draw(kind: 'sent' | 'shot'): Promise<ArrayBuffer> {
  if (typeof OffscreenCanvas === 'undefined') return fallback();
  const [w, h] = kind === 'sent' ? [640, 400] : [1024, 640];
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  if (!g) return fallback();
  g.fillStyle = '#f1f3f6';
  g.fillRect(0, 0, w, h);
  if (kind === 'sent') {
    g.fillStyle = '#1f2937';
    g.fillRect(0, 0, w, 64);
    g.fillStyle = '#60a5fa';
    g.fillRect(24, 20, 120, 24);
    for (let i = 0; i < 3; i++) {
      g.fillStyle = '#e5e7eb';
      g.fillRect(w - 300 + i * 90, 24, 70, 16);
    }
    g.fillStyle = '#d1d5db';
    for (let i = 0; i < 5; i++) g.fillRect(40, 110 + i * 34, w - 80 - (i % 2) * 120, 14);
    g.fillStyle = '#10b981';
    g.fillRect(40, h - 80, 160, 40);
  } else {
    g.fillStyle = '#2c2e34';
    g.fillRect(0, 0, w, 40);
    for (const [i, color] of ['#ed6a5e', '#f5bf4f', '#62c554'].entries()) {
      g.fillStyle = color;
      g.beginPath();
      g.arc(24 + i * 22, 20, 7, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#3a3d44';
    g.fillRect(0, 40, w, 40);
    g.fillStyle = '#fafafc';
    g.fillRect(w * 0.18, 48, w * 0.64, 24);
    g.fillStyle = '#2463eb';
    g.fillRect(w * 0.08, h * 0.2, w * 0.47, h * 0.07);
    g.fillStyle = '#cbd0d8';
    for (let i = 0; i < 4; i++) g.fillRect(w * 0.08, h * 0.32 + i * 24, w * 0.54, 12);
    for (const [i, color] of ['#10b981', '#f59e0b', '#8b5cf6'].entries()) {
      const left = w * (0.08 + i * 0.3);
      g.fillStyle = '#ffffff';
      g.fillRect(left, h * 0.6, w * 0.26, h * 0.3);
      g.fillStyle = color;
      g.fillRect(left, h * 0.6, w * 0.26, h * 0.08);
    }
  }
  const blob = await c.convertToBlob({ type: 'image/png' });
  return blob.arrayBuffer();
}

export const attachments: MockArea = {
  flags: {
    images: 'm1 adds a message with a sent image and a screenshot tool row (thumbnails by hash)',
    'images-gone': 'with images: the thumbnails are no longer kept (notFound)',
  },
  seed: (world) => {
    if (!world.flags.has('images')) return;
    const s = new Script('m1-img');
    s.add(
      'userPrompt',
      {
        text: 'Does the header in this mockup match what the dev server shows? Take a screenshot.',
        attachments: [
          {
            kind: 'image',
            name: 'header-mockup.png',
            mediaType: 'image/png',
            bytes: 48_213,
            hash: SENT_HASH,
            stored: true,
            original: true,
            width: 640,
            height: 400,
          },
        ],
      },
      900,
      { itemId: 'm1-img-u1' },
    );
    s.status('working', 30);
    s.text("I'll take a screenshot of the page to compare.");
    const toolUseId = 'm1-img-t1';
    s.add('toolCallStarted', {
      toolUseId,
      name: 'mcp__fake-browser__screenshot',
      kind: 'mcp',
      input: { url: 'http://localhost:5173/', fullPage: false },
      parentToolUseId: null,
      mcpServer: 'fake-browser',
    });
    s.add(
      'toolCallFinished',
      {
        toolUseId,
        result: {
          text: 'Took a screenshot of http://localhost:5173/ (2048x1280).',
          truncated: false,
          bytes: 56,
          images: 1,
          attachments: [
            {
              hash: SHOT_HASH,
              mediaType: 'image/png',
              bytes: 612_004,
              stored: true,
              original: true,
              width: 2048,
              height: 1280,
            },
          ],
        },
        structured: {
          v: 1,
          kind: 'mcp',
          tool: 'mcp__fake-browser__screenshot',
          resourceLinks: [{ uri: 'file:///C:/src/monolith/screenshot.png', name: 'screenshot.png' }],
        },
        durationMs: 840,
      },
      840,
    );
    s.text('The header matches the mockup: same logo position, three links on the right.');
    s.status('idle');
    world.session(world.chat('m1')).record(s);
  },
  runtime: (world) => ({
    sessions: {
      thumbnail: async (_sessionId, hash) => {
        if (world.flags.has('images-gone')) return fail('notFound', 'The image is not stored.', 'notFound');
        if (hash === SENT_HASH) return ok(await draw('sent'));
        if (hash === SHOT_HASH) return ok(await draw('shot'));
        return fail('notFound', 'The image is not stored.', 'notFound');
      },
      // The save dialog: the mock picks the suggested name in the user's Pictures folder.
      saveImage: async (_sessionId, hash, name) => {
        if (world.flags.has('images-gone') || (hash !== SENT_HASH && hash !== SHOT_HASH))
          return fail('notFound', 'The original is not kept.', 'notFound');
        const stem = name.replace(/\.[^.]*$/u, '') || 'image';
        return ok(`C:\\Users\\<user>\\Pictures\\${stem}.png`);
      },
    },
  }),
};
