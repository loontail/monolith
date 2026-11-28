// What the Agents panel says of an agent, a command and a schedule:
// what an agent does now in plain words ("Reading lifecycle.rs",
// "Searching for size_for", "Waiting for 2 agents", a workflow's "Review · 2/5" or, one without
// phases, "3/8 agents"), how it stands once it ended, what a workflow's phase holds ("3/8 agents",
// "8 agents · 1:12"), and what a schedule is called; and what a waiting chat asks, the Inbox's
// line 1. Words of the model and of tools are text, never markup.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { scheduleWords } from '$lib/activity/schedule';
import { workflowPlan } from '$lib/activity/workflow';
import { cardHeadline, cardKind, elicitationPayload, permissionPayload } from '$lib/cards/model';
import { formatSpan } from '$lib/chat/format';
import { baseName, hostOf, mcpServerName, mcpToolName } from '$lib/chat/tools';
import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import {
  callWords,
  firstLine,
  type AgentNode,
  type CommandNode,
  type NowLine,
  type ScheduleNode,
} from './model';
import { finishedAgents, type PhaseRow } from './phases';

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
    case 'phase':
      return t('agents.now.phase', { phase: line.title, at: line.at, total: line.total });
    case 'workflowAgents':
      return t('agents.phase.progress', { finished: line.finished, total: line.total });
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

/**
 * What a workflow's phase holds, at its right: while it runs (or where the run cut it off) how many
 * of its agents finished, "3/8 agents" (an agent the user skipped is out of the way); once done how
 * many it had and how long it took, "8 agents · 1:12", and a failed one whose every agent finished
 * how many it had; the agents that failed in all. Nothing for a phase that waits or is not known.
 */
export function phaseFacts(phase: Pick<PhaseRow, 'state' | 'agents' | 'durationMs'>, t: T): string {
  const a = phase.agents;
  if (phase.state === 'pending' || phase.state === 'unknown' || !a) return '';
  const parts: string[] = [];
  if (a.total > 0) {
    const finished = finishedAgents(a);
    if (phase.state === 'done' || (phase.state !== 'running' && finished === a.total))
      parts.push(
        a.total === 1 ? t('agents.phase.agents.one') : t('agents.phase.agents.many', { count: a.total }),
      );
    else parts.push(t('agents.phase.progress', { finished, total: a.total }));
  }
  if (a.failed > 0) parts.push(t('agents.phase.failed', { count: a.failed }));
  if (phase.durationMs !== null) parts.push(formatSpan(phase.durationMs));
  return parts.join(' · ');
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

// ---- What a waiting chat asks (the Inbox's line 1) ----

/** What a card asks in one line, and all of it (the line's tooltip when it says less). */
export interface AskLine {
  text: string;
  full: string;
}

/** The longest command line 1 shows. */
export const ASK_COMMAND_MAX = 60;

/** Where a command's own part ends: what it hands on (` -- `), a pipe, `&&`. */
const HANDS_ON = /^\s--(?:\s|$)/u;

/**
 * A command as line 1 shows it: its first line up to what it hands on (` -- `), a pipe or `&&`
 * outside quotes, at most ASK_COMMAND_MAX characters. "cargo test -p bridge -- --nocapture" reads
 * "cargo test -p bridge".
 */
export function askCommand(command: string): string {
  const line = firstLine(command);
  let quote: string | null = null;
  let end = line.length;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '|' || line.startsWith('&&', i) || HANDS_ON.test(line.slice(i))) {
      end = i;
      break;
    }
  }
  const cut = line.slice(0, end).trim() || line;
  return cut.length > ASK_COMMAND_MAX ? `${cut.slice(0, ASK_COMMAND_MAX - 1).trimEnd()}…` : cut;
}

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** A header in the middle of a sentence, up to ten words: "Currency" reads "currency", "API keys" stays. */
function midSentence(header: string): string {
  const words = header.split(/\s+/u).filter(Boolean).slice(0, 10).join(' ');
  return /^\p{Lu}\p{Ll}/u.test(words) ? `${words.charAt(0).toLowerCase()}${words.slice(1)}` : words;
}

/** A card's questions with their headers: the call's input, else its form. */
function questionsOf(
  request: Pick<InteractionRequest, 'payload' | 'form'>,
): { text: string; header: string | null }[] {
  const input = obj(obj(request.payload)?.toolInput);
  const asked = input && Array.isArray(input.questions) ? input.questions : null;
  if (asked)
    return asked.flatMap((q) => {
      const text = str(obj(q)?.question);
      return text ? [{ text, header: str(obj(q)?.header) }] : [];
    });
  const fields = Object.values(obj(obj(request.form ?? null)?.properties) ?? {});
  return fields.flatMap((f) => {
    const text = str(obj(f)?.title) ?? str(obj(f)?.description);
    return text ? [{ text, header: str(obj(f)?.description) }] : [];
  });
}

/** What a permission card asks: "Run cargo test -p bridge?", "Edit lib.rs?", "Use query of database?". */
function askPermission(request: Pick<InteractionRequest, 'payload' | 'title'>, t: T): AskLine {
  const p = permissionPayload(request);
  const input = obj(p.input);
  const same = (text: string): AskLine => ({ text, full: text });
  const use = same(t('inbox.ask.use', { tool: p.tool }));
  const path = str(input?.file_path) ?? str(input?.notebook_path) ?? str(input?.path);
  const file = (key: MessageKey): AskLine =>
    path ? { text: t(key, { file: baseName(path) }), full: t(key, { file: path }) } : use;
  switch (p.tool) {
    case 'Bash':
    case 'PowerShell': {
      const command = str(input?.command);
      return command
        ? {
            text: t('inbox.ask.run', { command: askCommand(command) }),
            full: t('inbox.ask.run', { command }),
          }
        : use;
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return file('inbox.ask.edit');
    case 'Write':
      return file('inbox.ask.write');
    case 'Read':
      return file('inbox.ask.read');
    case 'WebFetch': {
      const url = str(input?.url);
      return url
        ? { text: t('inbox.ask.open', { host: hostOf(url) }), full: t('inbox.ask.open', { host: url }) }
        : use;
    }
    case 'WebSearch': {
      const query = str(input?.query);
      const text = t('inbox.ask.webSearch');
      return { text, full: query ? t('inbox.ask.webSearchFor', { query }) : text };
    }
    case 'Agent':
    case 'Task': {
      const title =
        firstLine(str(input?.description) ?? str(input?.subagent_type) ?? '') || t('agents.untitled');
      return same(t('inbox.ask.agent', { title }));
    }
    case 'Workflow': {
      const name = workflowPlan(p.input).name;
      return name ? same(t('inbox.ask.workflow', { name })) : use;
    }
    default: {
      const server = p.server ?? (p.tool.startsWith('mcp__') ? mcpServerName(p.tool, null) : '');
      return server ? same(t('inbox.ask.mcp', { tool: mcpToolName(p.tool), server })) : use;
    }
  }
}

/** How many questions, in words: "Two" to "Four" (the CLI asks at most four), else digits. */
const COUNT_WORDS: Readonly<Record<number, MessageKey>> = {
  2: 'inbox.count.2',
  3: 'inbox.count.3',
  4: 'inbox.count.4',
};

/**
 * What a waiting chat asks, in one line: a permission as a question about its call, one
 * question as itself, several by how many and what about, a plan, an MCP server's form. A card
 * whose request is not read yet: "Needs you". Words of the model and of tools are text.
 */
export function askText(
  request: Pick<InteractionRequest, 'kind' | 'title' | 'payload' | 'form'> | null | undefined,
  t: T,
): AskLine {
  const same = (text: string): AskLine => ({ text, full: text });
  if (!request) return same(t('inbox.needsYou'));
  switch (cardKind(request.kind)) {
    case 'permission':
      return askPermission(request, t);
    case 'question': {
      const questions = questionsOf(request);
      const [first, ...rest] = questions;
      if (!first) return same(cardHeadline(request));
      if (rest.length === 0) return same(firstLine(first.text));
      const words = COUNT_WORDS[questions.length];
      const count = words ? t(words) : String(questions.length);
      const header = first.header;
      const text =
        header !== null && rest.every((q) => q.header === header)
          ? t('inbox.ask.questionsAbout', { count, header: midSentence(header) })
          : t('inbox.ask.questions', { count });
      return { text, full: [text, ...questions.map((q) => q.text)].join('\n') };
    }
    case 'plan':
      return same(t('inbox.ask.plan'));
    case 'elicitation':
      return same(t('inbox.ask.input', { server: elicitationPayload(request).server }));
    default:
      return same(cardHeadline(request));
  }
}
