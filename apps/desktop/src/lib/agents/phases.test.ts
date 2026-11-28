// A workflow's phases in the Agents panel: how each stands while the run works, between two phases,
// once it completed, failed or was stopped, and with no progress at all; what each does; the phases
// it is in ("Review · phase 2 of 5", "Clean, Review · phases 1–2 of 5") and where it ended; what a
// phase holds in the workflow's view and in the list's branch; the branch itself; and the agents an
// open phase shows.
import { describe, expect, it } from 'vitest';
import type {
  WorkflowAgentRow,
  WorkflowAgents,
  WorkflowPhaseProgress,
  WorkflowProgress,
} from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import {
  BRANCH_AGENTS,
  currentPhase,
  endPhase,
  opensAtFirst,
  phaseAgents,
  phaseBranch,
  workflowPhases,
  type PhaseRow,
} from './phases';
import { branchValue, phaseFacts, phaseNow } from './words';

const t = i18n.t;
const TITLES = ['Clean', 'Review', 'Extract', 'Verify', 'Write'];

const agents = (over: Partial<WorkflowAgents> = {}): WorkflowAgents => {
  const a = { queued: 0, running: 0, done: 0, failed: 0, stopped: 0, skipped: 0, ...over };
  return { ...a, total: a.queued + a.running + a.done + a.failed + a.stopped + a.skipped };
};

/** One agent the adapter names under its phase. */
const named = (index: number, state: WorkflowAgentRow['state'], over: Partial<WorkflowAgentRow> = {}) => ({
  index,
  label: `agent:${index}`,
  state,
  tokens: 1_000 * index,
  startedAt: null,
  durationMs: null,
  error: null,
  ...over,
});

type Phase = Partial<WorkflowAgents> & {
  at?: [number, number];
  listed?: WorkflowAgentRow[];
  tokens?: number;
};

/** The run's list as the adapter counts it: the five phases, with these agents by title. */
function progress(by: Readonly<Record<string, Phase>>): WorkflowProgress {
  const phases = TITLES.map((title, i): WorkflowPhaseProgress => {
    const { at, listed = [], tokens = 0, ...counts } = by[title] ?? {};
    return {
      index: i + 1,
      title,
      child: false,
      agents: agents(counts),
      tokens,
      startedAt: at?.[0] ?? null,
      endedAt: at?.[1] ?? null,
      listed,
    };
  });
  const sum = agents();
  for (const p of phases)
    for (const k of ['queued', 'running', 'done', 'failed', 'stopped', 'skipped', 'total'] as const)
      sum[k] += p.agents[k];
  return { phases, agents: sum };
}

const states = (rows: readonly PhaseRow[]) => rows.map((r) => r.state);

describe('a workflow’s phases', () => {
  it('follow its agents while it works, never an agent’s label', () => {
    // Clean runs its twelfth agent (the CLI's label "clean:12").
    const clean = workflowPhases(TITLES, progress({ Clean: { done: 11, running: 1 } }), 'working');
    expect(states(clean)).toEqual(['running', 'pending', 'pending', 'pending', 'pending']);
    expect(currentPhase(clean, 'working')).toMatchObject({ titles: ['Clean'], from: 1, to: 1, total: 5 });
    // Clean is done, Review runs two and waits for a slot for one.
    const review = workflowPhases(
      TITLES,
      progress({ Clean: { done: 12, at: [1_000, 61_000] }, Review: { running: 2, queued: 1 } }),
      'working',
    );
    expect(states(review)).toEqual(['done', 'running', 'pending', 'pending', 'pending']);
    expect(review[0]?.durationMs).toBe(60_000);
    expect(currentPhase(review, 'needsYou')).toMatchObject({ titles: ['Review'], from: 2, total: 5 });
    // A phase the run went past without agents is done; between two phases it is in the last one
    // that had agents.
    const between = workflowPhases(
      TITLES,
      progress({ Clean: { done: 12 }, Extract: { done: 3 } }),
      'working',
    );
    expect(states(between)).toEqual(['done', 'done', 'done', 'pending', 'pending']);
    expect(currentPhase(between, 'working')).toMatchObject({ titles: ['Extract'], from: 3 });
    // Agents of two phases at once: it is in both.
    const both = workflowPhases(
      TITLES,
      progress({ Clean: { running: 1 }, Review: { running: 1 } }),
      'working',
    );
    const now = currentPhase(both, 'working');
    expect(now).toMatchObject({ titles: ['Clean', 'Review'], from: 1, to: 2, adjacent: true });
    expect(now && phaseNow(now, t)).toBe('Clean, Review · phases 1–2 of 5');
    // Two phases apart are only counted.
    const apart = currentPhase(
      workflowPhases(TITLES, progress({ Clean: { running: 1 }, Extract: { running: 1 } }), 'working'),
      'working',
    );
    expect(apart && phaseNow(apart, t)).toBe('Clean, Extract · 2 phases of 5');
    // A phase whose every agent failed failed; a skipped agent does not stop a working run.
    const failing = workflowPhases(
      TITLES,
      progress({ Clean: { failed: 2 }, Review: { done: 2, skipped: 1 }, Extract: { running: 1 } }),
      'working',
    );
    expect(states(failing)).toEqual(['failed', 'done', 'running', 'pending', 'pending']);
    // Before its first agent it is in no phase.
    expect(currentPhase(workflowPhases(TITLES, progress({}), 'working'), 'working')).toBeNull();
  });

  it('are done up to the last that worked once it completed; where it failed or stopped, that phase says so', () => {
    const done = workflowPhases(TITLES, progress({ Clean: { done: 12 }, Review: { running: 1 } }), 'done');
    // The phases after the last one with agents never ran: the script ended first.
    expect(states(done)).toEqual(['done', 'done', 'pending', 'pending', 'pending']);
    expect(currentPhase(done, 'done')).toBeNull();
    expect(phaseFacts(done[2] as PhaseRow, 'ended', t)).toEqual([{ text: 'Not run' }]);
    // One without agents before the last that worked was gone past.
    const past = progress({ Clean: { done: 12 }, Extract: { done: 2 }, Write: { done: 1 } });
    expect(states(workflowPhases(TITLES, past, 'done'))).toEqual(['done', 'done', 'done', 'done', 'done']);
    // A phase whose every agent failed (the script caught it and went on) stays failed.
    const caught = progress({ Clean: { done: 12 }, Review: { failed: 3 }, Extract: { done: 1 } });
    expect(states(workflowPhases(TITLES, caught, 'working')).slice(0, 3)).toEqual(['done', 'failed', 'done']);
    expect(states(workflowPhases(TITLES, caught, 'done'))).toEqual([
      'done',
      'failed',
      'done',
      'pending',
      'pending',
    ]);
    // The run's end cut its running agents off (`endedWithRun`): stopped, or failed with the run.
    const cut = progress({ Clean: { done: 12 }, Review: { done: 1, stopped: 2 } });
    expect(states(workflowPhases(TITLES, cut, 'stopped'))).toEqual([
      'done',
      'stopped',
      'pending',
      'pending',
      'pending',
    ]);
    expect(states(workflowPhases(TITLES, cut, 'failed'))[1]).toBe('failed');
    // A failed run's last phase with agents failed where one of them did; it is where the run ended.
    const failedOne = workflowPhases(
      TITLES,
      progress({
        Clean: { done: 12 },
        Review: { done: 5, failed: 1, listed: [named(18, 'failed', { error: '3 facts do not match' })] },
      }),
      'failed',
    );
    expect(states(failedOne)).toEqual(['done', 'failed', 'pending', 'pending', 'pending']);
    expect(endPhase(failedOne, 'failed')).toEqual({
      title: 'Review',
      at: 2,
      total: 5,
      error: '3 facts do not match',
    });
    expect(endPhase(workflowPhases(TITLES, cut, 'stopped'), 'stopped')).toMatchObject({ title: 'Review' });
    expect(endPhase(failedOne, 'done')).toBeNull();
    // An agent the user skipped long before is no cut: its phase stays done whatever the end.
    const skipped = progress({
      Clean: { done: 12 },
      Review: { done: 2, skipped: 1 },
      Extract: { stopped: 1 },
    });
    expect(states(workflowPhases(TITLES, skipped, 'failed'))).toEqual([
      'done',
      'done',
      'failed',
      'pending',
      'pending',
    ]);
    expect(states(workflowPhases(TITLES, skipped, 'stopped')).slice(0, 3)).toEqual([
      'done',
      'done',
      'stopped',
    ]);
  });

  it('without progress are the planned ones: done once it completed, else unknown', () => {
    expect(states(workflowPhases(TITLES, null, 'working'))).toEqual(Array(5).fill('unknown'));
    expect(states(workflowPhases(TITLES, null, 'done'))).toEqual(Array(5).fill('done'));
    expect(states(workflowPhases(TITLES, { phases: [], agents: agents() }, 'stopped'))).toEqual(
      Array(5).fill('unknown'),
    );
    expect(workflowPhases(null, null, 'working')).toEqual([]);
    // The run's own list wins over the plan (a phase() the plan did not name is in it).
    const own = workflowPhases(['Clean'], progress({}), 'working');
    expect(own.map((p) => p.title)).toEqual(TITLES);
  });

  it('take what each does from the plan, by its title', () => {
    const details = ['Strip doc references', null, 'Pull the facts out of docs/', null, null];
    expect(workflowPhases(TITLES, progress({}), 'working', details).map((p) => p.detail)).toEqual(details);
    expect(workflowPhases(TITLES, null, 'working', details)[0]?.detail).toBe('Strip doc references');
  });

  it('say what they hold in the view: agents done of all, those that failed, tokens; "Not run"', () => {
    const facts = (
      state: PhaseRow['state'],
      a: Partial<WorkflowAgents> | null,
      tokens: number | null = null,
    ) =>
      phaseFacts({ state, agents: a ? agents(a) : null, tokens }, 'working', t)
        .map((p) => (p.error ? `!${p.text}` : p.text))
        .join(' · ');
    expect(facts('running', { done: 2, failed: 1, running: 3, queued: 2 }, 790_000)).toBe(
      '3 of 8 agents done · !1 failed · 790k tokens',
    );
    expect(facts('done', { done: 14 }, 2_310_000)).toBe('14 agents · 2.31M tokens');
    expect(facts('done', { done: 1 })).toBe('1 agent');
    expect(facts('done', {})).toBe('');
    expect(facts('stopped', { done: 1, stopped: 2 })).toBe('1 of 3 agents done');
    // A skipped agent finished as far as the run goes; a phase all of whose agents failed counts them.
    expect(facts('running', { done: 1, skipped: 1, running: 1 })).toBe('2 of 3 agents done');
    expect(facts('failed', { failed: 3 })).toBe('3 agents · !3 failed');
    expect(facts('pending', {})).toBe('');
    expect(facts('unknown', null)).toBe('');
    // A phase the ended run never reached.
    expect(phaseFacts({ state: 'pending', agents: agents(), tokens: null }, 'ended', t)).toEqual([
      { text: 'Not run' },
    ]);
  });
});

describe('a working workflow’s branch in the list', () => {
  const running = (n: number) => Array.from({ length: n }, (_, i) => named(20 + i, 'running'));

  it('folds the phases it is past and those ahead; the one at work has its agents at work', () => {
    const phases = workflowPhases(
      TITLES,
      progress({
        Clean: { done: 14 },
        Review: { done: 14 },
        Extract: { done: 3, running: 3, listed: [named(29, 'done'), ...running(3)] },
      }),
      'working',
    );
    const branch = phaseBranch(phases, 'working');
    expect(branch.map((r) => r.kind)).toEqual(['fold', 'phase', 'agent', 'agent', 'agent', 'fold']);
    expect(branch.map((r) => branchValue(r, t))).toEqual(['28 agents', '3 of 6', '', '', '', 'next']);
    expect(branch[0]).toMatchObject({ state: 'done', titles: ['Clean', 'Review'] });
    expect(branch[5]).toMatchObject({ state: 'pending', titles: ['Verify', 'Write'] });
  });

  it('names at most BRANCH_AGENTS agents at work, then how many more; nothing before progress', () => {
    const phases = workflowPhases(
      TITLES,
      progress({ Clean: { running: 8, listed: running(BRANCH_AGENTS + 1) } }),
      'working',
    );
    const branch = phaseBranch(phases, 'working');
    expect(branch.filter((r) => r.kind === 'agent')).toHaveLength(BRANCH_AGENTS);
    expect(branch.find((r) => r.kind === 'more')).toMatchObject({ count: 8 - BRANCH_AGENTS });
    expect(phaseBranch(workflowPhases(TITLES, null, 'working'), 'working')).toEqual([]);
    expect(phaseBranch(workflowPhases(TITLES, progress({}), 'working'), 'working')).toEqual([]);
  });

  it('once it ended has every phase on its own, with its time', () => {
    const phases = workflowPhases(
      TITLES,
      progress({ Clean: { done: 14, at: [0, 860_000] }, Review: { done: 1, failed: 1 } }),
      'failed',
    );
    const branch = phaseBranch(phases, 'failed');
    expect(branch.map((r) => r.kind)).toEqual(Array(5).fill('phase'));
    expect(branch.map((r) => branchValue(r, t))).toEqual(['14:20', '1 failed', '', '', '']);
  });
});

describe('an open phase in the workflow’s view', () => {
  it('shows its agents at work, waiting or failed, and counts those that finished', () => {
    const phase = workflowPhases(
      TITLES,
      progress({
        Clean: {
          done: 3,
          failed: 1,
          running: 1,
          queued: 1,
          skipped: 1,
          listed: [
            named(1, 'done'),
            named(2, 'failed'),
            named(3, 'skipped'),
            named(4, 'running'),
            named(5, 'queued'),
          ],
        },
      }),
      'working',
    )[0] as PhaseRow;
    const a = phaseAgents(phase);
    expect(a.open.map((x) => x.index)).toEqual([2, 4, 5]);
    expect(a.finished.map((x) => x.index)).toEqual([1, 3]);
    expect(a.finishedCount).toBe(4);
    expect(a.unnamed).toBe(2);
    expect(opensAtFirst(phase)).toBe(true);
    expect(opensAtFirst({ state: 'done' })).toBe(false);
    expect(opensAtFirst({ state: 'failed' })).toBe(true);
  });
});
