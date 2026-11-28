// A workflow's phases as the Agents panel shows them: the run's own list from its progress (every
// phase of `meta.phases`, then each new `phase()`), each with how it stands and its agents; the
// planned list of its call's input until a progress came. Which phase runs is read from the agents
// of each phase, never from an agent's label. Pure functions; nothing here writes anything.

import type { WorkflowAgents, WorkflowProgress } from '$lib/chat/events';

/** How a phase stands; `unknown` while no progress said (a mark is not drawn). */
export type PhaseState = 'pending' | 'running' | 'done' | 'failed' | 'stopped' | 'unknown';

/** How the workflow itself stands (an AgentNode's state). */
export type RunState = 'working' | 'needsYou' | 'done' | 'failed' | 'stopped';

export interface PhaseRow {
  key: string;
  title: string;
  state: PhaseState;
  /** Its agents, when a progress said. */
  agents: WorkflowAgents | null;
  /** How long it ran, once it finished and its times are known (ms). */
  durationMs: number | null;
}

/** The phase that runs now, and where it stands in the run's list ("Review · 2/5"). */
export interface CurrentPhase {
  title: string;
  /** Its place in the list, from 1. */
  at: number;
  total: number;
  agents: WorkflowAgents | null;
}

const busy = (a: WorkflowAgents) => a.running + a.queued > 0;
const allFailed = (a: WorkflowAgents) => a.total > 0 && a.failed === a.total;

/** How many agents finished: done, failed or skipped by the user; not those at work or cut off. */
export const finishedAgents = (a: WorkflowAgents) => a.total - a.running - a.queued - a.stopped;

/**
 * The phases of a workflow that stands at `run`.
 * - From its progress: a phase whose agents work runs; one whose every agent failed failed; one
 *   whose agents all finished (or the user skipped) is done, and so is one before the last phase
 *   that had agents (the run went past it); the rest wait. Once the run completed every phase is
 *   done but one whose every agent failed; once it failed or was stopped, a phase it cut off
 *   (agents still at work, or ended with the run) failed or stopped, and one it never reached
 *   stays waiting. An agent the user skipped cuts nothing off.
 * - Without progress: the planned phases, all done once the run completed, else unknown.
 */
export function workflowPhases(
  planned: readonly string[] | null,
  progress: WorkflowProgress | null,
  run: RunState,
): PhaseRow[] {
  const ended = run === 'done' || run === 'failed' || run === 'stopped';
  if (!progress || progress.phases.length === 0)
    return (planned ?? []).map((title, i) => ({
      key: `plan:${i}`,
      title,
      state: run === 'done' ? 'done' : 'unknown',
      agents: null,
      durationMs: null,
    }));
  const phases = progress.phases;
  const last = phases.findLastIndex((p) => p.agents.total > 0);
  return phases.map((p, i): PhaseRow => {
    const { agents, startedAt, endedAt } = p;
    const cut = busy(agents) || (ended && agents.stopped > 0);
    let state: PhaseState;
    if (run === 'done') state = allFailed(agents) ? 'failed' : 'done';
    else if (cut) state = !ended ? 'running' : run === 'failed' ? 'failed' : 'stopped';
    else if (allFailed(agents)) state = 'failed';
    else if (agents.total > 0 || i < last) state = 'done';
    else state = 'pending';
    const timed = state === 'done' && startedAt !== null && endedAt !== null && endedAt >= startedAt;
    return {
      key: `phase:${p.index}`,
      title: p.title,
      state,
      agents,
      durationMs: timed ? endedAt - startedAt : null,
    };
  });
}

/**
 * The phase a working run is in: the last one that runs; between two phases, the last one that
 * had agents. Null before its first agent, without progress, or once it ended.
 */
export function currentPhase(phases: readonly PhaseRow[], run: RunState): CurrentPhase | null {
  if (run !== 'working' && run !== 'needsYou') return null;
  let at = phases.findLastIndex((p) => p.state === 'running');
  if (at < 0) at = phases.findLastIndex((p) => p.state === 'done' && (p.agents?.total ?? 0) > 0);
  const phase = phases[at];
  return phase ? { title: phase.title, at: at + 1, total: phases.length, agents: phase.agents } : null;
}
