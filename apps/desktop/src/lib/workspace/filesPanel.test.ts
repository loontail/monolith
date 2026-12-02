import { describe, expect, it } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import {
  filesPanel,
  KEPT_PLACES,
  keepPlace,
  Places,
  replacedWords,
  rootFor,
  sameWant,
  wantOf,
} from './filesPanel.svelte';

const root = (id: string, kind: RootInfo['kind'], path: string, isFile = false) =>
  ({ id, kind, path, name: id, readOnly: false, isFile }) as RootInfo;
const ROOTS = [
  root('p', 'project', 'C:\\src\\atlas'),
  root('w', 'worktree', 'C:\\wt\\atlas-1'),
  root('c', 'chatCwd', 'C:\\src\\atlas\\crates'),
  root('f', 'pick', 'C:\\notes\\a.md', true),
];
const tab = (over: Partial<TabRef>): TabRef => ({
  id: 't',
  kind: 'chat',
  title: '',
  projectId: 'p1',
  ...over,
});
const chat = { id: 'c1', projectId: 'p1', worktree: null };
const none = () => null;

describe('the folder of the Files panel', () => {
  it('follows the tab on screen', () => {
    const file = tab({
      kind: 'file',
      target: { scope: { kind: 'chat', id: 'c1' }, base: 'C:\\WT\\atlas-1', path: 'src/a.rs' },
    });
    const forFile = wantOf(file, chat, 'p1', none);
    expect(forFile?.scope).toEqual({ kind: 'chat', id: 'c1' });
    expect(rootFor(forFile ?? { scope: { kind: 'project', id: 'p1' }, prefer: [] }, ROOTS)?.id).toBe('w');

    // A chat: its worktree, else its working folder, else the project.
    const plain = wantOf(tab({ kind: 'chat' }), chat, 'p1', none);
    expect(plain && rootFor(plain, ROOTS)?.id).toBe('w');
    expect(
      plain &&
        rootFor(
          plain,
          ROOTS.filter((r) => r.kind !== 'worktree'),
        )?.id,
    ).toBe('c');
    expect(
      plain &&
        rootFor(
          plain,
          ROOTS.filter((r) => r.kind === 'project'),
        )?.id,
    ).toBe('p');
    const inWorktree = wantOf(
      tab({ kind: 'chat' }),
      { ...chat, worktree: 'c:\\src\\atlas\\crates' },
      'p1',
      none,
    );
    expect(inWorktree && rootFor(inWorktree, ROOTS)?.id).toBe('c');

    // An unsaved new file (a file tab without a place): the last folder shown, else the project.
    const untitled = tab({ kind: 'file', untitled: 1 });
    const last = { scope: { kind: 'chat' as const, id: 'c9' }, prefer: ['project' as const] };
    expect(wantOf(untitled, null, 'p1', () => last)).toBe(last);
    expect(wantOf(untitled, null, 'p1', none)?.scope).toEqual({ kind: 'project', id: 'p1' });
    expect(wantOf(untitled, null, null, none)).toBeNull();

    // New chat: the folder its chat would start in, the draft's worktree or the project's own,
    // never the last one shown.
    const fresh = tab({ kind: 'new' });
    expect(wantOf(fresh, null, 'p1', () => last)).toEqual({
      scope: { kind: 'project', id: 'p1' },
      prefer: ['project'],
    });
    expect(wantOf(fresh, null, 'p1', () => last, 'w1')).toEqual({
      scope: { kind: 'worktree', id: 'w1' },
      prefer: ['worktree'],
    });
  });

  it('never shows a picked file as a tree, and tells wants apart', () => {
    expect(
      rootFor({ scope: { kind: 'project', id: 'p1' }, base: 'C:\\notes\\a.md', prefer: [] }, ROOTS)?.id,
    ).toBe('p');
    expect(rootFor({ scope: { kind: 'project', id: 'p1' }, prefer: [] }, [ROOTS[3] as RootInfo])).toBeNull();
    const a = { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\A', prefer: ['project' as const] };
    expect(sameWant(a, { ...a, base: 'c:\\a' })).toBe(true);
    expect(sameWant(a, { ...a, base: 'C:\\B' })).toBe(false);
    expect(sameWant(null, null)).toBe(true);
    expect(sameWant(a, null)).toBe(false);
  });

  it('keeps the folder on screen across tabs of the same folder', () => {
    const scope = { kind: 'project' as const, id: 'p1' };
    const shown = { scope, root: root('p', 'project', 'C:\\src\\atlas') };
    // Another tab of the folder: new objects of the same values.
    expect(keepPlace(shown, { scope: { ...scope }, root: { ...shown.root } })).toBe(shown);
    const other = { scope, root: ROOTS[1] as RootInfo };
    expect(keepPlace(shown, other)).toBe(other);
    const ofChat = { scope: { kind: 'chat' as const, id: 'c1' }, root: shown.root };
    expect(keepPlace(shown, ofChat)).toBe(ofChat);
    expect(keepPlace(shown, null)).toBeNull();
    expect(keepPlace(null, shown)).toBe(shown);
  });

  it('opens again at once on the folder it found for the same want, the latest kept', () => {
    const places = new Places();
    const scope = { kind: 'project' as const, id: 'p1' };
    const want = { scope, prefer: ['project'] as const };
    const shown = { scope, root: root('p', 'project', 'C:\\src\\atlas') };
    expect(places.of(want, 'p1')).toBeNull();
    places.found(want, 'p1', shown);
    // The same want, made anew as a new tab makes it.
    expect(places.of({ scope: { ...scope }, prefer: ['project'] }, 'p1')).toBe(shown);
    expect(places.of(want, 'p2')).toBeNull();
    expect(places.of(null, 'p1')).toBeNull();
    // A folder that is not there any more is not offered again.
    places.found(want, 'p1', null);
    expect(places.of(want, 'p1')).toBeNull();
    for (let i = 0; i <= KEPT_PLACES; i++)
      places.found({ scope: { kind: 'project', id: `p${i}` }, prefer: ['project'] }, `p${i}`, shown);
    expect(places.of({ scope: { kind: 'project', id: 'p0' }, prefer: ['project'] }, 'p0')).toBeNull();
    expect(places.of({ scope: { kind: 'project', id: 'p1' }, prefer: ['project'] }, 'p1')).toBe(shown);
  });
});

describe('the words of a replace', () => {
  it('never says Replaced when nothing was written', () => {
    const base = { replaced: 0, files: 0, conflicts: 0, failed: 0 };
    expect(replacedWords({ ...base, failed: 6000 })).toEqual(['find.done.noneFailed']);
    expect(replacedWords({ ...base, failed: 1 })).toEqual(['find.done.noneFailedOne']);
    expect(replacedWords({ ...base, conflicts: 2 })).toEqual(['find.done.noneChanged']);
    expect(replacedWords({ ...base, conflicts: 1 })).toEqual(['find.done.noneChangedOne']);
    expect(replacedWords({ ...base, replaced: 4, files: 2 })).toEqual(['find.done.replaced']);
    expect(replacedWords({ ...base, replaced: 4, files: 2, conflicts: 1 })).toEqual(['find.done.changedOne']);
    expect(replacedWords({ ...base, replaced: 4, files: 2, failed: 3 })).toEqual([
      'find.done.failed',
      { n: 3 },
    ]);
  });
});

describe('References', () => {
  it('lists the references of the newest request only', () => {
    const retry = () => {};
    const foo = filesPanel.looking('foo', retry);
    const bar = filesPanel.looking('bar', retry);
    const place = {
      target: { scope: { kind: 'project' as const, id: 'p1' }, base: 'C:\\src\\atlas', path: 'a.rs' },
      line: 1,
      columns: [0, 3] as const,
    };
    foo.found([place]);
    expect(filesPanel.refs).toMatchObject({ symbol: 'bar', status: 'looking' });
    foo.failed();
    expect(filesPanel.refs?.status).toBe('looking');
    bar.found([place, place]);
    expect(filesPanel.refs).toMatchObject({ symbol: 'bar', status: 'ready' });
    expect(filesPanel.refs?.items).toHaveLength(2);
  });
});
