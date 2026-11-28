// A chat's media viewer in a page: it is drawn only where a place of the chat can draw it, a Markdown
// image the chat's list does not hold opens all the same, a stored picture's kept original shows in
// Explorer, and the viewer closes when the picture it shows leaves the chat.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { markdownKey, storedKey } from '$lib/chat/media';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import type { RootInfo } from '$lib/ipc/bindings';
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
});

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

  it('a stored picture whose original is kept can be shown in Explorer, on the click', async () => {
    const hash = 'ab'.repeat(32);
    const opened: string[] = [];
    const attachments = { ...root, id: 'att', kind: 'attachments', path: 'C:\\data\\att' } as RootInfo;
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ({ status: 'ok', data: [root, attachments] }),
      fsStat: async (_root, paths) => ({
        status: 'ok',
        data: paths.map(() => ({ stat: { kind: 'image', size: 10 } as never, error: null })),
      }),
      openExternal: async (rootId, path, target) => {
        opened.push(`${rootId}:${path}:${target}`);
        return { status: 'ok', data: null };
      },
    });
    const timeline = chatMedia();
    const image = { sessionId: 's-kept', hash, mediaType: 'image/png', width: 4, height: 3 };
    timeline.addLocal('look', [
      { kind: 'image', name: 'shot.png', mediaType: 'image/png', url: null, image },
    ]);
    mediaViewer.show('c1', storedKey(hash));
    await settle();
    expect(opened).toEqual([]);
    await click($('[data-media-explorer]'));
    expect(opened).toEqual([`att:${hash}:explorer`]);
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
