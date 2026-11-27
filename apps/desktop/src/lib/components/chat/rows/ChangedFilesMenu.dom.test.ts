// "Changed files" under a turn (chat.md 2.6) in a DOM: a file opens in Diff where git shows a change
// of it, else in Edit at the first line the turn changed; several are a list; a gone file says so and
// opens nothing.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, cleanup, click, show } from '$lib/components/ui/dom';
import { git } from '$lib/git';
import { gitBindings, useGitApi } from '$lib/git/api';
import { fakeGitApi, fileDiff, ok } from '$lib/git/fake';
import type { RootInfo } from '$lib/ipc/bindings';
import { targetId } from '$lib/layout/strip';
import { type EditLike, turnFiles } from '$lib/chat/turnFiles';
import type { StructuredResult } from '$lib/chat/events';
import type { Resolved } from '$lib/workspace/links';
import PathsHarness from '../PathsHarness.svelte';
import type { ChatPaths } from '../paths';
import ChangedFilesMenu from './ChangedFilesMenu.svelte';

const root = { id: 'r1', kind: 'project', name: 'app', path: 'C:\\src\\app', readOnly: false } as RootInfo;

function resolved(path: string): Resolved {
  return {
    target: { scope: { kind: 'chat', id: 'c1' }, base: root.path, path },
    isDir: false,
    display: `${root.path}\\${path.replaceAll('/', '\\')}`,
    root,
    stat: { kind: 'code', size: 10 } as Resolved['stat'],
  };
}

/** An Edit of `path` whose patch changed line `line`. */
function edit(key: string, path: string, line: number): EditLike {
  const structured = {
    v: 1,
    kind: 'edit',
    tool: 'Edit',
    filePath: path,
    patch: [{ oldStart: line, oldLines: 1, newStart: line, newLines: 1, lines: ['-old', '+new'] }],
  } as StructuredResult;
  return { key, name: 'Edit', input: { file_path: path }, result: { structured } };
}

/** The chat's paths: `known` are found in its roots, the rest is gone. */
function mount(edits: EditLike[], known: Record<string, Resolved>) {
  const open = vi.fn<ChatPaths['open']>();
  const paths: ChatPaths = {
    chatId: 'c1',
    peek: (p) => known[p] ?? null,
    resolve: async (p) => known[p] ?? null,
    open,
    menu: () => {},
  };
  show(PathsHarness, {
    component: ChangedFilesMenu as unknown as Component<never>,
    props: { files: turnFiles(edits) },
    paths,
  });
  return open;
}

/** Git shows a change of every file. */
const changed = () =>
  useGitApi(
    fakeGitApi({
      gitDiff: (_repo, source) =>
        ok(
          fileDiff({
            path: source.path,
            what: 'text',
            hunks: [
              {
                oldStart: 1,
                newStart: 1,
                section: '',
                lines: [{ kind: 'add', old: null, new: 1, text: 'new', noNewline: false }],
              },
            ],
          }),
        ),
    }),
  );

const MAIN = 'C:\\src\\app\\src\\main.rs';
const LIB = 'C:\\src\\app\\src\\lib.rs';

afterEach(async () => {
  await cleanup();
  useGitApi(gitBindings);
});

describe('Changed files', () => {
  it('opens the one file in Diff against the last commit where git shows a change of it', async () => {
    changed();
    // A row of the Changes panel opened this file's staged side before.
    const tab = targetId('file', resolved('src/main.rs').target);
    git.setDiffSource(tab, { kind: 'staged', from: null });
    const open = mount([edit('t1', MAIN, 12)], { [MAIN]: resolved('src/main.rs') });
    await click('[data-changed-files]');
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0]).toEqual([resolved('src/main.rs'), null, { mode: 'diff', keep: true }]);
    expect(git.diffSource(tab).kind).toBe('head');
  });

  it('opens it in Edit at the first line the turn changed where git shows none', async () => {
    // The fake's diff is empty: no change against the last commit.
    useGitApi(fakeGitApi());
    const open = mount([edit('t1', MAIN, 12), edit('t2', MAIN, 4)], { [MAIN]: resolved('src/main.rs') });
    await click('[data-changed-files]');
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0]).toEqual([
      resolved('src/main.rs'),
      4,
      { mode: 'edit', keep: true, find: null },
    ]);
  });

  it('lists several files, each opening the same way, and a gone one opens nothing', async () => {
    changed();
    const open = mount([edit('t1', MAIN, 3), edit('t2', LIB, 8)], { [LIB]: resolved('src/lib.rs') });
    await click('[data-changed-files]');
    await vi.waitFor(() => expect(all('[role="menuitem"]')).toHaveLength(2));
    const [gone, lib] = all('[role="menuitem"]');
    await vi.waitFor(() => expect(gone?.textContent).toContain('deleted'));
    expect([gone?.hasAttribute('data-disabled'), lib?.hasAttribute('data-disabled')]).toEqual([true, false]);
    expect(lib?.textContent).toContain('lib.rs');
    expect(lib?.textContent).toContain('src');
    expect(lib?.textContent).toContain('+1');
    await click(lib as HTMLElement);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0]).toEqual([resolved('src/lib.rs'), null, { mode: 'diff', keep: true }]);
  });

  it('shows the list with the one file that is gone', async () => {
    changed();
    const open = mount([edit('t1', MAIN, 3)], {});
    await click('[data-changed-files]');
    await vi.waitFor(() => expect(all('[role="menuitem"]')).toHaveLength(1));
    await vi.waitFor(() => expect(all('[role="menuitem"]')[0]?.textContent).toContain('deleted'));
    expect(open).not.toHaveBeenCalled();
  });
});
