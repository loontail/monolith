// The Activity view's icons and words per kind of work (orchestration §7: lucide icons,
// `bot` agents, `square-terminal` shells, `activity` watchers, `workflow` workflows, `plug`
// MCP, `cloud` remote, `alarm-clock` scheduled).

import Activity from '@lucide/svelte/icons/activity';
import AlarmClock from '@lucide/svelte/icons/alarm-clock';
import Bot from '@lucide/svelte/icons/bot';
import Cloud from '@lucide/svelte/icons/cloud';
import Plug from '@lucide/svelte/icons/plug';
import SquareTerminal from '@lucide/svelte/icons/square-terminal';
import Workflow from '@lucide/svelte/icons/workflow';
import type { TaskKind } from '$lib/chat/events';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { Count } from '$lib/activity/model';

export const KIND_ICON = {
  agent: Bot,
  shell: SquareTerminal,
  workflow: Workflow,
  monitor: Activity,
  mcp: Plug,
  remote: Cloud,
  other: Activity,
} as const satisfies Record<TaskKind, typeof Bot>;

export const SCHEDULE_ICON = AlarmClock;

export const KIND_LABEL: Readonly<Record<TaskKind, MessageKey>> = {
  agent: 'activity.kind.agent',
  shell: 'activity.kind.shell',
  workflow: 'activity.kind.workflow',
  monitor: 'activity.kind.monitor',
  mcp: 'activity.kind.mcp',
  remote: 'activity.kind.remote',
  other: 'activity.kind.other',
};

/** "2 agents", "1 command", "1 scheduled": [one, many] per counted kind. */
export const COUNT_LABEL: Readonly<Record<Count['kind'], [MessageKey, MessageKey]>> = {
  agent: ['activity.count.agent.one', 'activity.count.agent'],
  workflow: ['activity.count.workflow.one', 'activity.count.workflow'],
  shell: ['activity.count.shell.one', 'activity.count.shell'],
  monitor: ['activity.count.monitor.one', 'activity.count.monitor'],
  mcp: ['activity.count.mcp.one', 'activity.count.mcp'],
  remote: ['activity.count.remote.one', 'activity.count.remote'],
  other: ['activity.count.other.one', 'activity.count.other'],
  scheduled: ['activity.count.scheduled.one', 'activity.count.scheduled'],
};

/** The counts as the activity line and the Activity tab say them: "2 agents · 1 command". */
export function countsText(
  counts: readonly Count[],
  t: (key: MessageKey, params?: Params) => string,
): string {
  return counts.map((c) => t(COUNT_LABEL[c.kind][c.count === 1 ? 0 : 1], { count: c.count })).join(' · ');
}
