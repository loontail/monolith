// The Files tree's state: a rename or move of an open folder, rows git calls deleted, and
// listings that always end (open folders inside a closed one, late and lost answers, another root of
// the same folder).

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FsEntry, RootInfo } from '$lib/ipc/bindings';
import { flatten } from './tree';
import { LIST_MS, TreeState } from './treeState.svelte';

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p',
  path: 'C:\\src\\p',
  readOnly: false,
  isFile: false,
} as RootInfo;

const entry = (name: string, isDir = false): FsEntry =>
  ({ name, isDir, size: 1, mtimeMs: 0, kind: 'code', link: null, ignored: false, hidden: false }) as FsEntry;

/** A disk whose folders are listed from `disk`, which a test changes as a rename would. */
function treeOver(
  disk: Record<string, FsEntry[]>,
  open: string[] = [],
): { tree: TreeState; asked: string[] } {
  const asked: string[] = [];
  // The open folders the last run kept.
  const kept = JSON.stringify({ open, scrollTop: 0 });
  const tree = new TreeState(
    ROOT.path,
    {
      fsList: async (_root: string, path: string) => {
        asked.push(path);
        const entries = disk[path];
        return entries
          ? { status: 'ok', data: { entries, truncated: false } }
          : { status: 'error', error: { kind: 'notFound', code: 'notFound', message: '' } };
      },
    } as never,
    { getItem: () => kept, setItem: () => undefined },
  );
  return { tree, asked };
}

const paths = (tree: TreeState) => flatten(tree.folders, tree.open).map((r) => r.path);

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('a rename or move of an open folder', () => {
  it('lists the folder and its open subfolders under the new path', async () => {
    const disk: Record<string, FsEntry[]> = {
      '': [entry('a', true)],
      a: [entry('b', true), entry('x.rs')],
      'a/b': [entry('y.rs')],
    };
    const { tree, asked } = treeOver(disk);
    tree.show(ROOT);
    await settle();
    tree.expand('a');
    await settle();
    tree.expand('a/b');
    await settle();
    tree.focused = 'a/b/y.rs';

    // On disk now: `a` is `c`.
    disk[''] = [entry('c', true)];
    disk.c = disk.a ?? [];
    disk['c/b'] = disk['a/b'] ?? [];
    delete disk.a;
    delete disk['a/b'];
    asked.length = 0;
    tree.moved('a', 'c');
    await tree.list('', true);
    await settle();

    expect(asked).toEqual(expect.arrayContaining(['c', 'c/b']));
    expect(tree.focused).toBe('c/b/y.rs');
    expect(flatten(tree.folders, tree.open).map((r) => r.path)).toEqual(['c', 'c/b', 'c/b/y.rs', 'c/x.rs']);
  });

  it('leaves a moved file alone: nothing more is listed', async () => {
    const { tree, asked } = treeOver({ '': [entry('a.rs'), entry('b.rs')] });
    tree.show(ROOT);
    await settle();
    asked.length = 0;
    tree.moved('a.rs', 'z.rs');
    await settle();
    expect(asked).toEqual([]);
  });
});

describe('rows git calls deleted', () => {
  it('read their folder again once while git says so, and go when the disk has them gone', async () => {
    const disk: Record<string, FsEntry[]> = {
      '': [entry('a', true)],
      a: [entry('gone.rs'), entry('kept.rs')],
    };
    const { tree, asked } = treeOver(disk);
    tree.show(ROOT);
    await settle();
    tree.expand('a');
    await settle();
    // Deleted while the watcher did not say so.
    disk.a = [entry('kept.rs')];
    asked.length = 0;
    tree.doubt(['a/gone.rs']);
    tree.doubt(['a/GONE.rs']);
    await settle();
    expect(asked).toEqual(['a']);
    expect(flatten(tree.folders, tree.open).map((r) => r.path)).toEqual(['a', 'a/kept.rs']);
    // On disk and still deleted for git: read once, not at each of git's reads.
    tree.doubt(['a/kept.rs']);
    tree.doubt(['a/kept.rs']);
    await settle();
    expect(asked).toEqual(['a', 'a']);
    expect(flatten(tree.folders, tree.open).map((r) => r.path)).toEqual(['a', 'a/kept.rs']);
    // Said again after git stopped saying it: read again.
    tree.doubt([]);
    tree.doubt(['a/kept.rs']);
    await settle();
    expect(asked).toEqual(['a', 'a', 'a']);
  });
});

describe('a listing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists the open folders inside a folder as it opens, so none turns for good', async () => {
    const disk: Record<string, FsEntry[]> = {
      '': [entry('archives', true)],
      archives: [entry('tar', true), entry('zip', true)],
      'archives/tar': [entry('a.tar')],
      'archives/zip': [],
    };
    // Open inside `archives`, which was closed.
    const { tree } = treeOver(disk, ['archives/tar', 'archives/zip']);
    tree.show(ROOT);
    await settle();
    tree.expand('archives');
    await settle();
    expect(flatten(tree.folders, tree.open).filter((r) => r.kind === 'note')).toEqual([]);
    expect(paths(tree)).toEqual(['archives', 'archives/tar', 'archives/tar/a.tar', 'archives/zip']);
  });

  it('lists the open folders inside the folders a reveal opens', async () => {
    const disk: Record<string, FsEntry[]> = {
      '': [entry('a', true)],
      a: [entry('b', true), entry('c', true)],
      'a/b': [entry('x.rs')],
      'a/c': [entry('y.rs')],
    };
    const { tree } = treeOver(disk, ['a/c']);
    tree.show(ROOT);
    await settle();
    await tree.reveal('a/b/x.rs');
    await settle();
    expect(paths(tree)).toEqual(['a', 'a/b', 'a/b/x.rs', 'a/c', 'a/c/y.rs']);
  });

  it('takes the newest answer of a folder, not one that comes after it', async () => {
    const answers: ((names: string[]) => void)[] = [];
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: () =>
          new Promise((resolve) =>
            answers.push((names) =>
              resolve({ status: 'ok', data: { entries: names.map((n) => entry(n)), truncated: false } }),
            ),
          ),
      } as never,
      null,
    );
    tree.show(ROOT);
    void tree.list('', true);
    // The second listing answers first; the first, read before a file went, comes later.
    answers[1]?.(['kept.rs']);
    await settle();
    answers[0]?.(['gone.rs', 'kept.rs']);
    await settle();
    expect(paths(tree)).toEqual(['kept.rs']);
  });

  it('ends in an error with Try again when the core does not answer, and takes a late answer', async () => {
    vi.useFakeTimers();
    let answer: (() => void) | null = null;
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: (_root: string, path: string) =>
          path === ''
            ? Promise.resolve({ status: 'ok', data: { entries: [entry('a', true)], truncated: false } })
            : new Promise((resolve) => {
                answer = () =>
                  resolve({ status: 'ok', data: { entries: [entry('x.rs')], truncated: false } });
              }),
      } as never,
      null,
    );
    tree.show(ROOT);
    await vi.advanceTimersByTimeAsync(0);
    tree.expand('a');
    await vi.advanceTimersByTimeAsync(LIST_MS - 1);
    expect(tree.folders.get('a')?.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect(flatten(tree.folders, tree.open).at(-1)).toMatchObject({
      kind: 'note',
      note: 'failed',
      folder: 'a',
    });
    (answer as (() => void) | null)?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(paths(tree)).toEqual(['a', 'a/x.rs']);
  });

  it('keeps its rows under another root of the same folder, and lists them again quietly', async () => {
    const disk: Record<string, FsEntry[]> = { '': [entry('a', true), entry('b.rs')], a: [entry('x.rs')] };
    const { tree, asked } = treeOver(disk, ['a']);
    tree.show(ROOT);
    await settle();
    asked.length = 0;
    // The chat's root of the project's folder: another id, the same entries.
    tree.show({ ...ROOT, id: 'r2' });
    expect(tree.folders.get('')?.status).toBe('ok');
    expect(paths(tree)).toEqual(['a', 'a/x.rs', 'b.rs']);
    await settle();
    expect(asked.sort()).toEqual(['', 'a']);
    expect(paths(tree)).toEqual(['a', 'a/x.rs', 'b.rs']);
  });

  it('reads a closed folder again as it opens, and forgets one a new view does not show', async () => {
    const disk: Record<string, FsEntry[]> = { '': [entry('a', true)], a: [entry('gone.rs'), entry('x.rs')] };
    const { tree, asked } = treeOver(disk);
    tree.show(ROOT);
    await settle();
    tree.expand('a');
    await settle();
    tree.toggle('a');
    // Deleted while the folder was closed.
    disk.a = [entry('x.rs')];
    tree.expand('a');
    // Its rows show at once, and are the disk's once it answers.
    expect(paths(tree)).toEqual(['a', 'a/gone.rs', 'a/x.rs']);
    await settle();
    expect(paths(tree)).toEqual(['a', 'a/x.rs']);
    tree.toggle('a');
    tree.show(ROOT);
    expect(tree.folders.has('a')).toBe(false);
    asked.length = 0;
    tree.expand('a');
    await settle();
    expect(asked).toEqual(['a']);
  });
});
