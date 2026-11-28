// The media of a chat, as its media viewer goes through them: in the order they came, each once,
// a document's pages by their numbers, and only the Markdown images that may load.
import { describe, expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { attachmentKey, chatMedia, localKey, markdownKey, storedKey } from './media';
import { ChatTimeline, UserItem } from './timeline.svelte';

const SENT = 'ab'.repeat(32);
const SHOT = '0f'.repeat(32);
const PAGE_3 = '33'.repeat(32);
const PAGE_4 = '44'.repeat(32);
const CHILD = 'cc'.repeat(32);

let seq = 0;
function ev(kind: string, payload: Record<string, Value>, extra: Partial<SessionEvent> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's-media',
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

const stored = (hash: string) => ({
  hash,
  mediaType: 'image/png',
  bytes: 10,
  stored: true,
  width: 4,
  height: 3,
});

function tool(
  id: string,
  name: string,
  kind: string,
  input: Record<string, Value>,
  result: Record<string, Value>,
) {
  return [
    ev('toolCallStarted', { toolUseId: id, name, kind, input, parentToolUseId: null }),
    ev('toolCallFinished', { toolUseId: id, ...result }),
  ];
}

function text(id: string, md: string): SessionEvent {
  return ev('agentText', { messageId: id, blockIndex: 1, parentToolUseId: null, text: md });
}

function chat(): ChatTimeline {
  const timeline = new ChatTimeline(() => {});
  timeline.apply(
    events(
      ev(
        'userPrompt',
        {
          text: 'Does this match?',
          attachments: [
            { kind: 'image', name: 'mockup.png', ...stored(SENT) },
            { kind: 'file', name: 'notes.txt', mediaType: 'text/plain', bytes: 12 },
          ],
        },
        { itemId: 'u1' },
      ),
      ...tool(
        't1',
        'mcp__browser__screenshot',
        'mcp',
        {},
        {
          result: {
            text: 'Took it.',
            truncated: false,
            bytes: 8,
            images: 2,
            attachments: [stored(SHOT), stored(SENT)],
          },
        },
      ),
      ...tool(
        't2',
        'Read',
        'read',
        { file_path: 'docs/spec.pdf', pages: '3-4' },
        {
          result: {
            text: 'Pages.',
            truncated: false,
            bytes: 6,
            images: 2,
            attachments: [stored(PAGE_3), stored(PAGE_4)],
          },
          structured: {
            v: 1,
            kind: 'read',
            tool: 'Read',
            type: 'parts',
            filePath: 'docs/spec.pdf',
            count: 2,
            firstPage: 3,
          },
        },
      ),
      text(
        'm1',
        [
          'The chart: ![Weekly chart](docs/chart.png) and again ![](docs/chart.png).',
          '',
          '- a list with ![logo](assets/logo.svg)',
          '',
          'Remote stays text: ![remote](https://example.com/a.png), so does ![note](notes.md).',
        ].join('\n'),
      ),
      ...tool(
        't3',
        'Read',
        'read',
        { file_path: 'shots/one.png' },
        {
          result: { text: 'Image.', truncated: false, bytes: 6, images: 1, attachments: [stored(CHILD)] },
          structured: { v: 1, kind: 'read', tool: 'Read', type: 'image', filePath: 'shots/one.png' },
        },
      ),
    ),
  );
  return timeline;
}

describe('the media of a chat', () => {
  it('are its pictures in the order they came, each once where it came first', () => {
    const timeline = chat();
    const media = chatMedia(timeline.items, i18n.t);
    expect(media.map((m) => m.key)).toEqual([
      storedKey(SENT),
      storedKey(SHOT),
      storedKey(PAGE_3),
      storedKey(PAGE_4),
      markdownKey('docs/chart.png'),
      markdownKey('assets/logo.svg'),
      storedKey(CHILD),
    ]);
  });

  it('say what each is, and where a Read took it from', () => {
    const media = chatMedia(chat().items, i18n.t);
    expect(media.map((m) => [m.label, m.file])).toEqual([
      [i18n.t('user.attachment', { name: 'mockup.png' }), null],
      [i18n.t('attachment.toolImage', { index: 1 }), null],
      [i18n.t('work.pdf.pageImage', { page: 3 }), 'docs/spec.pdf'],
      [i18n.t('work.pdf.pageImage', { page: 4 }), 'docs/spec.pdf'],
      ['Weekly chart', 'docs/chart.png'],
      ['logo', 'assets/logo.svg'],
      [i18n.t('attachment.toolImage', { index: 1 }), 'shots/one.png'],
    ]);
  });

  it('end with the messages still queued, a new one by its own preview', () => {
    const queued = new UserItem(
      'local:1',
      9,
      'and this',
      [{ kind: 'image', name: 'new.png', mediaType: 'image/png', url: 'blob:new', image: null }],
      true,
    );
    const media = chatMedia(chat().items, i18n.t, [queued]);
    expect(media.at(-1)).toMatchObject({
      key: localKey('blob:new'),
      origin: { kind: 'local', url: 'blob:new' },
    });
  });

  it('hold the Markdown images of thoughts and of what a subagent reported, after its steps', () => {
    const timeline = new ChatTimeline(() => {});
    timeline.apply(
      events(
        ev('agentThinking', {
          messageId: 'th',
          blockIndex: 0,
          text: 'Compare with ![before](shots/before.png).',
          redacted: false,
        }),
        ev('toolCallStarted', {
          toolUseId: 'a1',
          name: 'Agent',
          kind: 'task',
          input: { description: 'Shoot the page', prompt: 'Shoot it.' },
          parentToolUseId: null,
        }),
        ev('subagentStarted', {
          toolUseId: 'a1',
          agentType: 'general-purpose',
          description: 'Shoot the page',
        }),
        ev('toolCallStarted', {
          toolUseId: 'r1',
          name: 'Read',
          kind: 'read',
          input: { file_path: 'shots/one.png' },
          parentToolUseId: 'a1',
        }),
        ev('toolCallFinished', {
          toolUseId: 'r1',
          result: { text: 'Image.', truncated: false, bytes: 6, images: 1, attachments: [stored(CHILD)] },
          structured: { v: 1, kind: 'read', tool: 'Read', type: 'image', filePath: 'shots/one.png' },
        }),
        ev('toolCallFinished', {
          toolUseId: 'a1',
          result: { text: 'Done: ![the page](out/screen.png)', truncated: false, bytes: 30 },
        }),
      ),
    );
    expect(chatMedia(timeline.items, i18n.t).map((m) => [m.key, m.label])).toEqual([
      [markdownKey('shots/before.png'), 'before'],
      [storedKey(CHILD), i18n.t('attachment.toolImage', { index: 1 })],
      [markdownKey('out/screen.png'), 'the page'],
    ]);
  });

  it('the key of an attachment is the one of its picture', () => {
    const image = { sessionId: 's', hash: SENT, mediaType: 'image/png', width: null, height: null };
    // A new message's preview keeps its key once the runtime stored the image: the viewer stays on it.
    expect(attachmentKey({ image, url: 'blob:x' })).toBe(localKey('blob:x'));
    expect(attachmentKey({ image, url: null })).toBe(storedKey(SENT));
    expect(attachmentKey({ image: null, url: 'blob:x' })).toBe(localKey('blob:x'));
    expect(attachmentKey({ image: null, url: null })).toBeNull();
  });
});
