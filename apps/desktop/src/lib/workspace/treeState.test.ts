// The Files tree's state: a rename or move of an open folder, and rows git calls deleted.

import { describe, expect, it } from 'vitest';
import type { FsEntry, RootInfo } from '$lib/ipc/bindings';
import { flatten } from './tree';
import { TreeState } from './treeState.svelte';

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
function treeOver(disk: Record<string, FsEntry[]>): { tree: TreeState; asked: string[] } {
  const asked: string[] = [];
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
    null,
  );
  return { tree, asked };
}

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
