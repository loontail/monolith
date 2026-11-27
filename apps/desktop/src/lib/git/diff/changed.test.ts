// A file a turn changed (chat.md 2.6, files-editor.md 2.9): it opens in Diff where git shows a change of it
// against the last commit, else in Edit; and its Diff is against the last commit, whichever side a row of
// the Changes panel asked for before.

import { afterEach, describe, expect, it } from 'vitest';
import { targetId, type TabTarget } from '$lib/layout/strip';
import { gitBindings, useGitApi, type DiffSource, type GitApi } from '../api';
import { fakeGitApi, fileDiff, ok, REPO_ID, refused } from '../fake';
import { git } from '../index';
import { againstHead, hasDiff } from './changed';

const ROOT = { id: 'r1' };
const ADDED = { kind: 'add' as const, old: null, new: 1, text: 'one', noNewline: false };
const HUNK = { oldStart: 0, newStart: 1, section: '', lines: [ADDED] };

afterEach(() => useGitApi(gitBindings));

describe('a changed file of a turn', () => {
  it('has a Diff where git shows a change of it against the last commit', async () => {
    const asked: [string, DiffSource][] = [];
    const gitDiff: GitApi['gitDiff'] = (repo, source) => {
      asked.push([repo, source]);
      return ok(fileDiff({ what: 'text', hunks: [HUNK] }));
    };
    useGitApi(fakeGitApi({ gitDiff }));
    expect(await hasDiff(ROOT, 'src/a.rs')).toBe(true);
    expect(asked).toEqual([[REPO_ID, { kind: 'work', path: 'src/a.rs', from: null }]]);
    // A picture or another file that is not text changed all the same.
    useGitApi(fakeGitApi({ gitDiff: () => ok(fileDiff({ what: 'binary' })) }));
    expect(await hasDiff(ROOT, 'logo.png')).toBe(true);
  });

  it('has none where git has nothing of it to show, or cannot say', async () => {
    const apis: Partial<GitApi>[] = [
      { gitDiff: () => ok(fileDiff({ what: 'empty' })) },
      { gitDiff: () => ok(fileDiff({ what: 'text', hunks: [] })) },
      { gitLocate: () => ok({ kind: 'state', folder: { state: 'none' } }) },
      { gitDiff: () => refused('gitMissing') },
      { gitLocate: () => Promise.reject(new Error('the core is gone')) },
    ];
    for (const api of apis) {
      useGitApi(fakeGitApi(api));
      expect(await hasDiff(ROOT, 'src/a.rs')).toBe(false);
    }
  });

  it('shows its Diff against the last commit, whatever side a row asked for', () => {
    const target: TabTarget = { scope: { kind: 'project', id: 'p1' }, base: 'C:\\src\\p1', path: 'src/a.rs' };
    const tab = targetId('file', target);
    git.setDiffSource(tab, { kind: 'staged', from: null });
    againstHead(target);
    expect(git.diffSource(tab).kind).toBe('head');
  });
});
