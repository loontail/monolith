// An operation where it was started, in a DOM: the pill of the branch checked out turns, shades itself
// up to how far it is and says the figure, × under the pointer stops it; the card in the graph's
// corner says nothing of it then, but a screen reader hears it. A failure rims the pill and opens its
// popup there, which × closes. What has no pill or node (a commit) the card says as before.

import { flushSync, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git, gitOps } from '$lib/git';
import type { GitOp } from '$lib/git/api';
import { RunningOp } from '$lib/git/ops.svelte';
import { gitId, type TabRef } from '$lib/layout/strip';
import { TABS } from '../shell/registry';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
import GraphOf from './GraphView.svelte';
import StatusOf from './OpStatus.svelte';

type View = Component<Record<string, unknown>>;
const GraphView = GraphOf as unknown as View;
const OpStatus = StatusOf as unknown as View;

vi.mock('svelte/motion', async (original) => ({
  ...(await original<typeof import('svelte/motion')>()),
  prefersReducedMotion: { current: true },
}));

const TARGET = 'refs/heads/task/usage-ring';
const SWITCH: GitOp = { op: 'switch', to: { kind: 'local', name: 'task/usage-ring' } };

let repo: RepoState;

beforeEach(async () => {
  await installDevMocks('ref');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  onTestFinished(repo.look('tab'));
  await repo.refresh();
  await repo.needRefs();
  repo.failure = null;
  repo.running = [];
});
afterEach(cleanup);

/** The graph with its card, the row of task/usage-ring in view. */
async function graph() {
  show(GraphView, { projectId: ATLAS, repo, visible: true });
  show(OpStatus, { projectId: ATLAS, repo, look: 'card' });
  await settle();
  const oid = repo.refs?.tips.find((t) => t.full === TARGET)?.oid;
  if (oid) repo.show(oid);
  await settle();
  $('[data-git-rows]').dispatchEvent(new Event('scroll'));
  await settle();
}
const pill = () =>
  all('[data-git-rows] [data-git-names] [data-ref]').find((p) => p.dataset.gitRef === TARGET);

/** An operation that runs as the core reports it. */
function running(op: GitOp): RunningOp {
  const run = new RunningOp(op);
  run.id = 9;
  run.cancellable = true;
  run.slow = true;
  run.phase = 'Updating files';
  run.percent = 30;
  repo.begun(run);
  return run;
}

describe('what runs on a pill', () => {
  it('turns on the pill, shades it to how far it is with the figure in its tail, and the card says nothing', async () => {
    await graph();
    running(SWITCH);
    await settle();
    const at = pill();
    expect(at?.dataset.refLive).toBe('running');
    expect(at?.getAttribute('aria-busy')).toBe('true');
    expect(at?.querySelector('[data-spinner]')).not.toBeNull();
    const bar = at?.querySelector('[role="progressbar"]');
    expect([
      bar?.textContent?.trim(),
      bar?.getAttribute('aria-valuenow'),
      bar?.getAttribute('aria-label'),
    ]).toEqual(['30%', '30', 'Switching to task/usage-ring']);
    expect(at?.style.getPropertyValue('--ref-done')).toBe('30%');
    // Its phase is its tooltip's.
    expect(at?.dataset.tip).toContain('Updating files');
    expect(document.querySelector('[data-git-card]')).toBeNull();
    expect($('[data-git-said]').textContent?.trim()).toBe('Switching to task/usage-ring');
  });

  it('stops by the × in its tail, once', async () => {
    await graph();
    const run = running(SWITCH);
    await settle();
    const cancel = vi.spyOn(gitOps, 'cancel').mockResolvedValue();
    pill()?.querySelector<HTMLButtonElement>('[data-ref-stop]')?.click();
    expect(cancel).toHaveBeenCalledWith(run);
    cancel.mockRestore();
  });

  it('turns the clouds of the pills a fetch reads, with no figure', async () => {
    await graph();
    running({ op: 'fetch', remote: null });
    await settle();
    const turning = all('[data-git-rows] [data-git-names] [data-ref-live="running"]');
    expect(turning.length).toBeGreaterThan(0);
    for (const one of turning) {
      expect(one.querySelector('[data-ref-places] [data-spinner]')).not.toBeNull();
      expect(one.querySelector('[data-ref-percent]')).toBeNull();
    }
  });
});

describe('a failure on a pill', () => {
  it('rims it, opens its popup at it with what can be done, and × closes the failure', async () => {
    await graph();
    const run = running(SWITCH);
    repo.running = [];
    repo.failed({ code: 'indexLocked', subject: null, files: [], line: '', output: true, op: 3 }, run.op);
    await settle();
    flushSync();
    expect(pill()?.dataset.refLive).toBe('failed');
    const popup = $('[data-git-live-failure]');
    expect(popup.querySelector('[role="alert"]')?.textContent).toContain(
      'Switching to task/usage-ring failed',
    );
    const names = all('[data-git-live-failure] button').map(
      (b) => b.getAttribute('aria-label') ?? b.textContent?.trim(),
    );
    expect(names).toEqual(['Try again', 'Show output', 'Close']);
    expect(document.querySelector('[data-git-card]')).toBeNull();
    $('[data-git-live-close]').click();
    await settle();
    expect([repo.failure, pill()?.dataset.refLive]).toEqual([null, undefined]);
  });
});

describe('what has no place of its own', () => {
  it('is the card’s, as before', async () => {
    await graph();
    running({ op: 'commit', message: 'm', amend: false, skipHooks: false });
    await settle();
    expect($('[data-git-card] [data-git-strip]').dataset.gitStrip).toBe('running');
    expect(document.querySelector('[data-ref-live]')).toBeNull();
  });
});

describe('the Git tab', () => {
  it('turns in its icon’s place while an operation of its repository takes its time', () => {
    const tab: TabRef = {
      id: gitId(ATLAS, repo.view.path),
      kind: 'git',
      title: '',
      projectId: ATLAS,
      repo: repo.view.key,
    };
    const run = new RunningOp({ op: 'fetch', remote: null });
    repo.running = [run];
    expect(TABS.git.mark?.(tab)).toBeNull();
    run.slow = true;
    expect(TABS.git.mark?.(tab)).toBe('working');
    repo.running = [];
    expect(TABS.git.mark?.(tab)).toBeNull();
  });
});
