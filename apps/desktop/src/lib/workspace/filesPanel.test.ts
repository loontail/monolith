import { describe, expect, it } from 'vitest';
import type { RootInfo } from '$lib/ipc/bindings';
import type { TabRef } from '$lib/layout/strip';
import { filesPanel, keepPlace, replacedWords, rootFor, sameWant, wantOf } from './filesPanel.svelte';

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

describe('the folder of the Files panel (files-editor.md 2.1)', () => {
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

    // Git and New chat: the project; Inbox and a page: the last folder shown.
    expect(wantOf(tab({ kind: 'git' }), null, 'p1', none)?.scope).toEqual({ kind: 'project', id: 'p1' });
    const last = { scope: { kind: 'chat' as const, id: 'c9' }, prefer: ['project' as const] };
    expect(wantOf(tab({ kind: 'inbox', projectId: null }), null, 'p1', () => last)).toBe(last);
    expect(wantOf(tab({ kind: 'browser', projectId: null }), null, 'p1', none)?.scope).toEqual({
      kind: 'project',
      id: 'p1',
    });
    expect(wantOf(tab({ kind: 'inbox', projectId: null }), null, null, none)).toBeNull();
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
});

describe('the Git tab and the words of a replace', () => {
  it('shows the Git tab’s checkout when it is a root of the project, else the project', () => {
    const git = tab({ kind: 'git' });
    const worktree = wantOf(git, null, 'p1', none, 'c:\\wt\\atlas-1');
    expect(worktree && rootFor(worktree, ROOTS)?.id).toBe('w');
    const elsewhere = wantOf(git, null, 'p1', none, 'D:\\other');
    expect(elsewhere && rootFor(elsewhere, ROOTS)?.id).toBe('p');
    expect(wantOf(tab({ kind: 'new' }), null, 'p1', none, 'c:\\wt\\atlas-1')?.base).toBeUndefined();
  });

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

describe('References (files-editor.md 2.3)', () => {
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
