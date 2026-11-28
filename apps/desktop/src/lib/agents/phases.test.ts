// A workflow's phases in the Agents panel: how each stands while the run works, between two phases,
// once it completed, failed or was stopped, and with no progress at all; the phase it is in
// ("Review · 2/5"); and what a phase holds at its right.
import { describe, expect, it } from 'vitest';
import type { WorkflowAgents, WorkflowPhaseProgress, WorkflowProgress } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import { currentPhase, workflowPhases, type PhaseRow } from './phases';
import { phaseFacts } from './words';

const t = i18n.t;
const TITLES = ['Clean', 'Review', 'Extract', 'Verify', 'Write'];

const agents = (over: Partial<WorkflowAgents> = {}): WorkflowAgents => {
  const a = { queued: 0, running: 0, done: 0, failed: 0, stopped: 0, skipped: 0, ...over };
  return { ...a, total: a.queued + a.running + a.done + a.failed + a.stopped + a.skipped };
};

/** The run's list as the adapter counts it: the five phases, with these agents by title. */
function progress(
  by: Readonly<Record<string, Partial<WorkflowAgents> & { at?: [number, number] }>>,
): WorkflowProgress {
  const phases = TITLES.map((title, i): WorkflowPhaseProgress => {
    const { at, ...counts } = by[title] ?? {};
    return {
      index: i + 1,
      title,
      child: false,
      agents: agents(counts),
      tokens: 0,
      startedAt: at?.[0] ?? null,
      endedAt: at?.[1] ?? null,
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
    expect(currentPhase(clean, 'working')).toMatchObject({ title: 'Clean', at: 1, total: 5 });
    // Clean is done, Review runs two and waits for a slot for one.
    const review = workflowPhases(
      TITLES,
      progress({ Clean: { done: 12, at: [1_000, 61_000] }, Review: { running: 2, queued: 1 } }),
      'working',
    );
    expect(states(review)).toEqual(['done', 'running', 'pending', 'pending', 'pending']);
    expect(review[0]?.durationMs).toBe(60_000);
    expect(currentPhase(review, 'needsYou')).toMatchObject({ title: 'Review', at: 2, total: 5 });
    // A phase the run went past without agents is done; between two phases it is in the last one
    // that had agents.
    const between = workflowPhases(
      TITLES,
      progress({ Clean: { done: 12 }, Extract: { done: 3 } }),
      'working',
    );
    expect(states(between)).toEqual(['done', 'done', 'done', 'pending', 'pending']);
    expect(currentPhase(between, 'working')).toMatchObject({ title: 'Extract', at: 3 });
    // Agents of two phases at once: the later one is where it is.
    const both = workflowPhases(
      TITLES,
      progress({ Clean: { running: 1 }, Review: { running: 1 } }),
      'working',
    );
    expect(currentPhase(both, 'working')?.title).toBe('Review');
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

  it('are all done once it completed; where it failed or stopped, that phase says so', () => {
    const done = workflowPhases(TITLES, progress({ Clean: { done: 12 }, Review: { running: 1 } }), 'done');
    expect(states(done)).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(currentPhase(done, 'done')).toBeNull();
    // A phase whose every agent failed (the script caught it and went on) stays failed.
    const caught = progress({ Clean: { done: 12 }, Review: { failed: 3 }, Extract: { done: 1 } });
    expect(states(workflowPhases(TITLES, caught, 'working')).slice(0, 3)).toEqual(['done', 'failed', 'done']);
    expect(states(workflowPhases(TITLES, caught, 'done'))).toEqual([
      'done',
      'failed',
      'done',
      'done',
      'done',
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

  it('say what they hold: agents finished while running, agents and time once done', () => {
    const row = (
      state: PhaseRow['state'],
      a: Partial<WorkflowAgents> | null,
      durationMs: number | null = null,
    ) => phaseFacts({ state, agents: a ? agents(a) : null, durationMs }, t);
    expect(row('running', { done: 2, failed: 1, running: 3, queued: 2 })).toBe('3/8 agents · 1 failed');
    expect(row('done', { done: 8 }, 72_000)).toBe('8 agents · 1:12');
    expect(row('done', { done: 1 })).toBe('1 agent');
    expect(row('done', {})).toBe('');
    expect(row('stopped', { done: 1, stopped: 2 })).toBe('1/3 agents');
    // A skipped agent finished as far as the run goes; a phase all of whose agents failed counts them.
    expect(row('running', { done: 1, skipped: 1, running: 1 })).toBe('2/3 agents');
    expect(row('failed', { failed: 3 })).toBe('3 agents · 3 failed');
    expect(row('failed', { done: 1, failed: 1, stopped: 1 })).toBe('2/3 agents · 1 failed');
    expect(row('pending', { queued: 0 })).toBe('');
    expect(row('unknown', null)).toBe('');
  });
});
