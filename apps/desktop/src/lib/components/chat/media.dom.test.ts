// A chat's media viewer in a page: it is drawn only where a place of the chat can draw it, a Markdown
// image the chat's list does not hold opens all the same, a kept original (a tool's screenshot, a
// pasted image once the runtime stored it) can be saved and shown in Explorer, and the viewer closes
// when the picture it shows leaves the chat.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { localKey, markdownKey, storedKey } from '$lib/chat/media';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import type { RootInfo } from '$lib/ipc/bindings';
import { notConnected, useRuntime } from '$lib/runtime';
import type { Result } from '$lib/runtime/types';
import { notices } from '$lib/stores';
import { useWorkspace, workspaceBindings } from '$lib/workspace';
import type { Resolved } from '$lib/workspace/links';
import ChatMedia from './ChatMedia.svelte';
import { mediaViewer } from './mediaViewer.svelte';
import type { ChatPaths } from './paths';
import PathsHarness from './PathsHarness.svelte';

const root = {
  id: 'r1',
  kind: 'project',
  name: 'app',
  path: 'C:\\src\\app',
  readOnly: false,
  isFile: false,
  fileBase: 'http://monolith-fs.localhost/r/r1/',
  thumbBase: 'http://monolith-fs.localhost/t/r1/',
} as RootInfo;

/** The chat's paths: every image file is found in its project. */
const paths: ChatPaths = {
  chatId: 'c1',
  resolve: async (path) =>
    ({
      target: { scope: { kind: 'chat', id: 'c1' }, base: root.path, path },
      isDir: false,
      display: `${root.path}\\${path}`,
      root,
      stat: null,
    }) satisfies Resolved,
  peek: () => undefined,
  open: () => {},
  menu: () => {},
};

let hosted: (() => void) | null = null;

function chatMedia(timeline = new ChatTimeline(() => {})): ChatTimeline {
  hosted = mediaViewer.host('c1', 'column');
  show(PathsHarness, {
    component: ChatMedia as never,
    props: { chatId: 'c1', timeline, visible: true, scope: 'area' },
    paths,
  });
  return timeline;
}

afterEach(async () => {
  hosted?.();
  hosted = null;
  mediaViewer.close();
  await cleanup();
  useWorkspace(workspaceBindings);
  useRuntime(notConnected);
});

const HASH = 'ab'.repeat(32);
const attachmentsRoot = { ...root, id: 'att', kind: 'attachments', path: 'C:\\data\\att' } as RootInfo;

/** A workspace where the chat's stored originals are kept; what opens elsewhere is written down. */
function keptOriginals(): string[] {
  const opened: string[] = [];
  useWorkspace({
    ...workspaceBindings,
    wsRoots: async () => ({ status: 'ok', data: [root, attachmentsRoot] }),
    fsStat: async (_root, paths) => ({
      status: 'ok',
      data: paths.map(() => ({ stat: { kind: 'image', size: 10 } as never, error: null })),
    }),
    openExternal: async (rootId, path, target) => {
      opened.push(`${rootId}:${path}:${target}`);
      return { status: 'ok', data: null };
    },
  });
  return opened;
}

/** A runtime whose Save as picks the suggested name; what it was asked is written down. */
function savesAs(): string[] {
  const asked: string[] = [];
  useRuntime({
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      saveImage: async (sessionId, hash, name): Promise<Result<string | null>> => {
        asked.push(`${sessionId}/${hash}/${name}`);
        return { status: 'ok', data: `C:\\Users\\<user>\\Pictures\\${name}` };
      },
    },
  });
  return asked;
}

describe('a chat’s media viewer', () => {
  it('is drawn only where a place of the chat can draw it, and closes with it', async () => {
    mediaViewer.show('c2', markdownKey('a.png'));
    expect(mediaViewer.shown).toBeNull();
    const panel = mediaViewer.host('c2', 'panel');
    mediaViewer.show('c2', markdownKey('a.png'));
    expect(mediaViewer.placeOf('c2')).toBe('panel');
    // The chat comes on screen: its column draws it; the panel going leaves it there.
    const column = mediaViewer.host('c2', 'column');
    expect(mediaViewer.placeOf('c2')).toBe('column');
    panel();
    expect(mediaViewer.keyIn('c2')).toBe(markdownKey('a.png'));
    // The chat leaves the screen: its viewer goes, and stays gone.
    column();
    expect(mediaViewer.shown).toBeNull();
    expect(mediaViewer.placeOf('c2')).toBeNull();
  });

  it('opens on a Markdown image the chat’s list does not hold (a plan’s, an agent’s report)', async () => {
    chatMedia();
    mediaViewer.show('c1', markdownKey('plan/shot.png'));
    await settle();
    expect($('[data-media-viewer="area"]')).toBeTruthy();
    expect($('[data-media-label]').textContent).toBe('shot.png');
    expect($('[data-media-image]').getAttribute('src')).toBe(
      'http://monolith-fs.localhost/r/r1/plan/shot.png',
    );
  });

  it('a stored picture whose original is kept can be saved and shown in Explorer, on the click', async () => {
    const opened = keptOriginals();
    const asked = savesAs();
    const timeline = chatMedia();
    const image = { sessionId: 's-kept', hash: HASH, mediaType: 'image/png', width: 4, height: 3 };
    timeline.addLocal('look', [
      { kind: 'image', name: 'shot.png', mediaType: 'image/png', url: null, image },
    ]);
    mediaViewer.show('c1', storedKey(HASH));
    await settle();
    expect(opened).toEqual([]);
    await click($('[data-media-explorer]'));
    expect(opened).toEqual([`att:${HASH}:explorer`]);
    // Save as: the runtime's save dialog, the image's own name suggested; then a notice.
    expect(asked).toEqual([]);
    await click($('[data-media-save]'));
    await settle();
    expect(asked).toEqual([`s-kept/${HASH}/shot.png`]);
    expect(notices.items.at(-1)).toMatchObject({
      kind: 'info',
      text: 'Saved',
      action: { label: 'Show in Explorer' },
    });
  });

  it('a pasted image can be saved once the runtime took its message and kept the original', async () => {
    keptOriginals();
    const asked = savesAs();
    const timeline = chatMedia();
    const url = 'data:image/png;base64,AA==';
    timeline.addLocal('look', [{ kind: 'image', name: 'paste.png', mediaType: 'image/png', url }]);
    mediaViewer.show('c1', localKey(url));
    await settle();
    // Not taken yet: nothing is kept to save.
    expect(document.querySelector('[data-media-save]')).toBeNull();
    mediaViewer.close();
    await settle();
    const confirmed = chatEvent({
      seq: 1,
      ts: 1,
      sessionId: 's-paste',
      turnId: null,
      itemId: 'u1',
      kind: { type: 'userPrompt' },
      payload: {
        text: 'look',
        attachments: [{ kind: 'image', name: 'paste.png', mediaType: 'image/png', hash: HASH, stored: true }],
      },
      source: 'stream',
      raw: null,
    }) as ChatEvent;
    timeline.apply([confirmed]);
    // The bubble keeps its preview (and its key); the original the runtime stored is there to save.
    mediaViewer.show('c1', localKey(url));
    await settle();
    await click($('[data-media-save]'));
    await settle();
    expect(asked).toEqual([`s-paste/${HASH}/paste.png`]);
    expect($('[data-media-explorer]')).toBeTruthy();
  });

  it('closes when the picture it shows leaves the chat', async () => {
    const timeline = chatMedia();
    const sent = timeline.addLocal('look', [
      { kind: 'image', name: 'new.png', mediaType: 'image/png', url: 'data:image/png;base64,AA==' },
    ]);
    mediaViewer.show('c1', 'url:data:image/png;base64,AA==');
    await settle();
    expect($('[data-media-label]').textContent).toBe('Attached image new.png');
    timeline.removeLocal(sent);
    await settle();
    expect(mediaViewer.shown).toBeNull();
    expect(document.querySelector('[data-media-viewer]')).toBeNull();
  });
});
