// A file's tab keeps what it shows while the next shows: another pill picked leaves the body that
// shows on screen, as it was, until the next body has read what it shows, and then shows the next.

import { flushSync, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, settle, show } from '@monolith/design-system/dom';
import { gitBindings, useGitApi } from '$lib/git/api';
import type { RootInfo } from '$lib/ipc/bindings';
import { targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
import { app, layout } from '$lib/stores';
import { project } from '$lib/testing';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { loadDoc } from '$lib/workspace/editor/buffer';
import { editorFocus } from '$lib/workspace/editorFocus.svelte';
import { files } from '$lib/workspace/files';
import type { FileDoc } from '$lib/workspace/store.svelte';
import FileTabOf from './FileTab.svelte';

const FileTab = FileTabOf as unknown as Component<Record<string, unknown>>;

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p1',
  path: 'C:\\src\\p1',
  readOnly: false,
  fileBase: 'http://monolith-fs.localhost/r/t1/',
  thumbBase: 'http://monolith-fs.localhost/t/t1/',
} as RootInfo;
const TEXT = '# Plan\n\nOne step, then the next.\n';
const target = (path: string): TabTarget => ({ scope: { kind: 'project', id: 'p1' }, base: ROOT.path, path });

/** The disk, whose reads of a whole text wait until `open`. */
function disk() {
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const version = { size: TEXT.length, mtimeMs: 1, tag: 't1', sha256: null };
  const meta = { encoding: 'UTF-8', source: 'utf8', bom: false, eol: 'lf', finalNewline: true, lossy: false };
  const waiting: (() => void)[] = [];
  let shut = true;
  useWorkspace({
    ...workspaceBindings,
    wsRoots: async () => ok([ROOT]),
    fsStat: async (_root, paths) =>
      ok(
        paths.map(() => ({
          stat: { isDir: false, size: TEXT.length, kind: 'markdown', version },
          error: null,
        })),
      ),
    fsOpenText: async () => ok(openedTextBody({ text: TEXT, meta, version, access: 'writable' } as never)),
    fsReadText: async () => {
      if (shut) await new Promise<void>((done) => waiting.push(done));
      return ok({ text: TEXT, encoding: 'UTF-8' });
    },
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  } as WorkspaceApi);
  return {
    get waiting() {
      return waiting.length;
    },
    async open() {
      shut = false;
      for (const done of waiting.splice(0)) done();
      await settle();
    },
  };
}

const current = (id: string) => layout.tabs.find((t) => t.id === id) as TabRef;
const bodies = () => all('[data-file-bodies]')[0]?.dataset.handover;

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
});

afterEach(async () => {
  vi.unstubAllGlobals();
  editorFocus.drop();
  await cleanup();
  layout.forceClose(layout.tabs.map((t) => t.id));
  app.projects = [];
  useWorkspace(workspaceBindings);
  useGitApi(gitBindings);
});

describe('a file’s pills', () => {
  it('leave Edit on screen for a moment while Preview reads the file, then a spinner, then Preview', async () => {
    const slow = disk();
    const id = targetId('file', target('docs/plan.md'));
    layout.open({ id, kind: 'file', title: 'plan.md', target: target('docs/plan.md'), mode: 'edit' });
    await loadDoc(files.open(current(id)) as FileDoc, files);
    const props = $state({ tab: current(id), visible: true });
    show(FileTab, props);
    await settle();
    await vi.waitFor(() => expect(all('[data-file-edit] .cm-content')).toHaveLength(1), { timeout: 5000 });
    layout.patch(id, { mode: 'preview' });
    props.tab = current(id);
    // Preview's read has begun: on a loaded machine it may take more than a few frames to.
    await vi.waitFor(() => expect(slow.waiting).toBe(1), { timeout: 5000 });
    await settle();
    // Past the moment the editor gives way, laid out still where it stood, unseen, to one spinner.
    // It stays seen while the spinner fades in over it, then is hidden.
    await vi.waitFor(() => expect(all('[data-file-bodies] > [data-steady-late]')).toHaveLength(1));
    await vi.waitFor(() =>
      expect([
        all('[data-handover-view="hidden"] [data-file-edit] .cm-content').length,
        all('[data-handover-view="hidden"] [data-state-view="loading"]').length,
        bodies(),
      ]).toEqual([1, 0, 'pending']),
    );
    await slow.open();
    // Once the spinner stood its time alone.
    await vi.waitFor(() =>
      expect([
        all('[data-file-edit]').length,
        all('[data-markdown-viewer] article').length,
        all('[data-handover-view]').length,
        bodies(),
      ]).toEqual([0, 1, 1, 'ready']),
    );
  });

  it('give the focus asked for to the editor once it shows, never to the one that goes', async () => {
    await disk().open();
    const id = targetId('file', target('docs/steps.md'));
    layout.open({ id, kind: 'file', title: 'steps.md', target: target('docs/steps.md'), mode: 'preview' });
    await loadDoc(files.open(current(id)) as FileDoc, files);
    const props = $state({ tab: current(id), visible: true });
    show(FileTab, props);
    await settle();
    await vi.waitFor(() => expect(all('[data-markdown-viewer] article')).toHaveLength(1), { timeout: 5000 });
    // The frames the Handover looks at come when the test says.
    const drawn: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (done: FrameRequestCallback) => drawn.push(done));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const draw = async () => {
      for (let i = 0; i < 10 && drawn.length > 0; i++) for (const done of drawn.splice(0)) done(0);
      await settle();
    };
    const inEditor = () => document.activeElement?.closest('.cm-content') ?? null;
    // Edit asked for from the keys: its editor is made unseen and takes no focus there.
    layout.patch(id, { mode: 'edit' });
    props.tab = current(id);
    editorFocus.request(id);
    flushSync();
    await vi.waitFor(() => expect(all('[data-handover-view="coming"] .cm-content')).toHaveLength(1), {
      timeout: 5000,
    });
    expect(inEditor()).toBeNull();
    await draw();
    expect([all('[data-handover-view]').length, inEditor() !== null]).toEqual([1, true]);
    // Back to Preview, which reads: the editor that goes keeps no focus asked for; the tab's body has it.
    disk();
    layout.patch(id, { mode: 'preview' });
    props.tab = current(id);
    editorFocus.request(id);
    flushSync();
    await settle();
    // On its way out: past the moment, unseen where it stands.
    expect(
      all('[data-handover-view="going"] .cm-content, [data-handover-view="hidden"] .cm-content'),
    ).toHaveLength(1);
    expect([inEditor(), document.activeElement === all('[data-file-body]')[0]]).toEqual([null, true]);
  });
});
