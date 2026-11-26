// What the tools of a checkout say (docs/design/redesign/git.md 2.5, 6.7): Undo and Redo are off for the
// reasons the core gives with their step (`journal.rs` `state`), and then neither the tool, its key nor
// Search runs them.

import { describe, expect, it } from 'vitest';
import type { InProgress, RepoDetail } from './api';
import { repoDetail } from './fake';
import { toolsOf, undoable } from './tools';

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
