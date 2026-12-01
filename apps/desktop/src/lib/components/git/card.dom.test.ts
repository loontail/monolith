// The Git tab's card in the corner of the graph, in a DOM: what runs, with its phase, its figure,
// its bar and Cancel at its corner; a failure that is told and stays until it is closed; what is
// unfinished, pinned with its buttons; for a moment how an operation it showed running ended. The
// panel's notice says nothing of what went well.

import { flushSync, tick, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, gitOps } from '$lib/git';
import type { OpResult, RepoDetail } from '$lib/git/api';
import { RunningOp } from '$lib/git/ops.svelte';
import type { RepoState } from '$lib/git/repo.svelte';
import { DONE_MS } from '$lib/git/strip';
import { all, cleanup, settle, show } from '../ui/dom';
import StatusOf from './OpStatus.svelte';

const OpStatus = StatusOf as unknown as Component<Record<string, unknown>>;

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  await repo.refresh();
  repo.failure = null;
  repo.running = [];
});
afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

const card = () => document.querySelector<HTMLElement>('[data-git-card] [data-git-strip]');
const button = (name: string) =>
  all('[data-git-card] button').find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);

function push(): RunningOp {
  const run = new RunningOp({ op: 'push' });
  run.id = 7;
  run.cancellable = true;
  run.slow = true;
  run.phase = 'Resolving deltas';
  run.percent = 87;
  return run;
}

describe('what runs', () => {
  it('says what, its phase and how far, and Cancel at its corner stops it once', async () => {
    const run = push();
    repo.running = [run];
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    expect(card()?.dataset.gitStrip).toBe('running');
    expect(card()?.getAttribute('role')).toBe('status');
    expect(card()?.innerText ?? card()?.textContent).toContain('Pushing to');
    expect(card()?.textContent).toContain('Resolving deltas');
    expect(card()?.textContent).toContain('87%');
    const bar = card()?.querySelector('[role="progressbar"]');
    expect([bar?.getAttribute('aria-valuenow'), bar?.getAttribute('aria-label')]).toEqual([
      '87',
      'Resolving deltas',
    ]);
    const cancel = vi.spyOn(gitOps, 'cancel').mockResolvedValue();
    button('Cancel')?.click();
    expect(cancel).toHaveBeenCalledWith(run);
    run.cancelled = true;
    await settle();
    expect((button('Cancel') as HTMLButtonElement | undefined)?.disabled).toBe(true);
    cancel.mockRestore();
  });

  it('without a figure has no bar, and says the line git printed', async () => {
    const run = push();
    run.phase = null;
    run.percent = null;
    run.line = 'Running the pre-push hook';
    repo.running = [run];
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    expect(card()?.querySelector('[role="progressbar"]')).toBeNull();
    expect(card()?.textContent).toContain('Running the pre-push hook');
  });
});

describe('a failure', () => {
  it('of a commit is tried again as the commit button: its push too, where the button pushes', async () => {
    const send = vi.spyOn(repo, 'send').mockResolvedValue();
    repo.failure = {
      failure: { code: 'indexLocked', subject: null, files: [], line: '', output: false, op: 3 },
      op: { op: 'commit', message: 'Update the README', amend: false, skipHooks: true },
    };
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    button('Try again')?.click();
    expect(send.mock.calls).toEqual([[true]]);
    send.mockRestore();
  });

  it('is told, names what failed and why, offers what can be done, and stays until it is closed', async () => {
    repo.failure = {
      failure: { code: 'behind', subject: null, files: [], line: '', output: true, op: 3 },
      op: { op: 'push' },
    };
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    expect(card()?.getAttribute('role')).toBe('alert');
    expect(card()?.textContent?.trim()).toMatch(/^Pushing to .+ failed/u);
    expect([button('Pull'), button('Show output')].every(Boolean)).toBe(true);
    button('Close')?.click();
    await settle();
    expect([repo.failure, card()]).toEqual([null, null]);
  });

  it('of a branch that is not checked out pulls that branch, and one that cannot go forward offers nothing', async () => {
    const act = vi.spyOn(repo, 'act').mockResolvedValue(null);
    const pull = vi.spyOn(repo, 'pull');
    repo.failure = {
      failure: { code: 'behind', subject: null, files: [], line: '', output: true, op: 3 },
      op: { op: 'branchPush', name: 'task/usage-ring' },
    };
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    expect(card()?.textContent?.trim()).toMatch(/^Pushing task\/usage-ring failed/u);
    button('Pull')?.click();
    expect(act).toHaveBeenCalledWith({ op: 'branchPull', name: 'task/usage-ring' });
    expect(pull).not.toHaveBeenCalled();
    repo.failure = {
      failure: {
        code: 'diverged',
        subject: 'origin/task/usage-ring',
        files: ['origin/task/usage-ring'],
        line: '',
        output: false,
        op: 4,
      },
      op: { op: 'branchPull', name: 'task/usage-ring' },
    };
    await settle();
    expect(card()?.textContent).toContain(
      'task/usage-ring has commits origin/task/usage-ring does not have, so it cannot go forward.',
    );
    expect(
      all('[data-git-card] button').map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim()),
    ).toEqual(['Close']);
    act.mockRestore();
    pull.mockRestore();
  });
});

describe('what is unfinished', () => {
  it('stays pinned with Continue, Skip and Abort, where it stopped and the conflicts left', async () => {
    const detail = repo.detail as RepoDetail;
    repo.take({
      ...detail,
      op: {
        kind: 'rebase',
        branch: 'task/git-hunks',
        onto: 'main',
        step: 2,
        total: 3,
        subject: 'Commit box keeps the draft',
        conflicts: true,
        id: null,
      },
    });
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    await settle();
    expect(card()?.dataset.gitStrip).toBe('unfinished');
    expect(card()?.textContent).toContain('Rebasing task/git-hunks onto main');
    expect(card()?.textContent).toContain('Stopped at “Commit box keeps the draft”');
    expect(button('Close')).toBeUndefined();
    expect([button('Continue'), button('Skip'), button('Abort')].every(Boolean)).toBe(true);
    repo.take(detail);
  });
});

describe('what went well', () => {
  const done = (): OpResult => ({
    kind: 'done',
    detail: repo.detail as RepoDetail,
    refsMoved: false,
    note: null,
  });

  it('is said for a moment after an operation the card showed running, then the card goes', async () => {
    vi.useFakeTimers();
    show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
    const run = push();
    repo.begun(run);
    repo.ended(run, done());
    await tick();
    flushSync();
    expect(card()?.dataset.gitStrip).toBe('done');
    expect(card()?.textContent?.trim()).toMatch(/^Pushed (\d+ commits? )?to /u);
    // It fades as its time ends, then it is gone.
    await vi.advanceTimersByTimeAsync(DONE_MS - 40);
    flushSync();
    expect(document.querySelector('[data-git-card]')?.className).toContain('animate-out');
    await vi.advanceTimersByTimeAsync(40);
    flushSync();
    expect([repo.done, card()]).toEqual([null, null]);
  });

  it('is not said of an operation that was quick, nor in the panel', async () => {
    show(OpStatus, { projectId: ATLAS, repo, look: 'notice' });
    const run = push();
    repo.begun(run);
    repo.ended(run, done());
    await settle();
    expect(repo.done).not.toBeNull();
    expect(document.querySelector('[data-git-strip="done"]')).toBeNull();
    repo.dismiss();
    const quick = push();
    quick.slow = false;
    repo.begun(quick);
    repo.ended(quick, done());
    expect(repo.done).toBeNull();
  });
});
