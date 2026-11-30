// The Inbox: the chats that wait for the user and
// their order, the chats that work, what a waiting chat asks in one line, and what "Stop all" ends.

import { describe, expect, it } from 'vitest';
import { askCommand, askText } from '$lib/agents/words';
import type { LiveTask } from '$lib/chat/events';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { InteractionKind } from '$lib/runtime/types';
import type { BackgroundTask } from '$lib/stores/activity.svelte';
import { chat } from '$lib/testing';
import {
  endedChats,
  needRows,
  needsYouChats,
  nextNeedsYou,
  runRows,
  stopTargets,
  waitingCard,
  waitingSince,
  type RunFacts,
  type WaitFacts,
} from './inbox';

const t = i18n.t;

/** A chat's live state with these open cards: id and when it opened (null: not in its rows yet). */
const live = (cards: Record<string, number | null>): WaitFacts => ({
  openCards: Object.keys(cards).map((id) => ({ request: { id } })),
  timeline: {
    get: (key) => {
      const ts = cards[key.replace(/^card:/u, '')];
      return ts == null ? undefined : ({ kind: 'card', ts } as never);
    },
  },
  parts: { activity: { liveTasks: [] } },
});
const blocked = { status: { state: 'blocked' as const, kind: 'permission' as const } };
const ids = (chats: { session: { id: string } }[]) => chats.map((c) => c.session.id);

describe('the chats that ended', () => {
  it('are those that stopped and those with an answer not read, the most recent first, never archived', () => {
    const marks: Record<string, 'failed' | 'result' | 'needsYou' | null> = {
      cut: 'failed',
      new: 'result',
      limit: 'failed',
      waits: 'needsYou',
      calm: null,
      gone: 'failed',
    };
    const chats = [
      chat('cut', 'p1', {}, 100),
      chat('new', 'p2', {}, 300),
      chat('limit', 'p2', {}, 500),
      chat('waits', 'p1', {}, 600),
      chat('calm', 'p1', {}, 700),
      chat('gone', 'p1', { archived: true }, 800),
    ];
    const ended = endedChats(chats, (c) => marks[c.session.id] ?? null);
    expect([ids([...ended.stopped]), ids([...ended.unread])]).toEqual([['limit', 'cut'], ['new']]);
  });
});

describe('the card a chat waits with', () => {
  it('is the oldest one', () => {
    expect(waitingCard(live({ b: 30, a: 10, c: 20 }))).toEqual({ id: 'a', ts: 10 });
    // One that is not in the chat's rows yet is better than none, and worse than one that is.
    expect(waitingCard(live({ a: null }))).toEqual({ id: 'a', ts: null });
    expect(waitingCard(live({ a: null, b: 5 }))).toEqual({ id: 'b', ts: 5 });
    expect(waitingCard(live({}))).toBeNull();
    expect(waitingCard(undefined)).toBeNull();
  });

  it('says since when; before its cards are read the last event does', () => {
    const c = chat('c', 'p', blocked, 70);
    expect(waitingSince(c, live({ a: 40, b: 50 }))).toBe(40);
    expect(waitingSince(c, live({ a: null }))).toBe(70);
    expect(waitingSince(c, null)).toBe(70);
  });
});

describe('the chats that need you', () => {
  const chats = [
    chat('late', 'p1', {}, 300, { openInteractions: 2 }),
    chat('calm', 'p1', {}, 400),
    chat('busy', 'p2', { status: { state: 'working' } }, 500),
    chat('early', 'p2', blocked, 900),
    chat('old', 'p3', { ...blocked, archived: true }, 1),
  ];
  const facts: Record<string, WaitFacts> = { early: live({ r: 100 }) };

  it('come the longest wait first, one row per chat, and never archived', () => {
    expect(ids(needsYouChats(chats, (id) => facts[id]))).toEqual(['early', 'late']);
    expect(needsYouChats([], () => null)).toEqual([]);
  });

  it('follow each other on Ctrl+J, around the end', () => {
    const waiting = needsYouChats(chats, (id) => facts[id]);
    const next = (current: string | null) => nextNeedsYou(waiting, current)?.session.id ?? null;
    expect(next(null)).toBe('early');
    expect(next('calm')).toBe('early');
    expect(next('early')).toBe('late');
    expect(next('late')).toBe('early');
    expect(nextNeedsYou([], 'early')).toBeNull();
    // A chat that waits alone is the next one again: its card takes the focus.
    expect(nextNeedsYou(waiting.slice(0, 1), 'early')?.session.id).toBe('early');
  });
});

// ---- The rows, their words and "Stop all" ----

const agentTask = (over: Partial<BackgroundTask> & { taskId: string }): BackgroundTask => ({
  toolUseId: null,
  kind: 'agent',
  title: over.taskId,
  subagentType: null,
  workflowName: null,
  prompt: null,
  model: null,
  runId: null,
  parentTaskId: null,
  depth: 1,
  background: true,
  ambient: false,
  status: 'running',
  summary: null,
  report: false,
  error: null,
  retry: null,
  usage: null,
  final: false,
  lastTool: null,
  workflow: null,
  startedAt: 1000,
  endedAt: null,
  ...over,
});

const liveTask = (task: BackgroundTask): LiveTask => ({
  taskId: task.taskId,
  runId: null,
  kind: task.kind,
  description: task.title,
  subagentType: null,
  parentTaskId: task.parentTaskId,
});

/**
 * A chat whose events are read: its tasks, what its CLI says runs, its tokens, its cards and the tasks
 * whose Stop went out.
 */
function facts(
  tasks: readonly BackgroundTask[] = [],
  { tokens = 0, cards = {} as Record<string, number | null>, stopping = [] as string[] } = {},
): RunFacts & WaitFacts {
  const open = live(cards);
  return {
    parts: {
      activity: {
        tasks: new Map(tasks.map((x) => [x.taskId, x])),
        liveTasks: tasks.filter((x) => x.status === 'running').map(liveTask),
        schedule: [],
        stopping,
        agentUsage: new Map(),
      },
    },
    timeline: { agents: [], get: open.timeline.get, tokens: { total: tokens } },
    openCards: open.openCards.map((card) => ({ request: { id: card.request.id, payload: null } })),
  };
}

const PROJECTS = [
  { id: 'p1', name: 'atlas', path: 'C:\\src\\atlas', missing: false },
  { id: 'p2', name: 'billing-api', path: 'C:\\work\\billing-api', missing: false },
];

describe('the rows of the Inbox', () => {
  const working = { status: { state: 'working' as const } };
  const chats = [
    chat('idle', 'p1', {}, 900),
    chat('turn', 'p2', working, 500),
    chat('agents', 'p1', {}, 400),
    chat('server', 'p1', {}, 950),
    chat('both', 'p1', blocked, 300),
    chat('waits', 'p2', blocked, 200),
    chat('gone', 'p1', { ...working, archived: true }, 100),
    chat('busy', 'p1', working, 600),
  ];
  const agentTasks = [
    agentTask({ taskId: 'trace', title: 'Trace how a session starts' }),
    agentTask({ taskId: 'manifests', parentTaskId: 'trace', depth: 2 }),
    agentTask({ taskId: 'callers', title: 'Check resize callers', startedAt: 2000 }),
    agentTask({ taskId: 'old', status: 'completed' }),
    agentTask({ taskId: 'dev', kind: 'shell', title: 'npm run dev' }),
  ];
  const all: Record<string, RunFacts & WaitFacts> = {
    turn: facts([], { tokens: 61_000 }),
    agents: facts(agentTasks, { tokens: 214_000 }),
    server: facts([agentTask({ taskId: 'dev', kind: 'shell', title: 'npm run dev' })]),
    // One of its agents asks, the others work: it is under Needs you only.
    both: facts([agentTask({ taskId: 'asks' })], { cards: { r1: 50 } }),
    waits: facts([], { cards: { r2: 10 } }),
  };
  const of = (id: string) => all[id];

  it('list each waiting chat once, with its oldest card, as many as the side bar says', () => {
    const rows = needRows(chats, of);
    expect(rows.map((r) => [r.chat.session.id, r.requestId])).toEqual([
      ['waits', 'r2'],
      ['both', 'r1'],
    ]);
    // The side bar's number, the taskbar's and Ctrl+J's list are the same rows.
    expect(rows.map((r) => r.chat)).toEqual(needsYouChats(chats, of));
  });

  it('list each working chat once, in the side bar order, with its tokens and top agents', () => {
    const rows = runRows(chats, PROJECTS, of);
    // atlas first (its most recent chat first), then billing-api; a dev server alone does not
    // work, a waiting chat is under Needs you, an archived one is nowhere.
    expect(rows.map((r) => [r.chat.session.id, r.project, r.tokens])).toEqual([
      ['busy', 'atlas', null],
      ['agents', 'atlas', 214_000],
      ['turn', 'billing-api', 61_000],
    ]);
    // An idle chat whose agents work spins; only its top level hangs under it, oldest first.
    expect(rows[1]?.agents.map((a) => a.key)).toEqual(['trace', 'callers']);
    expect(rows[1]?.agents[0]?.children.map((a) => a.key)).toEqual(['manifests']);
    expect(runRows(chats.slice(0, 1), PROJECTS, of)).toEqual([]);
  });

  it('put a chat of a project the list does not know last', () => {
    const rows = runRows([chat('x', 'p9', working, 999), ...chats], PROJECTS, of);
    expect(ids(rows.map((r) => r.chat))).toEqual(['busy', 'agents', 'turn', 'x']);
    expect(rows.at(-1)?.project).toBe('');
  });

  it('stop every turn that runs and every agent, children first, never a command', () => {
    const rows = runRows(chats, PROJECTS, of);
    const targets = stopTargets(rows, (id) => id !== 'agents');
    // Listed as the Agents panel lists them; the Stops go to what an agent started first.
    expect(targets.map((x) => [x.chatId, x.turn, x.agents.map((a) => a.taskId), x.taskIds])).toEqual([
      ['busy', true, [], []],
      ['agents', false, ['trace', 'manifests', 'callers'], ['manifests', 'trace', 'callers']],
      ['turn', true, [], []],
    ]);
  });

  it('leave out what stops already', () => {
    const stopping: typeof all = { ...all, agents: facts(agentTasks, { stopping: ['trace'] }) };
    const rows = runRows(chats, PROJECTS, (id) => stopping[id]);
    const target = stopTargets(rows, () => false).find((x) => x.chatId === 'agents');
    expect(target?.agents.map((a) => a.taskId)).toEqual(['manifests', 'callers']);
    expect(target?.taskIds).toEqual(['manifests', 'callers']);
  });
});

describe('what a waiting chat asks', () => {
  const permission = (tool: string, input: Value, payload: Record<string, Value> = {}) => ({
    kind: { type: 'permission' } as InteractionKind,
    title: tool,
    payload: { toolName: tool, toolInput: input, ...payload },
    form: null,
  });
  const ask = (request: Parameters<typeof askText>[0]) => askText(request, t);

  it('says what a call would do in one line, and all of it in the tooltip', () => {
    expect(ask(permission('Bash', { command: 'cargo test -p bridge -- --nocapture' }))).toEqual({
      text: 'Run cargo test -p bridge?',
      full: 'Run cargo test -p bridge -- --nocapture?',
    });
    expect(ask(permission('PowerShell', { command: 'Get-ChildItem | Select-Object Name' })).text).toBe(
      'Run Get-ChildItem?',
    );
    expect(ask(permission('Edit', { file_path: 'C:\\src\\atlas\\crates\\pty\\src\\lib.rs' }))).toEqual({
      text: 'Edit lib.rs?',
      full: 'Edit C:\\src\\atlas\\crates\\pty\\src\\lib.rs?',
    });
    expect(ask(permission('NotebookEdit', { notebook_path: 'C:\\n\\plot.ipynb' })).text).toBe(
      'Edit plot.ipynb?',
    );
    expect(ask(permission('Write', { file_path: '/src/resize.rs' })).text).toBe('Write resize.rs?');
    expect(ask(permission('Read', { file_path: '/src/lifecycle.rs' })).text).toBe('Read lifecycle.rs?');
    expect(ask(permission('WebFetch', { url: 'https://docs.example.org/a/b' }))).toEqual({
      text: 'Open docs.example.org?',
      full: 'Open https://docs.example.org/a/b?',
    });
    expect(ask(permission('WebSearch', { query: 'conpty resize' }))).toEqual({
      text: 'Search the web?',
      full: 'Search the web for conpty resize?',
    });
    expect(ask(permission('Agent', { description: 'Check resize callers', prompt: 'x' })).text).toBe(
      'Start agent Check resize callers?',
    );
    expect(ask(permission('mcp__database__query', { sql: 'select 1' })).text).toBe('Use query of database?');
    expect(
      ask(permission('mcp__db__query', {}, { mcpServer: { name: 'database', source: 'project' } })).text,
    ).toBe('Use query of database?');
    expect(ask(permission('Skill', { skill: 'pdf' })).text).toBe('Use Skill?');
    // Without what it acts on, the tool.
    expect(ask(permission('Bash', {})).text).toBe('Use Bash?');
    expect(ask(permission('Edit', {})).text).toBe('Use Edit?');
  });

  it('names a workflow by its plan', () => {
    const script = "export const meta = { name: 'Nightly audit', phases: [] };";
    expect(ask(permission('Workflow', { script })).text).toBe('Run workflow Nightly audit?');
    expect(ask(permission('Workflow', {})).text).toBe('Use Workflow?');
  });

  it('cuts a command where it hands on, at a pipe, at && or at 60 characters', () => {
    expect(askCommand('npm run dev -- --port 3000')).toBe('npm run dev');
    expect(askCommand('cargo build && cargo test')).toBe('cargo build');
    expect(askCommand('git log --oneline | head')).toBe('git log --oneline');
    expect(askCommand('rg "a|b" src && echo done')).toBe('rg "a|b" src');
    expect(askCommand('echo one\necho two')).toBe('echo one');
    expect(askCommand('git checkout --theirs file')).toBe('git checkout --theirs file');
    const long = `node ${'x'.repeat(100)}`;
    expect(askCommand(long)).toHaveLength(60);
    expect(askCommand(long).endsWith('…')).toBe(true);
    // Nothing before the cut: the line as it is.
    expect(askCommand('|| true')).toBe('|| true');
  });

  it('says one question as itself, several by how many and what about', () => {
    const question = (questions: { question: string; header?: string }[]) => ({
      kind: { type: 'question' } as InteractionKind,
      title: 'AskUserQuestion',
      payload: { toolName: 'AskUserQuestion', toolInput: { questions } } as Value,
      form: null,
    });
    expect(ask(question([{ question: 'Which currency do the totals use?', header: 'Currency' }])).text).toBe(
      'Which currency do the totals use?',
    );
    const two = ask(
      question([
        { question: 'Which currency?', header: 'Currency' },
        { question: 'How are halves rounded?', header: 'Currency' },
      ]),
    );
    expect(two).toEqual({
      text: 'Two questions about currency',
      full: 'Two questions about currency\nWhich currency?\nHow are halves rounded?',
    });
    const three = ['a?', 'b?', 'c?'].map((q) => ({ question: q, header: 'API keys' }));
    expect(ask(question(three)).text).toBe('Three questions about API keys');
    expect(
      ask(
        question([
          { question: 'a?', header: 'Currency' },
          { question: 'b?', header: 'Halves' },
        ]),
      ).text,
    ).toBe('Two questions');
    const five = Array.from({ length: 5 }, (_, i) => ({ question: `q${i}?` }));
    expect(ask(question(five)).text).toBe('5 questions');
    // A header of more than ten words is cut to ten.
    const words = 'One two three four five six seven eight nine ten eleven';
    expect(
      ask(
        question([
          { question: 'a?', header: words },
          { question: 'b?', header: words },
        ]),
      ).text,
    ).toBe('Two questions about one two three four five six seven eight nine ten');
    // Without the call's input, the form's fields.
    const form = {
      kind: { type: 'question' } as InteractionKind,
      title: 'AskUserQuestion',
      payload: null,
      form: {
        type: 'object',
        properties: {
          q0: { title: 'Which currency?', description: 'Currency' },
          q1: { title: 'Halves?', description: 'Currency' },
        },
      } as Value,
    };
    expect(ask(form).text).toBe('Two questions about currency');
  });

  it('says a plan, a server that asks, and a card not read yet', () => {
    const plan = {
      kind: { type: 'planApproval' },
      title: 'ExitPlanMode',
      payload: { plan: '# A' },
      form: null,
    };
    expect(ask(plan as Parameters<typeof askText>[0]).text).toBe('Approve the plan?');
    const input = {
      kind: { type: 'elicitation' },
      title: 'issue-tracker',
      payload: { mcpServerName: 'issue-tracker', message: 'Pick a project' },
      form: null,
    };
    expect(ask(input as Parameters<typeof askText>[0]).text).toBe('issue-tracker asks for your input');
    expect(ask(null)).toEqual({ text: 'Needs you', full: 'Needs you' });
  });
});
