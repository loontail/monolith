// A workflow's phases as the Agents panel shows them: the run's own list from its progress (every
// phase of `meta.phases`, then each new `phase()`), each with how it stands, what it does (the
// script's `detail`), its agents and its times; the planned list of its call's input until a
// progress came. Which phase runs is read from the agents of each phase, never from an agent's
// label. The list hangs a working run's phases under it as a branch: the phases it is past folded
// into one row, those at work each with their agents at work, those ahead folded into one. Pure
// functions; nothing here writes anything.

import type { WorkflowAgentRow, WorkflowAgents, WorkflowProgress } from '$lib/chat/events';

/** How a phase stands; `unknown` while no progress said (a mark is not drawn). */
export type PhaseState = 'pending' | 'running' | 'done' | 'failed' | 'stopped' | 'unknown';

/** How the workflow itself stands (an AgentNode's state). */
export type RunState = 'working' | 'needsYou' | 'done' | 'failed' | 'stopped';

export interface PhaseRow {
  key: string;
  /** Its place in the run's list, from 1. */
  at: number;
  title: string;
  /** What it does, when the script says (`meta.phases[].detail`). */
  detail: string | null;
  state: PhaseState;
  /** Its agents, when a progress said. */
  agents: WorkflowAgents | null;
  /** What its agents spent, when a progress said. */
  tokens: number | null;
  /** When its first agent started (ms since the epoch). */
  startedAt: number | null;
  /** How long it ran, once it ended and its times are known (ms). */
  durationMs: number | null;
  /** Some of its agents, in the order the run started them (the adapter's `listed`). */
  listed: readonly WorkflowAgentRow[];
}

/** The phases a working run is in: one, or several it works on at once ("Clean, Review"). */
export interface CurrentPhase {
  titles: string[];
  /** The places in the list of the first and the last of them, from 1. */
  from: number;
  to: number;
  /** No phase stands between them ("phases 1–2"); else they are only counted. */
  adjacent: boolean;
  total: number;
}

/** The phase where an ended run failed or was stopped. */
export interface EndPhase {
  title: string;
  at: number;
  total: number;
  /** Why the first of its agents that failed failed. */
  error: string | null;
}

const busy = (a: WorkflowAgents) => a.running + a.queued > 0;
const allFailed = (a: WorkflowAgents) => a.total > 0 && a.failed === a.total;
const ended = (run: RunState) => run === 'done' || run === 'failed' || run === 'stopped';

/** How many agents finished: done, failed or skipped by the user; not those at work or cut off. */
export const finishedAgents = (a: WorkflowAgents) => a.total - a.running - a.queued - a.stopped;

/**
 * The phases of a workflow that stands at `run`.
 * - From its progress: a phase whose agents work runs; one whose every agent failed failed; one
 *   whose agents all finished (or the user skipped) is done, and so is one before the last phase
 *   that had agents (the run went past it); the rest wait. Once the run completed every phase up
 *   to its last one with agents is done but one whose every agent failed, and those after it
 *   never ran (they stay waiting: "Not run"); once it failed or was stopped, a phase it cut off
 *   (agents still at work, or ended with the run) failed or stopped, a failed run's last phase
 *   with agents failed when one of them did, and one it never reached stays waiting. An agent the
 *   user skipped cuts nothing off.
 * - Without progress: the planned phases, all done once the run completed, else unknown.
 * What a phase does comes from the plan (`details`, beside `planned`), by its title.
 */
export function workflowPhases(
  planned: readonly string[] | null,
  progress: WorkflowProgress | null,
  run: RunState,
  details: readonly (string | null)[] | null = null,
): PhaseRow[] {
  const detailOf = new Map<string, string>();
  (planned ?? []).forEach((title, i) => {
    const detail = details?.[i];
    if (detail && !detailOf.has(title)) detailOf.set(title, detail);
  });
  if (!progress || progress.phases.length === 0)
    return (planned ?? []).map((title, i) => ({
      key: `plan:${i}`,
      at: i + 1,
      title,
      detail: detailOf.get(title) ?? null,
      state: run === 'done' ? 'done' : 'unknown',
      agents: null,
      tokens: null,
      startedAt: null,
      durationMs: null,
      listed: [],
    }));
  const phases = progress.phases;
  const last = phases.findLastIndex((p) => p.agents.total > 0);
  return phases.map((p, i): PhaseRow => {
    const { agents, startedAt, endedAt } = p;
    const cut = busy(agents) || (ended(run) && agents.stopped > 0);
    let state: PhaseState;
    // A completed run went past the phases before its last one with agents; one after it that
    // had none never ran (the script ended first).
    if (run === 'done')
      state = allFailed(agents) ? 'failed' : agents.total > 0 || i < last ? 'done' : 'pending';
    else if (cut) state = !ended(run) ? 'running' : run === 'failed' ? 'failed' : 'stopped';
    else if (allFailed(agents) || (run === 'failed' && i === last && agents.failed > 0)) state = 'failed';
    else if (agents.total > 0 || i < last) state = 'done';
    else state = 'pending';
    const over = state === 'done' || state === 'failed' || state === 'stopped';
    const timed = over && startedAt !== null && endedAt !== null && endedAt >= startedAt;
    return {
      key: `phase:${p.index}`,
      at: i + 1,
      title: p.title,
      detail: detailOf.get(p.title) ?? null,
      state,
      agents,
      tokens: agents.total > 0 ? p.tokens : null,
      startedAt,
      durationMs: timed ? endedAt - startedAt : null,
      listed: p.listed,
    };
  });
}

/**
 * The phases a working run is in: those that run; between two phases, the last one that had
 * agents. Null before its first agent, without progress, or once it ended.
 */
export function currentPhase(phases: readonly PhaseRow[], run: RunState): CurrentPhase | null {
  if (ended(run)) return null;
  let at = phases.flatMap((p, i) => (p.state === 'running' ? [i] : []));
  if (at.length === 0) {
    const last = phases.findLastIndex((p) => p.state === 'done' && (p.agents?.total ?? 0) > 0);
    at = last < 0 ? [] : [last];
  }
  const first = at[0];
  const end = at.at(-1);
  if (first === undefined || end === undefined) return null;
  return {
    titles: at.map((i) => phases[i]?.title ?? ''),
    from: first + 1,
    to: end + 1,
    adjacent: end - first === at.length - 1,
    total: phases.length,
  };
}

/** Where a run that failed or was stopped ended: its first phase that failed, or that it stopped. */
export function endPhase(phases: readonly PhaseRow[], run: RunState): EndPhase | null {
  if (run !== 'failed' && run !== 'stopped') return null;
  const at = phases.findIndex((p) => p.state === (run === 'failed' ? 'failed' : 'stopped'));
  const phase = phases[at];
  if (!phase) return null;
  const error = phase.listed.find((a) => a.state === 'failed' && a.error)?.error ?? null;
  return { title: phase.title, at: at + 1, total: phases.length, error };
}

// ---- The list's branch of a workflow ----

/** At most this many agents at work hang under a phase in the list; the rest are counted. */
export const BRANCH_AGENTS = 5;

export type BranchRow =
  /** Phases folded into one row: those the run is past, or those ahead of it. */
  | { kind: 'fold'; key: string; state: 'done' | 'pending'; titles: string[]; agents: number }
  | { kind: 'phase'; key: string; phase: PhaseRow }
  /** An agent at work of the phase above. */
  | { kind: 'agent'; key: string; agent: WorkflowAgentRow }
  /** Agents at work of the phase above past those named. */
  | { kind: 'more'; key: string; count: number };

/**
 * A workflow's branch in the list. While it works: each run of phases it is past folded into one
 * row, each phase at work, failed or stopped on its own with its agents at work under one that
 * runs (BRANCH_AGENTS, then how many more), and the phases ahead folded into one row; nothing while
 * no progress said how they stand. Once it ended: every phase on its own.
 */
export function phaseBranch(phases: readonly PhaseRow[], run: RunState): BranchRow[] {
  if (ended(run)) return phases.map((phase) => ({ kind: 'phase', key: phase.key, phase }));
  if (!phases.some((p) => p.state !== 'unknown' && p.state !== 'pending')) return [];
  const out: BranchRow[] = [];
  for (const phase of phases) {
    const state = phase.state;
    if (state === 'done' || state === 'pending' || state === 'unknown') {
      const fold = state === 'done' ? 'done' : 'pending';
      const prev = out.at(-1);
      if (prev?.kind === 'fold' && prev.state === fold) {
        prev.titles.push(phase.title);
        prev.agents += phase.agents?.total ?? 0;
      } else
        out.push({
          kind: 'fold',
          key: `fold:${phase.key}`,
          state: fold,
          titles: [phase.title],
          agents: phase.agents?.total ?? 0,
        });
      continue;
    }
    out.push({ kind: 'phase', key: phase.key, phase });
    if (state !== 'running') continue;
    const atWork = phase.listed.filter((a) => a.state === 'running');
    for (const agent of atWork.slice(0, BRANCH_AGENTS))
      out.push({ kind: 'agent', key: `${phase.key}:agent:${agent.index}`, agent });
    const more = (phase.agents?.running ?? 0) - Math.min(atWork.length, BRANCH_AGENTS);
    if (more > 0) out.push({ kind: 'more', key: `${phase.key}:more`, count: more });
  }
  return out;
}

// ---- A phase's agents in the view of its workflow ----

/** What an open phase shows of its agents. */
export interface PhaseAgents {
  /** Those at work, waiting, failed or cut off. */
  open: WorkflowAgentRow[];
  /** Those that finished well (done, or skipped by the user). */
  finished: WorkflowAgentRow[];
  /** How many finished well, named or not. */
  finishedCount: number;
  /** How many of its agents no row names: past those the adapter keeps. */
  unnamed: number;
}

const OPEN: ReadonlySet<WorkflowAgentRow['state']> = new Set(['running', 'queued', 'failed', 'stopped']);

export function phaseAgents(phase: Pick<PhaseRow, 'agents' | 'listed'>): PhaseAgents {
  const a = phase.agents;
  return {
    open: phase.listed.filter((x) => OPEN.has(x.state)),
    finished: phase.listed.filter((x) => !OPEN.has(x.state)),
    finishedCount: a ? a.done + a.skipped : 0,
    unnamed: Math.max(0, (a?.total ?? 0) - phase.listed.length),
  };
}

/** A phase opens at first in its workflow's view while it runs, and where the run failed. */
export function opensAtFirst(phase: Pick<PhaseRow, 'state'>): boolean {
  return phase.state === 'running' || phase.state === 'failed';
}
