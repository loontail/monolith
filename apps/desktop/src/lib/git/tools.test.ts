// What the tools of a checkout say: Undo and Redo are off for the
// reasons the core gives with their step (`journal.rs` `state`), and then neither the tool, its key nor
// Search runs them.

import { describe, expect, it } from 'vitest';
import type { InProgress, RepoDetail } from './api';
import { repoBrief, repoDetail } from './fake';
import { dueOf, toolsOf, undoable } from './tools';

const STEP = { kind: 'commit', label: 'Clamp' };
const tools = (over: Partial<RepoDetail>) =>
  toolsOf({ name: 'atlas', detail: repoDetail(over), refs: null, pull: 'rebase' });

describe('Undo and Redo', () => {
  it('are on with a step the core holds nothing against', () => {
    const d = repoDetail({ undo: STEP, undoOff: null, redo: STEP, redoOff: null });
    expect(undoable(d, 'undo') && undoable(d, 'redo')).toBe(true);
    const t = tools({ undo: STEP, undoOff: null });
    expect(t?.undo).toEqual({ tip: 'Undo commit “Clamp”', hot: false });
  });

  it('say why when the commit is pushed or the files changed since', () => {
    expect(tools({ undo: STEP, undoOff: 'pushed' })?.undo.why).toBe(
      'This commit is already pushed. Revert it instead.',
    );
    expect(tools({ undo: STEP, undoOff: 'changed' })?.undo.why).toBe('Files changed since');
    expect(tools({ redo: STEP, redoOff: 'changed' })?.redo.why).toBe('Files changed since');
    expect(undoable(repoDetail({ undo: STEP, undoOff: 'pushed' }), 'undo')).toBe(false);
    expect(undoable(repoDetail({ redo: STEP, redoOff: 'changed' }), 'redo')).toBe(false);
  });

  it('wait for what is unfinished, and say when there is nothing', () => {
    const op: InProgress = { kind: 'merge', from: 'task/x', squash: false };
    expect(tools({ undo: STEP, undoOff: 'unfinished', op })?.undo.why).toBe('Finish the merge first');
    expect(tools({ undo: null, undoOff: 'nothing' })?.undo.why).toBe('Nothing to undo');
    expect(tools({ redo: null, redoOff: 'nothing' })?.redo.why).toBe('Nothing to redo');
    expect(undoable(null, 'undo')).toBe(false);
  });
});

describe('the sync action that is due', () => {
  const ORIGIN: Partial<RepoDetail> = {
    remotes: [
      { name: 'origin', address: 'x', pushAddress: null, host: null, kind: null, hostId: null, web: null },
    ],
    upstream: { remote: 'origin', branch: 'main', name: 'origin/main', gone: false },
  } as Partial<RepoDetail>;
  const push = (ahead: number, over: { new?: boolean; rewritten?: boolean } = {}) =>
    ({
      remote: 'origin',
      branch: 'main',
      name: 'origin/main',
      ahead,
      rewritten: over.rewritten ?? false,
      new: over.new ?? false,
    }) as RepoDetail['push'];
  const due = (over: Partial<RepoDetail>) => {
    const d = repoDetail({ ...ORIGIN, ...over });
    return dueOf(d, toolsOf({ name: 'atlas', detail: d, refs: null, pull: 'rebase' }));
  };

  it('is Push with its count while ahead, Pull with its count while behind, Pull while both', () => {
    expect(due({ push: push(2) })).toEqual({ tool: 'push', n: 2 });
    expect(due({ brief: repoBrief({ behind: 3 }), push: push(0) })).toEqual({ tool: 'pull', n: 3 });
    expect(due({ brief: repoBrief({ behind: 1 }), push: push(2) })).toEqual({ tool: 'pull', n: 1 });
  });

  it('is Push without a count for a branch the remote does not have, and Push where history was replaced', () => {
    expect(due({ push: push(0, { new: true }) })).toEqual({ tool: 'push', n: 0 });
    expect(due({ brief: repoBrief({ behind: 1 }), push: push(1, { rewritten: true }) })).toEqual({
      tool: 'push',
      n: 1,
    });
  });

  it('is nothing when even, Publish without a remote, and nothing before the state is read', () => {
    expect(due({ push: push(0) })).toBeNull();
    const local = repoDetail();
    expect(dueOf(local, toolsOf({ name: 'atlas', detail: local, refs: null, pull: null }))).toEqual({
      tool: 'publish',
      n: 0,
    });
    expect(dueOf(null, null)).toBeNull();
  });

  it('is nothing while a merge or a rebase is in progress: finishing it is', () => {
    const merging: InProgress = { kind: 'merge', from: 'task/x', squash: false };
    expect(due({ push: push(2), op: merging })).toBeNull();
    expect(due({ brief: repoBrief({ behind: 3 }), push: push(0), op: merging })).toBeNull();
    const local = repoDetail({ op: merging });
    expect(dueOf(local, toolsOf({ name: 'atlas', detail: local, refs: null, pull: null }))).toBeNull();
  });

  it('leaves Push on with nothing to push, its tooltip saying so, and nothing due', () => {
    const d = repoDetail({ ...ORIGIN, push: push(0) });
    const t = toolsOf({ name: 'atlas', detail: d, refs: null, pull: 'rebase' });
    expect(t?.push).toEqual({ tip: 'Nothing to push: main is even with origin/main', hot: false });
    expect(dueOf(d, t)).toBeNull();
    // As Pull with nothing to bring.
    expect(t?.pull.why).toBeUndefined();
  });

  it('has Push off only where git could not push: no branch, no commits, nowhere to, a merge waiting', () => {
    const why = (over: Partial<RepoDetail>) => {
      const detail = repoDetail({ ...ORIGIN, ...over });
      return toolsOf({ name: 'atlas', detail, refs: null, pull: null })?.push.why;
    };
    const at = { kind: 'detached', branch: null, oid: 'a'.repeat(40), label: 'aaaaaaa' } as const;
    expect(why({ push: push(1), brief: repoBrief({ head: at }) })).toBe('Not on a branch');
    const unborn = { kind: 'unborn', branch: 'main', oid: null, label: 'main' } as const;
    expect(why({ push: push(0), brief: repoBrief({ head: unborn }) })).toBe('No commits yet');
    expect(why({ push: null })).toBe('No upstream');
    const merging: InProgress = { kind: 'merge', from: 'task/x', squash: false };
    expect(why({ push: push(2), op: merging })).toBe('Finish the merge first');
    // Several remotes and no target: Push asks which.
    const two = repoDetail({ ...ORIGIN, push: null });
    const remotes = [...two.remotes, { ...two.remotes[0], name: 'fork' }] as RepoDetail['remotes'];
    expect(why({ push: null, remotes })).toBeUndefined();
  });

  it('is nothing for a tool that cannot run: Publish before the first commit', () => {
    const unborn = repoDetail({
      brief: repoBrief({ head: { kind: 'unborn', branch: 'main', oid: null, label: 'main' } }),
    });
    expect(dueOf(unborn, toolsOf({ name: 'atlas', detail: unborn, refs: null, pull: null }))).toBeNull();
  });
});
