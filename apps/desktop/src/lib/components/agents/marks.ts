// The marks of the Agents panel, one set for the list and every view: an agent's or a command's,
// a workflow phase's and one agent's of a workflow run. What works spins, green is done, red failed,
// a ring waits or was cut off.

import type { AgentState, CommandState } from '$lib/agents/model';
import type { PhaseState } from '$lib/agents/phases';
import type { WorkflowAgentState } from '$lib/chat/events';
import type { MarkState } from '@monolith/design-system';

export const AGENT_MARK: Readonly<Record<AgentState | CommandState, MarkState>> = {
  working: 'working',
  needsYou: 'needsYou',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
};

/** A phase that waits has a ring; one no progress spoke of has no mark. */
export const PHASE_MARK: Readonly<Record<PhaseState, MarkState>> = {
  pending: 'available',
  running: 'working',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
  unknown: 'none',
};

/** One agent of a workflow run: waiting for a slot has a ring, as one the user skipped. */
export const RUN_AGENT_MARK: Readonly<Record<WorkflowAgentState, MarkState>> = {
  queued: 'available',
  running: 'working',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
  skipped: 'stopped',
};
