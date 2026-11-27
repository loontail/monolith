// Continue in another account and the hand-off (accounts-settings.md 2.11, 6.6, 6.7): the dialog shows
// what the preview says; only Continue moves, with the preview's token; a chat that said nothing moves
// without a dialog; a stale token reads again and keeps the dialog; a refusal stays in it; Undo; the
// hand-off's summary, its refusals, and a start that keeps the text when it fails.
import { describe, expect, it, vi } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type { CommandError, ContinuePreview, Result } from '$lib/runtime/types';
import { ContinueStore, handOffOptions, type HandOffStart } from './continue.svelte';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string, message = code): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message } as CommandError,
});

const preview = (over: Partial<ContinuePreview> = {}): ContinuePreview => ({
  from: 'work',
  allowed: true,
  block: null,
  kind: 'fork',
  warnings: ['resent', 'toPersonal'],
  model: null,
  token: 't1',
  ...over,
});

function world(quietly = false) {
  const sessions = {
    ...notConnected.sessions,
    continuePreview: vi.fn(async () => ok(preview())),
    continueIn: vi.fn(async () => ok({ profileId: 'pers', seq: 7, modelDropped: false })),
    continueUndo: vi.fn(async () => ok(8)),
    handOffDraft: vi.fn(async () => ok({ text: 'Goal: Fix it.', working: false })),
  };
  const rt: Runtime = { ...notConnected, available: true, sessions };
  const launch = vi.fn<(start: HandOffStart) => Promise<Result<string>>>(async () => ok('new1'));
  const moved = vi.fn(async () => {});
  const open = vi.fn();
  const notice = vi.fn();
  const store = new ContinueStore({
    rt: () => rt,
    chat: (id) => (id === 's1' ? { projectId: 'p1', worktreeId: 'w1' } : null),
    source: (id) => (id === 's1' ? 'work' : null),
    quietly: () => quietly,
    newOptions: () => handOffOptions('acceptEdits'),
    launch,
    moved,
    open,
    notice,
    undoFailed: (reason) => `undo failed: ${reason}`,
  });
  return { store, sessions, launch, moved, open, notice };
}

describe('the Continue dialog', () => {
  it('shows the preview and moves only on Continue, with its token', async () => {
    const w = world();
    await w.store.ask('s1', 'pers');
    expect(w.store.asked).toEqual({ chat: 's1', target: 'pers' });
    expect(w.store.step).toBe('ready');
    expect(w.store.preview?.warnings).toEqual(['resent', 'toPersonal']);
    expect(w.sessions.continueIn).not.toHaveBeenCalled();
    const done = await w.store.confirm();
    expect(w.sessions.continueIn).toHaveBeenCalledExactlyOnceWith('s1', 'pers', 't1');
    expect(done?.seq).toBe(7);
    expect(w.moved).toHaveBeenCalledExactlyOnceWith('s1');
    expect(w.store.asked).toBeNull();
  });

  it('moves a chat that said nothing at once, without a dialog', async () => {
    const w = world();
    w.sessions.continuePreview.mockResolvedValueOnce(ok(preview({ kind: 'fresh', warnings: ['resent'] })));
    await w.store.ask('s1', 'pers');
    expect(w.sessions.continueIn).toHaveBeenCalledOnce();
    expect(w.store.asked).toBeNull();
  });

  it('stays quiet for such a move while it reads and while it runs, and shows only its refusal', async () => {
    const w = world();
    let read: (r: Result<ContinuePreview>) => void = () => {};
    w.sessions.continuePreview.mockReturnValueOnce(new Promise((r) => (read = r)));
    let finish: (r: Result<{ profileId: string; seq: number; modelDropped: boolean }>) => void = () => {};
    w.sessions.continueIn.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const asking = w.store.ask('s1', 'pers');
    expect(w.store.quiet).toBe(false);
    read(ok(preview({ kind: 'fresh', warnings: ['resent'] })));
    await vi.waitFor(() => expect(w.store.step).toBe('working'));
    // Ready then working, but quiet all along: the dialog is not shown.
    expect(w.store.quiet).toBe(true);
    finish(refused('notSignedIn', 'Claude Personal needs a sign-in'));
    await asking;
    expect(w.store.quiet).toBe(false);
    expect(w.store.refused?.code).toBe('notSignedIn');
    expect(w.store.asked).not.toBeNull();
  });

  it('knows a quiet move before the preview, and asks for a dialog when the core says otherwise', async () => {
    const w = world(true);
    let read: (r: Result<ContinuePreview>) => void = () => {};
    w.sessions.continuePreview.mockReturnValueOnce(new Promise((r) => (read = r)));
    const asking = w.store.ask('s1', 'work');
    expect(w.store.step).toBe('loading');
    expect(w.store.quiet).toBe(true);
    read(ok(preview({ kind: 'fork' })));
    await asking;
    expect(w.store.quiet).toBe(false);
    expect(w.sessions.continueIn).not.toHaveBeenCalled();
    expect(w.store.step).toBe('ready');
  });

  it('makes a quiet move again once when something changed meanwhile', async () => {
    const w = world();
    w.sessions.continuePreview.mockResolvedValue(ok(preview({ kind: 'fresh', warnings: [] })));
    w.sessions.continueIn.mockResolvedValueOnce(refused('continueStale'));
    await w.store.ask('s1', 'work');
    expect(w.sessions.continueIn).toHaveBeenCalledTimes(2);
    expect(w.store.asked).toBeNull();
    expect(w.moved).toHaveBeenCalledOnce();
  });

  it('names where the continue starts before the preview is in', () => {
    expect(world().store.sourceOf('s1')).toBe('work');
  });

  it('reads again when something changed, and keeps the dialog', async () => {
    const w = world();
    await w.store.ask('s1', 'pers');
    w.sessions.continueIn.mockResolvedValueOnce(refused('continueStale'));
    w.sessions.continuePreview.mockResolvedValueOnce(ok(preview({ token: 't2' })));
    expect(await w.store.confirm()).toBeNull();
    expect(w.sessions.continuePreview).toHaveBeenCalledTimes(2);
    expect(w.store.preview?.token).toBe('t2');
    expect(w.store.asked).not.toBeNull();
    expect(w.store.refused).toBeNull();
    await w.store.confirm();
    expect(w.sessions.continueIn).toHaveBeenLastCalledWith('s1', 'pers', 't2');
  });

  it('keeps a refusal in the dialog and makes no move for a blocked preview', async () => {
    const w = world();
    await w.store.ask('s1', 'pers');
    w.sessions.continueIn.mockResolvedValueOnce(refused('stageFailed', 'the transcript is too large'));
    await w.store.confirm();
    expect(w.store.refused).toEqual({ code: 'stageFailed', message: 'the transcript is too large' });
    expect(w.store.asked).not.toBeNull();
    expect(w.moved).not.toHaveBeenCalled();

    const blocked = world();
    blocked.sessions.continuePreview.mockResolvedValueOnce(
      ok(preview({ allowed: false, block: { code: 'noTranscript', message: 'gone' }, kind: 'summary' })),
    );
    await blocked.store.ask('s1', 'pers');
    expect(blocked.store.refused?.code).toBe('noTranscript');
    await blocked.store.confirm();
    expect(blocked.sessions.continueIn).not.toHaveBeenCalled();
  });

  it('does not close while the move runs', async () => {
    const w = world();
    await w.store.ask('s1', 'pers');
    let finish: (r: Result<{ profileId: string; seq: number; modelDropped: boolean }>) => void = () => {};
    w.sessions.continueIn.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const running = w.store.confirm();
    expect(w.store.step).toBe('working');
    w.store.dismiss();
    expect(w.store.asked).not.toBeNull();
    finish(ok({ profileId: 'pers', seq: 7, modelDropped: false }));
    await running;
    expect(w.store.asked).toBeNull();
  });

  it('undoes a move, and says when it could not', async () => {
    const w = world();
    expect(await w.store.undo('s1')).toBe(true);
    expect(w.moved).toHaveBeenCalledWith('s1');
    w.sessions.continueUndo.mockResolvedValueOnce(refused('cannotUndo', 'a message followed the move'));
    expect(await w.store.undo('s1')).toBe(false);
    expect(w.notice).toHaveBeenCalledWith('undo failed: a message followed the move');
  });

  it('runs one Undo of a chat at a time', async () => {
    const w = world();
    let finish: (r: Result<number>) => void = () => {};
    w.sessions.continueUndo.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const first = w.store.undo('s1');
    expect(w.store.undoing.has('s1')).toBe(true);
    expect(await w.store.undo('s1')).toBe(false);
    expect(w.sessions.continueUndo).toHaveBeenCalledOnce();
    expect(w.notice).not.toHaveBeenCalled();
    finish(ok(8));
    expect(await first).toBe(true);
    expect(w.store.undoing.has('s1')).toBe(false);
  });
});

describe('the hand-off', () => {
  it('starts a new chat with the edited summary in the same project and worktree', async () => {
    const w = world();
    await w.store.openHandOff('s1', 'pers');
    expect(w.store.draft).toBe('Goal: Fix it.');
    expect(w.store.draftStep).toBe('ready');
    w.store.editDraft('Goal: Fix it. Mind the lock.');
    expect(await w.store.startHandOff()).toBe('new1');
    expect(w.launch).toHaveBeenCalledExactlyOnceWith({
      projectId: 'p1',
      profileId: 'pers',
      options: { model: null, permissionMode: 'acceptEdits', effort: null, ultracode: null },
      worktreeId: 'w1',
      handoffFrom: 's1',
      text: 'Goal: Fix it. Mind the lock.',
    });
    expect(w.open).toHaveBeenCalledExactlyOnceWith('new1', 'p1');
    expect(w.store.handOff).toBeNull();
  });

  it('keeps the dialog and the text when the start fails', async () => {
    const w = world();
    await w.store.openHandOff('s1', 'pers');
    w.launch.mockResolvedValueOnce(refused('notSignedIn', 'needs a sign-in'));
    expect(await w.store.startHandOff()).toBeNull();
    expect(w.store.handOff).not.toBeNull();
    expect(w.store.draft).toBe('Goal: Fix it.');
    expect(w.store.startError?.code).toBe('notSignedIn');
    expect(w.open).not.toHaveBeenCalled();
  });

  it('shows a refusal in place of the text, and an empty text when only the summary failed', async () => {
    const w = world();
    w.sessions.handOffDraft.mockResolvedValueOnce(refused('continueNotAllowed', 'off'));
    await w.store.openHandOff('s1', 'pers');
    expect(w.store.handOffBlock?.code).toBe('continueNotAllowed');
    expect(await w.store.startHandOff()).toBeNull();
    expect(w.launch).not.toHaveBeenCalled();

    w.sessions.handOffDraft.mockResolvedValueOnce(refused('storage', 'the history could not be read'));
    await w.store.openHandOff('s1', 'pers');
    expect(w.store.handOffBlock).toBeNull();
    expect(w.store.draftError).toBe('the history could not be read');
    expect(w.store.draft).toBe('');
    expect(await w.store.startHandOff()).toBeNull();
    w.store.editDraft('My own words.');
    expect(await w.store.startHandOff()).toBe('new1');
  });

  it('says when the chat still works', async () => {
    const w = world();
    w.sessions.handOffDraft.mockResolvedValueOnce(ok({ text: 'Goal: x.', working: true }));
    await w.store.openHandOff('s1', 'pers');
    expect(w.store.draftWorking).toBe(true);
  });
});
