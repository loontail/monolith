// What the Agents panel says of an agent, a command and a schedule:
// what an agent does now in plain words ("Reading lifecycle.rs",
// "Searching for size_for", "Waiting for 2 agents", a workflow's "Review · phase 2 of 5" or, one
// without phases, "3/8 agents"), how it stands once it ended ("Failed in Verify: …"), a workflow's
// facts ("5m tokens · 21:48 · 34 agents"), what its phases hold in its view ("3 of 6 agents done
// · 790k tokens") and in the list's branch ("3 of 6", "28 agents", "next"), and what a schedule is
// called; and what a waiting chat asks, the Inbox's line 1. Words of the model and of tools are
// text, never markup.

import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import { scheduleWords } from '$lib/activity/schedule';
import { workflowPlan } from '$lib/activity/workflow';
import { cardHeadline, cardKind, elicitationPayload, permissionPayload } from '$lib/cards/model';
import { formatSpan } from '$lib/chat/format';
import { kTokens, shortTokens } from '$lib/usage/tokens';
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
import { finishedAgents, type BranchRow, type CurrentPhase, type PhaseRow } from './phases';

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
      return phaseNow(line.phase, t);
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

/** The phases a working workflow is in: "Extract · phase 3 of 5", "Clean, Review · phases 1–2 of 5". */
export function phaseNow(phase: CurrentPhase, t: T): string {
  const names = phase.titles.join(', ');
  if (phase.titles.length === 1)
    return t('agents.now.phase', { phase: names, at: phase.from, total: phase.total });
  return phase.adjacent
    ? t('agents.now.phases', { phases: names, from: phase.from, to: phase.to, total: phase.total })
    : t('agents.now.phasesApart', { phases: names, count: phase.titles.length, total: phase.total });
}

const agentCount = (count: number, t: T) =>
  count === 1 ? t('agents.phase.agents.one') : t('agents.phase.agents.many', { count });

/** One part of a line of facts; a count of failed agents is said in red. */
export interface FactPart {
  text: string;
  error?: boolean;
}

/**
 * What a phase holds, under its name in its workflow's view: while it runs (or where the run cut it
 * off) how many of its agents finished, "3 of 6 agents done" (an agent the user skipped is out of
 * the way); once it ended how many it had, "14 agents"; then those that failed and its tokens.
 * "Not run" for a phase the ended run never reached; nothing for one that waits or is not known.
 */
export function phaseFacts(
  phase: Pick<PhaseRow, 'state' | 'agents' | 'tokens'>,
  run: 'working' | 'ended',
  t: T,
): FactPart[] {
  const a = phase.agents;
  if (phase.state === 'pending') return run === 'ended' && a ? [{ text: t('agents.phase.notRun') }] : [];
  if (phase.state === 'unknown' || !a || a.total === 0) return [];
  const finished = finishedAgents(a);
  const parts: FactPart[] = [
    phase.state === 'done' || (phase.state !== 'running' && finished === a.total)
      ? { text: agentCount(a.total, t) }
      : { text: t('agents.phase.doneOf', { finished, total: a.total }) },
  ];
  if (a.failed > 0) parts.push({ text: t('agents.phase.failed', { count: a.failed }), error: true });
  if (phase.tokens) parts.push({ text: t('agents.facts.tokens', { count: shortTokens(phase.tokens) }) });
  return parts;
}

/**
 * What a row of a workflow's branch in the list says at its right: a phase at work how many of its
 * agents finished, "3 of 6"; one that failed how many failed; once the run ended how long a phase
 * took; the phases it is past how many agents they had, "28 agents"; those ahead "next".
 */
export function branchValue(row: BranchRow, t: T): string {
  if (row.kind === 'fold')
    return row.state === 'pending' ? t('agents.phase.next') : row.agents > 0 ? agentCount(row.agents, t) : '';
  if (row.kind !== 'phase') return '';
  const { state, agents: a, durationMs } = row.phase;
  if (durationMs !== null && state !== 'running') return formatSpan(durationMs);
  if (!a || a.total === 0) return '';
  if (state === 'failed' && a.failed > 0) return t('agents.phase.failed', { count: a.failed });
  return t('agents.phase.of', { finished: finishedAgents(a), total: a.total });
}

/** How many agents an ended run's phase had, after its name in the list: "14 agents". */
export function phaseCount(phase: Pick<PhaseRow, 'state' | 'agents'>, t: T): string {
  const total = phase.agents?.total ?? 0;
  if (total > 0) return agentCount(total, t);
  return phase.state === 'pending' && phase.agents ? t('agents.phase.notRun') : '';
}

/**
 * A workflow's facts under how it stands: its tokens, how long it ran, how many agents it started,
 * "5m tokens · 21:48 · 34 agents".
 */
export function workflowFacts(
  node: Pick<AgentNode, 'tokens' | 'runAgents'>,
  time: number | null,
  t: T,
): string {
  const parts: string[] = [];
  if (node.tokens !== null) parts.push(t('agents.facts.tokens', { count: shortTokens(node.tokens) }));
  if (time !== null) parts.push(formatSpan(time));
  if (node.runAgents && node.runAgents.total > 0) parts.push(agentCount(node.runAgents.total, t));
  return parts.join(' · ');
}

/**
 * What an agent's row in the list says at its right: how long it runs or ran, and its tokens as a
 * faint note to that ("5:42", "2.2M"); its tokens alone when its time is not known.
 */
export function agentValue(
  node: Pick<AgentNode, 'tokens'>,
  time: number | null,
): { value: string | undefined; note: string | undefined } {
  const tokens = kTokens(node.tokens);
  if (time === null) return { value: tokens || undefined, note: undefined };
  return { value: formatSpan(time), note: tokens || undefined };
}

/** What a working agent does now, with the verb apart from what it acts on; `live`: the verb moves. */
export interface NowWords {
  word: string;
  target: string;
  live: boolean;
}

/** Where a call's target goes in its words, to find the verb before it. */
const SLOT = '\u0000';

/**
 * A working agent's second line as its verb and its target ("Reading", "lifecycle.rs"): the verb
 * of what it does shimmers as the chat's does; what waits, retries or stops is said plainly.
 */
export function nowWords(line: NowLine, t: T): NowWords {
  if (line.kind === 'call' || line.kind === 'using') {
    const words = line.kind === 'call' ? callWords(line.item) : { word: 'use' as const, target: line.tool };
    if (words.target === '')
      return { word: t(`agents.now.${words.word}`, { target: '' }).trim(), target: '', live: true };
    const said = t(`agents.now.${words.word}`, { target: SLOT });
    const at = said.indexOf(SLOT);
    if (at > 0 && at + SLOT.length === said.length)
      return { word: said.slice(0, at).trimEnd(), target: words.target, live: true };
    return { word: said.replace(SLOT, words.target), target: '', live: false };
  }
  const live = line.kind === 'thinking' || line.kind === 'writing' || line.kind === 'starting';
  return { word: nowText(line, t), target: '', live };
}

/** An agent's facts under its title: its type, model, tokens, time and, where it says, its calls. */
export function agentFactsLine(
  node: Pick<AgentNode, 'agentType' | 'model' | 'tokens' | 'toolUses'>,
  time: number | null,
  model: (id: string) => string,
  t: T,
): string {
  const parts: string[] = [];
  if (node.agentType) parts.push(node.agentType);
  if (node.model) parts.push(model(node.model));
  if (node.tokens !== null) parts.push(t('agents.facts.tokens', { count: shortTokens(node.tokens) }));
  if (time !== null) parts.push(formatSpan(time));
  if (node.toolUses !== null && node.toolUses > 0)
    parts.push(
      node.toolUses === 1 ? t('agents.facts.calls.one') : t('agents.facts.calls', { count: node.toolUses }),
    );
  return parts.join(' · ');
}

/** A command's facts under its title, before who started it: "Running 1:19 · stops at 19:58". */
export function commandFacts(
  node: Pick<CommandNode, 'state'>,
  time: number | null,
  stopsAt: number | null,
  moment: (ts: number) => string,
  t: T,
): string {
  const state = commandText(node, t);
  const parts = [time === null ? state : `${state} ${formatSpan(time)}`];
  if (stopsAt !== null) parts.push(t('agents.facts.stopsAt', { time: moment(stopsAt) }));
  return parts.join(' · ');
}

/**
 * The second line of a workflow that ended, in the list: "5 phases" once it completed (its time
 * stands at the right, as every row's); where it failed or stopped, "Failed in Classify, phase 2
 * of 3"; else why it failed, or nothing.
 */
export function workflowEnded(node: Pick<AgentNode, 'state' | 'phases' | 'endedIn' | 'error'>, t: T): string {
  const at = node.endedIn;
  if (at && node.state !== 'done')
    return t(node.state === 'failed' ? 'agents.workflow.failedIn' : 'agents.workflow.stoppedIn', {
      phase: at.title,
      at: at.at,
      total: at.total,
    });
  if (node.state === 'failed') return node.error ? firstLine(node.error) : '';
  if (node.state !== 'done' || node.phases.length === 0) return '';
  return node.phases.length === 1
    ? t('agents.workflow.phases.one')
    : t('agents.workflow.phases.many', { count: node.phases.length });
}

/** An agent's title, or what it is. */
export function agentTitle(node: Pick<AgentNode, 'title'>, t: T): string {
  return firstLine(node.title) || t('agents.untitled');
}

/**
 * How an agent that ended stands: "Finished, report is ready", "Failed: …", "Stopped"; a workflow
 * where it ended: "Failed in Verify: …", "Stopped in Extract".
 */
export function endedText(
  node: Pick<AgentNode, 'state' | 'report' | 'error'> & Partial<Pick<AgentNode, 'endedIn'>>,
  t: T,
): string {
  const at = node.endedIn ?? null;
  if (node.state === 'failed') {
    const reason = node.error ?? at?.error ?? null;
    if (at)
      return reason
        ? t('agents.state.failedIn', { phase: at.title, reason: firstLine(reason) })
        : t('agents.state.failedInPhase', { phase: at.title });
    return reason ? t('agents.state.failedBecause', { reason: firstLine(reason) }) : t('agents.state.failed');
  }
  if (node.state === 'stopped')
    return at ? t('agents.state.stoppedIn', { phase: at.title }) : t('agents.state.stopped');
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
