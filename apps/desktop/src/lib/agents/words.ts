// What the Agents panel says of an agent, a command and a schedule (docs/design/redesign/
// agents-inbox.md 2.1, 2.2): what an agent does now in plain words ("Reading lifecycle.rs",
// "Searching for size_for", "Waiting for 2 agents"), how it stands once it ended, and what a
// schedule is called. Words of the model and of tools are text, never markup.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { scheduleWords } from '$lib/activity/schedule';
import {
  callWords,
  firstLine,
  type AgentNode,
  type CommandNode,
  type NowLine,
  type ScheduleNode,
} from './model';

export type T = (key: MessageKey, params?: Params) => string;

/** A working agent's second line. */
export function nowText(line: NowLine, t: T): string {
  switch (line.kind) {
    case 'stopping':
      return t('agents.now.stopping');
    case 'waits':
      return t('agents.now.waits');
    case 'retrying':
      return t('agents.now.retrying');
    case 'waitingFor':
      return t('agents.now.waitingFor', { title: line.title });
    case 'waitingForMany':
      return t('agents.now.waitingForMany', { count: line.count });
    case 'call': {
      const words = callWords(line.item);
      return t(`agents.now.${words.word}`, { target: words.target });
    }
    case 'thinking':
      return t('agents.now.thinking');
    case 'writing':
      return t('agents.now.writing');
    case 'using':
      return t('agents.now.use', { target: line.tool });
    case 'starting':
      return t('agents.now.starting');
  }
}

/** An agent's title, or what it is. */
export function agentTitle(node: Pick<AgentNode, 'title'>, t: T): string {
  return firstLine(node.title) || t('agents.untitled');
}

/** How an agent that ended stands: "Finished, report is ready", "Failed: …", "Stopped". */
export function endedText(node: Pick<AgentNode, 'state' | 'report' | 'error'>, t: T): string {
  if (node.state === 'failed')
    return node.error
      ? t('agents.state.failedBecause', { reason: firstLine(node.error) })
      : t('agents.state.failed');
  if (node.state === 'stopped') return t('agents.state.stopped');
  return node.report ? t('agents.state.report') : t('agents.state.done');
}

/** How a command stands. */
export function commandText(node: Pick<CommandNode, 'state'>, t: T): string {
  const key: Record<CommandNode['state'], MessageKey> = {
    working: 'agents.state.running',
    done: 'agents.state.done',
    failed: 'agents.state.failed',
    stopped: 'agents.state.stopped',
  };
  return t(key[node.state]);
}

/** A schedule's title: its prompt's first line, else the CLI's words for it, else what it is. */
export function scheduleTitle(node: Pick<ScheduleNode, 'job' | 'prompt'>, t: T): string {
  return (
    firstLine(node.prompt ?? '') ||
    scheduleWords(node.job) ||
    t(node.job.source === 'wakeup' ? 'agents.wakeup' : 'agents.schedule')
  );
}

/** When a schedule fires: "At 20:15", or the CLI's words for a recurring one. */
export function scheduleWhen(node: Pick<ScheduleNode, 'job'>, t: T, moment: (ts: number) => string): string {
  const job = node.job;
  if (job.recurring) return scheduleWords(job) ?? (job.nextFireAt === null ? '' : moment(job.nextFireAt));
  return job.nextFireAt === null
    ? (scheduleWords(job) ?? '')
    : t('agents.schedule.at', { time: moment(job.nextFireAt) });
}
