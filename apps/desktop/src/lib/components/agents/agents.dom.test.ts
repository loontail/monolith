// The Agents panel in a page: its states, the
// list and one agent's view by keys and pointer, a workflow's phases as the list's branch and as the
// line of its view (what opens and folds, by pointer and keys), who started an agent as a link, Stop
// of a parent and "Stop all" (nothing is written before the click), a command's output read for the
// click, and "Cancel this schedule". The focus stays in the panel when what holds it gives way, so
// Esc and the keys go on working.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import type { Value } from '$lib/ipc/client';
import { notConnected, useRuntime } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent, TaskOutputView } from '$lib/runtime/types';
import { app, sessions, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import AgentsPanel from './AgentsPanel.svelte';
import AgentsStopAll from './AgentsStopAll.svelte';

let seq = 0;
const ev = (sessionId: string, kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq: ++seq,
  ts: Date.now() - 30_000 + seq,
  sessionId,
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind },
  payload,
  source: 'stream',
  raw: null,
});

/** A chat with a parent agent that started a child, a dev server and a cron. */
function work(id: string): SessionEvent[] {
  const e = (kind: string, payload: Record<string, Value> = {}) => ev(id, kind, payload);
  const agent = (call: string, taskId: string, description: string, parent: string | null) => [
    e('toolCallStarted', {
      toolUseId: call,
      name: 'Agent',
      kind: 'task',
      input: { description, prompt: `Please ${description.toLowerCase()}.`, run_in_background: true },
      ...(parent ? { parentToolUseId: parent } : {}),
    }),
    e('subagentStarted', { toolUseId: call, agentType: 'Explore', description }),
    e('taskStarted', {
      taskId,
      toolUseId: call,
      rootToolUseId: call,
      parentTaskId: parent ? 'a1' : null,
      kind: 'agent',
      subagentType: 'Explore',
      description,
      background: true,
    }),
    // Launched in the background, as the CLI's result says (b3-background): it runs on after the turn.
    e('toolCallFinished', {
      toolUseId: call,
      result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
      background: { status: 'async_launched', taskId },
    }),
    e('subagentBackgrounded', { toolUseId: call, taskId, via: 'launch' }),
  ];
  return [
    e('processStarted', { pid: 1, perTaskStopAffordance: true }),
    e('userPrompt', { text: 'map it' }),
    e('statusChanged', { state: 'working' }),
    ...agent('c1', 'a1', 'Trace how a session starts', null),
    ...agent('c2', 'a2', 'Read the manifests', 'c1'),
    e('toolCallStarted', {
      toolUseId: 'r1',
      name: 'Read',
      kind: 'read',
      input: { file_path: 'C:\\src\\p1\\crates\\lifecycle.rs' },
      parentToolUseId: 'c1',
    }),
    e('toolCallStarted', {
      toolUseId: 'sh',
      name: 'Bash',
      kind: 'bash',
      input: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true },
    }),
    // The CLI names the task by its call's description (b3-background).
    e('taskStarted', {
      taskId: 'b1',
      toolUseId: 'sh',
      kind: 'shell',
      description: 'Start the dev server',
      background: true,
    }),
    e('toolCallStarted', {
      toolUseId: 'cr',
      name: 'CronCreate',
      kind: 'schedule',
      input: { cron: '*/5 * * * *', prompt: 'Check the build' },
    }),
    e('scheduleChanged', {
      jobs: [
        {
          id: 'cron:x',
          source: 'cron',
          toolUseId: 'cr',
          humanSchedule: 'every 5 minutes',
          recurring: true,
          nextFireAt: Date.now() + 300_000,
        },
      ],
      reason: 'scheduled',
    }),
    e('backgroundTasksChanged', {
      tasks: [
        { taskId: 'a1', kind: 'agent', description: 'Trace how a session starts' },
        { taskId: 'a2', kind: 'agent', description: 'Read the manifests', parentTaskId: 'a1' },
        { taskId: 'b1', kind: 'shell', description: 'Start the dev server' },
      ],
      ambient: 0,
    }),
    e('turnCompleted', { durationMs: 900, usage: {} }),
    e('statusChanged', { state: 'idle' }),
  ];
}

/** One agent of a workflow run as the adapter names it under its phase. */
const runAgent = (index: number, state: string, over: Record<string, Value> = {}): Record<string, Value> => ({
  index,
  label: `docs/part-${index}.md`,
  state,
  tokens: 10_000 * index,
  ...over,
});

/** A phase of a workflow run as the adapter counts it. */
function runPhase(index: number, title: string, listed: Record<string, Value>[]): Record<string, Value> {
  const count = (state: string) => listed.filter((a) => a.state === state).length;
  return {
    index,
    title,
    child: false,
    agents: {
      total: listed.length,
      queued: count('queued'),
      running: count('running'),
      done: count('done'),
      failed: count('failed'),
      stopped: 0,
      skipped: 0,
    },
    tokens: listed.length * 10_000,
    startedAt: listed.length > 0 ? Date.now() - 60_000 : null,
    endedAt: listed.length > 0 && count('running') === 0 ? Date.now() - 1_000 : null,
    listed,
  };
}

/** A chat with a workflow of three phases: the first done, the second at work, the third ahead. */
function flow(id: string, end: 'completed' | 'failed' | null = null): SessionEvent[] {
  const e = (kind: string, payload: Record<string, Value> = {}) => ev(id, kind, payload);
  const script = `export const meta = {
  name: 'code-map',
  description: 'Distill a code map from the docs',
  phases: [{ title: 'Clean', detail: 'Strip doc references' }, 'Extract', 'Write'],
}`;
  const workflow = {
    phases: [
      runPhase(1, 'Clean', [runAgent(1, 'done'), runAgent(2, 'done')]),
      runPhase(
        2,
        'Extract',
        end === 'failed'
          ? [runAgent(3, 'done'), runAgent(4, 'failed', { error: '3 facts do not match the code' })]
          : end === 'completed'
            ? [runAgent(3, 'done'), runAgent(4, 'done')]
            : [runAgent(3, 'done'), runAgent(4, 'running'), runAgent(5, 'running')],
      ),
      runPhase(3, 'Write', end === 'completed' ? [runAgent(6, 'done')] : []),
    ],
    agents: { total: 0, queued: 0, running: 0, done: 0, failed: 0, stopped: 0, skipped: 0 },
  };
  return [
    e('processStarted', { pid: 1, perTaskStopAffordance: true }),
    e('userPrompt', { text: 'map it' }),
    e('toolCallStarted', { toolUseId: 'wf', name: 'Workflow', kind: 'workflow', input: { script } }),
    e('taskStarted', {
      taskId: 'w1',
      toolUseId: 'wf',
      rootToolUseId: 'wf',
      kind: 'workflow',
      workflowName: 'code-map',
      description: 'Distill a code map from the docs',
      background: true,
    }),
    e('taskProgress', { taskId: 'w1', usage: { tokens: 50_000, toolUses: 9, durationMs: 60_000 }, workflow }),
    ...(end
      ? [e('taskEnded', { taskId: 'w1', toolUseId: 'wf', status: end, summary: '', workflow })]
      : [e('backgroundTasksChanged', { tasks: [{ taskId: 'w1', kind: 'workflow' }], ambient: 0 })]),
  ];
}

const calls: string[] = [];
const handlers = new Map<string, EventsHandler>();
let attach: (id: string) => Promise<Result<boolean>> = async () => ({ status: 'ok', data: true });

/** Vite's banner as it writes it into the file on Windows: in colour. */
const OUTPUT: TaskOutputView = {
  text:
    '> vite\n\n  \u001b[32m\u001b[1mVITE\u001b[22m v8.3.8\u001b[39m  \u001b[2mready in \u001b[0m\u001b[1m312\u001b[22m\u001b[2m ms\u001b[22m\n\n' +
    '  \u001b[32m➜\u001b[39m  \u001b[1mLocal\u001b[22m:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n',
  totalBytes: 40_960,
  truncated: true,
  source: 'file',
  cached: false,
};

const runtime: Runtime = {
  ...notConnected,
  available: true,
  sessions: {
    ...notConnected.sessions,
    attachEvents: vi.fn(async (id, _after, onEvents) => {
      handlers.set(id, onEvents);
      return attach(id);
    }),
    stopTask: vi.fn(async (_id, taskId) => {
      calls.push(`stopTask:${taskId}`);
      return { status: 'ok', data: null } as Result<null>;
    }),
    taskOutput: vi.fn(async (_id, taskId, visible) => {
      calls.push(`taskOutput:${taskId}:${visible ? 'visible' : 'click'}`);
      return { status: 'ok', data: OUTPUT } as Result<TaskOutputView>;
    }),
    send: vi.fn(async () => {
      calls.push('send');
      return { status: 'ok', data: { held: false, itemId: null, reason: null } } as never;
    }),
  },
  interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
};

let n = 0;
/** A chat of its own for each test, its events sent, its panel shown. */
async function panel(events: (id: string) => SessionEvent[] = work, open = true) {
  const id = `chat${++n}`;
  app.projects = [project('p1', 'atlas')];
  app.sessions = [chat(id, 'p1')];
  const item = app.sessions[0];
  if (!item) throw new Error('no chat');
  void sessions.open(id);
  await settle();
  if (open) handlers.get(id)?.(events(id));
  show(AgentsPanel, { context: { projectId: 'p1', chat: item, session: sessions.get(id) ?? null } });
  await settle();
  return { id, item, emit: (batch: SessionEvent[]) => handlers.get(id)?.(batch) };
}

const row = (key: string) => $(`[data-agent-row="${key}"]`);
/** Waits for what loads on its first use (a lazy part), a second at most. */
async function shown(selector: string): Promise<void> {
  for (let i = 0; i < 20 && !document.querySelector(selector); i++) await settle();
}
const text = (selector: string) => $(selector).textContent?.replace(/\s+/gu, ' ').trim() ?? '';

beforeEach(() => {
  useRuntime(runtime);
  calls.length = 0;
  attach = async () => ({ status: 'ok', data: true });
});
afterEach(async () => {
  await cleanup();
  ui.agentKey = null;
  ui.agentsAsked = null;
  app.sessions = [];
  app.projects = [];
});

describe('the list', () => {
  it('has the agents as a tree, the command and the schedule; Up, Down and Enter, Esc goes back', async () => {
    await panel();
    expect(all('[data-agent-row]').map((r) => r.dataset.agentRow)).toEqual(['a1', 'a2', 'b1', 'cron:x']);
    expect(text('[data-agents-group="working"]')).toContain('Trace how a session starts');
    expect(text('[data-agent-row="a1"]')).toContain('Reading lifecycle.rs');
    // Its verb shimmers as the chat's live words do; what it reads does not.
    expect(text('[data-agent-row="a1"] .shimmer')).toBe('Reading');
    // No head over the agents' numbers; each says how long it has been working (30 s here).
    expect(text('[data-agents-group="working"]')).not.toContain('tokens');
    expect(text('[data-agent-row="a1"] [data-value]')).toMatch(/^0:(29|3\d)$/u);
    expect(text('[data-agent-row="a2"]')).toMatch(/\b0:(29|3\d)$/u);
    expect(text('[data-agents-group="commands"]')).toContain('npm run dev');
    expect(text('[data-agents-group="commands"]')).not.toContain('time');
    expect(text('[data-agents-group="scheduled"]')).toContain('Check the build');
    row('a1').focus();
    await press('ArrowDown');
    expect(document.activeElement).toBe(row('a2'));
    await press('ArrowDown');
    await press('ArrowUp');
    expect(document.activeElement).toBe(row('a2'));
    await click(row('a2'));
    expect(text('[data-agent-view="a2"] [data-agent-title]')).toBe('Read the manifests');
    expect(text('[data-agent-task-from]')).toBe('Task from Trace how a session starts');
    expect(document.activeElement).toBe($('[data-agents-back]'));
    // Esc goes back to the row it came from and goes no further.
    const esc = await press('Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-agent-view]')).toBeNull();
    expect(document.activeElement).toBe(row('a2'));
    expect(calls).toEqual([]);
  });

  it('shows the last 50 that ended; "Show all" hands the focus to the first it shows', async () => {
    const many = (id: string) => [
      ev(id, 'processStarted', { pid: 1 }),
      ...Array.from({ length: 52 }, (_, i) => [
        ev(id, 'taskStarted', {
          taskId: `t${i}`,
          kind: 'agent',
          description: `Audit ${i}`,
          background: true,
        }),
        ev(id, 'taskEnded', { taskId: `t${i}`, status: 'completed', summary: '' }),
      ]).flat(),
    ];
    await panel(many);
    expect(all('[data-agent-row]')).toHaveLength(50);
    // What ended says how long it took.
    expect(text('[data-agent-row="t51"]')).toMatch(/0:00$/u);
    await click('[data-agents-all]');
    const rows = all('[data-agent-row]');
    expect(rows).toHaveLength(52);
    expect(document.activeElement).toBe(rows[50]);
    expect(document.querySelector('[data-agents-all]')).toBeNull();
  });

  it('says what it does while the chat is read, when it cannot be read, and when nothing works', async () => {
    attach = () => new Promise(() => {});
    await panel(work, false);
    expect(document.querySelector('[data-agents-state="loading"]')?.textContent).toContain('Loading…');
    await cleanup();
    // A chat with what it has, as one started in this run, shows it.
    await panel(work, true);
    expect(document.querySelector('[data-agents-state]')).toBeNull();
    expect(all('[data-agent-row]')).toHaveLength(4);
    await cleanup();
    attach = async () => ({
      status: 'error',
      error: { kind: 'storage', code: 'storage', message: 'database is locked' },
    });
    await panel(work, false);
    expect(text('[data-agents-state="error"]')).toContain('This chat did not load');
    expect(text('[data-agents-state="error"]')).toContain('database is locked');
    await cleanup();
    attach = async () => ({ status: 'ok', data: true });
    await panel((id) => [ev(id, 'processStarted', { pid: 1 })]);
    expect(text('[data-agents-state="empty"]')).toBe('No agents are working for this chat.');
  });
});

describe('a workflow', () => {
  it('hangs its phases under its row: the one past, the one at work with its agents, the next', async () => {
    await panel((id) => flow(id));
    expect(text('[data-agent-row="w1"]')).toContain('Extract · phase 2 of 3');
    const branch = all('[data-agent-row^="w1/"]');
    expect(branch.map((r) => r.dataset.agentPhase ?? 'agent')).toEqual([
      'done',
      'running',
      'agent',
      'agent',
      'pending',
    ]);
    expect(branch.map((r) => r.textContent?.replace(/\s+/gu, ' ').trim())).toEqual([
      'Clean 2 agents',
      'Extract 1 of 3',
      'docs/part-4.md 40k',
      'docs/part-5.md 50k',
      'Write next',
    ]);
    // Its rows are the list's: Down reaches them, each opens the workflow.
    row('w1').focus();
    await press('ArrowDown');
    await press('ArrowDown');
    expect(document.activeElement).toBe(branch[1]);
    await click(branch[1] as HTMLElement);
    expect(document.querySelector('[data-agent-view="w1"]')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('shows its phases on one line: the one at work open, what it does, its facts', async () => {
    const { id } = await panel((id) => flow(id));
    ui.showAgent(id, 'w1');
    await settle();
    expect(text('[data-agent-state]')).toBe('Extract · phase 2 of 3');
    expect(text('[data-agent-numbers]')).toContain('50k tokens');
    expect(document.querySelector('[data-agent-parent]')).toBeNull();
    const phases = all('[data-agent-phase]');
    expect(phases.map((p) => p.dataset.agentPhase)).toEqual(['done', 'running', 'pending']);
    expect(phases[0]?.textContent).toContain('Strip doc references');
    expect(phases[1]?.getAttribute('aria-expanded')).toBe('true');
    expect(all('[data-agent-run]').map((r) => r.dataset.agentRun)).toEqual(['running', 'running']);
    // "1 finished" shows the agent of the phase that finished; the phase folds its agents.
    await click('[data-agent-finished]');
    expect(all('[data-agent-run]').map((r) => r.dataset.agentRun)).toEqual(['running', 'running', 'done']);
    await click(phases[1] as HTMLElement);
    expect(all('[data-agent-run]')).toEqual([]);
    // A phase done is folded until a click.
    expect(phases[0]?.getAttribute('aria-expanded')).toBe('false');
    await click(phases[0] as HTMLElement);
    expect(all('[data-agent-run]').map((r) => r.textContent?.replace(/\s+/gu, ' ').trim())).toEqual([
      'docs/part-1.md 10k',
      'docs/part-2.md 20k',
    ]);
    expect(calls).toEqual([]);
  });

  it('says where it failed, with the agent that failed open', async () => {
    const { id } = await panel((id) => flow(id, 'failed'));
    expect(text('[data-agent-row="w1"]')).toContain('Failed in Extract, phase 2 of 3');
    ui.showAgent(id, 'w1');
    await settle();
    expect(text('[data-agent-state]')).toBe('Failed in Extract: 3 facts do not match the code');
    expect(text('[data-agent-run="failed"]')).toContain('3 facts do not match the code');
    expect(text('[data-agent-phase="pending"]')).toContain('Not run');
  });

  it('without phases keeps its feed in its view, and has none with phases', async () => {
    const read = (id: string) =>
      ev(id, 'toolCallStarted', {
        toolUseId: 'wf-read',
        name: 'Read',
        kind: 'read',
        input: { file_path: 'docs/part-1.md' },
        parentToolUseId: 'wf',
      });
    const flat = (id: string) => [
      ev(id, 'processStarted', { pid: 1, perTaskStopAffordance: true }),
      ev(id, 'userPrompt', { text: 'map it' }),
      ev(id, 'toolCallStarted', {
        toolUseId: 'wf',
        name: 'Workflow',
        kind: 'workflow',
        input: { script: "export const meta = { name: 'code-map' }" },
      }),
      ev(id, 'taskStarted', {
        taskId: 'w1',
        toolUseId: 'wf',
        rootToolUseId: 'wf',
        kind: 'workflow',
        workflowName: 'code-map',
        description: 'Distill a code map from the docs',
        background: true,
      }),
      ev(id, 'backgroundTasksChanged', { tasks: [{ taskId: 'w1', kind: 'workflow' }], ambient: 0 }),
      read(id),
    ];
    const { id } = await panel(flat);
    ui.showAgent(id, 'w1');
    await settle();
    expect(document.querySelector('[data-agent-phases]')).toBeNull();
    expect(text('[data-agent-feed]')).toContain('part-1.md');
    // A workflow says what it does where it stands; no live line, no word of steps not sent.
    expect(document.querySelector('[data-agent-live]')).toBeNull();
    expect(document.querySelector('[data-agent-unsent]')).toBeNull();
    await cleanup();
    const phased = await panel((id) => [...flow(id), read(id)]);
    ui.showAgent(phased.id, 'w1');
    await settle();
    expect(document.querySelector('[data-agent-phases]')).not.toBeNull();
    expect(document.querySelector('[data-agent-feed]')).toBeNull();
  });

  it('once it ended is folded in Finished; its chevron, Right and Left unfold and fold its phases', async () => {
    await panel((id) => flow(id, 'completed'));
    expect(all('[data-agent-row^="w1/"]')).toEqual([]);
    await click('[data-agent-unfold="w1"]');
    expect($('[data-agent-unfold="w1"]').getAttribute('aria-expanded')).toBe('true');
    expect(all('[data-agent-row^="w1/"]').map((r) => r.textContent?.replace(/\s+/gu, ' ').trim())).toEqual([
      expect.stringMatching(/^Clean · 2 agents \d+:\d{2}$/u),
      expect.stringMatching(/^Extract · 2 agents \d+:\d{2}$/u),
      expect.stringMatching(/^Write · 1 agent \d+:\d{2}$/u),
    ]);
    row('w1').focus();
    await press('ArrowLeft');
    expect(all('[data-agent-row^="w1/"]')).toEqual([]);
    await press('ArrowRight');
    expect(all('[data-agent-row^="w1/"]')).toHaveLength(3);
    // Unfolded it stays while the panel lives: through its view and back.
    await click(row('w1'));
    expect(document.querySelector('[data-agent-view="w1"]')).not.toBeNull();
    await press('Escape');
    expect(all('[data-agent-row^="w1/"]')).toHaveLength(3);
  });
});

describe('one agent', () => {
  it('says who gave it its task: this chat, or the agent that started it, a link that opens it', async () => {
    const { id } = await panel();
    ui.showAgent(id, 'a1');
    await settle();
    expect(text('[data-agent-task-from]')).toBe('Task from this chat');
    expect(text('[data-agent-task]')).toContain('Please trace how a session starts.');
    expect(document.querySelector('[data-agent-parent]')).toBeNull();
    // Its type, model, tokens and time in one line; no "Running", no card of facts.
    expect(text('[data-agent-numbers]')).toMatch(/^Explore · 0:\d\d$/u);
    expect(document.querySelector('[data-agent-state]')).toBeNull();
    ui.showAgent(id, 'a2');
    await settle();
    await click($('[data-agent-parent]'));
    expect(document.querySelector('[data-agent-view="a1"]')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('is its work on one line as the chat draws it, newest first; an agent it started opens here', async () => {
    const { id, emit } = await panel();
    emit([
      ev(id, 'agentThinking', {
        messageId: 'm1',
        blockIndex: 0,
        text: '',
        redacted: false,
        parentToolUseId: 'c1',
      }),
      ev(id, 'agentText', {
        messageId: 'm2',
        blockIndex: 0,
        text: 'Two session files.',
        parentToolUseId: 'c1',
      }),
    ]);
    await settle();
    await click(row('a1'));
    const feed = all('[data-agent-feed] [data-feed-message]').map((el) =>
      el.dataset.feedMessage === 'step'
        ? (el.querySelector<HTMLElement>('[data-step]')?.dataset.step ?? 'step')
        : el.dataset.feedMessage,
    );
    // Newest first: its text, a thought without words, its read that runs, the agent it started;
    // what it was asked at the end, off the line.
    expect(feed).toEqual(['text', 'thought', 'read', 'agent', 'task']);
    expect(all('[data-agent-line] > [data-feed-message]')).toHaveLength(4);
    // On one line: from the first sign to the last.
    expect(all('[data-agent-line] [data-line="below"]')).toHaveLength(3);
    expect(all('[data-agent-line] [data-line="above"]')).toHaveLength(3);
    expect(text('[data-agent-feed] [data-step="read"]')).toContain('Reading crates/lifecycle.rs');
    // A subagent's thought came whole: it says no time of its own, only when it came.
    expect(text('[data-agent-feed] [data-thought]')).toMatch(/^Thought text not shown \d+:\d\d$/u);
    // Its read runs: that is what it does now, no live line besides.
    expect(document.querySelector('[data-agent-live]')).toBeNull();
    await click($('[data-agent-feed] [data-step="agent"] [data-step-agent]'));
    expect(document.querySelector('[data-agent-view="a2"]')).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it('Stop writes stop_task only on the click, the child first, and reads "Stopping…" until the end', async () => {
    const { id, emit } = await panel();
    await click(row('a1'));
    expect(calls).toEqual([]);
    const stop = $('[data-agent-stop] button') as HTMLButtonElement;
    // "Stop" beside "All agents", named for what it stops.
    expect([stop.textContent?.trim(), stop.getAttribute('aria-label')]).toEqual(['Stop', 'Stop this agent']);
    await click(stop);
    expect(calls).toEqual(['stopTask:a2', 'stopTask:a1']);
    // It cannot be used while it stops: the focus it had is on "All agents".
    expect([stop.textContent?.trim(), stop.disabled]).toEqual(['Stopping…', true]);
    expect(document.activeElement).toBe($('[data-agents-back]'));
    const end = (taskId: string, call: string) =>
      ev(id, 'taskEnded', { taskId, toolUseId: call, status: 'stopped', summary: 'stopped' });
    emit([end('a2', 'c2'), end('a1', 'c1')]);
    await settle();
    // Its transcript ends as a stopped turn of the chat does.
    expect(text('[data-agent-view="a1"] [data-turn-line="stopped"]')).toBe('Stopped');
    expect(document.querySelector('[data-agent-stop]')).toBeNull();
    // Esc goes back to the list, to the row it came from.
    await press('Escape');
    expect(document.querySelector('[data-agent-view]')).toBeNull();
    expect(document.activeElement).toBe(row('a1'));
  });

  it('says it starts before its first step, ends with its report, or says why it failed', async () => {
    const { id, emit } = await panel();
    ui.showAgent(id, 'a2');
    await settle();
    expect(text('[data-agent-live]')).toBe('Starting');
    emit([
      ev(id, 'agentText', { messageId: 'm9', blockIndex: 0, text: 'Two crates.', parentToolUseId: 'c2' }),
      ev(id, 'taskEnded', {
        taskId: 'a2',
        toolUseId: 'c2',
        status: 'completed',
        summary: 'Two crates.',
        report: true,
      }),
    ]);
    await settle();
    expect(document.querySelector('[data-agent-live]')).toBeNull();
    // Its own last text is its report: said once, its newest message, with Copy and no Fork.
    expect(text('[data-agent-report] [data-message]')).toBe('Two crates.');
    expect(all('[data-agent-report]')).toHaveLength(1);
    expect(document.querySelector('[data-agent-report] [data-message-copy]')).not.toBeNull();
    expect(document.querySelector('[data-agent-report] [data-message-fork]')).toBeNull();
    emit([
      ev(id, 'taskUpdated', { taskId: 'a1', status: 'failed', error: 'Rate limited' }),
      ev(id, 'taskEnded', { taskId: 'a1', toolUseId: 'c1', status: 'failed', summary: '' }),
    ]);
    ui.showAgent(id, 'a1');
    await settle();
    expect(text('[data-agent-failed]')).toBe('Rate limited');
  });

  it('an agent the chat has no call of says what it uses and that its steps are not sent', async () => {
    const { id, emit } = await panel();
    // A workflow's agent: the CLI sends its task and its progress, never its calls.
    emit([
      ev(id, 'taskStarted', {
        taskId: 'wa',
        kind: 'agent',
        subagentType: 'Explore',
        description: 'Clean docs',
        background: true,
      }),
      ev(id, 'taskProgress', {
        taskId: 'wa',
        usage: { tokens: 9_600, toolUses: 3, durationMs: 2_000 },
        lastTool: 'Grep',
      }),
    ]);
    await settle();
    ui.showAgent(id, 'wa');
    await settle();
    expect(text('[data-agent-numbers]')).toContain('3 tool calls');
    expect(text('[data-agent-live]')).toBe('Using Grep');
    expect(text('[data-agent-unsent]')).toBe('Claude Code does not send the steps of this agent.');
  });

  it('shows its newest 100 steps; "Show N older steps" hands the focus to the first it shows', async () => {
    const reads = (id: string) =>
      Array.from({ length: 101 }, (_, i) => [
        ev(id, 'toolCallStarted', {
          toolUseId: `s${i}`,
          name: 'Read',
          kind: 'read',
          input: { file_path: `C:\\src\\p1\\f${i}.rs` },
          parentToolUseId: 'c1',
        }),
        ev(id, 'toolCallFinished', {
          toolUseId: `s${i}`,
          result: { text: '1\tx', truncated: false, bytes: 3 },
        }),
      ]).flat();
    const { id } = await panel((chatId) => [...work(chatId), ...reads(chatId)]);
    ui.showAgent(id, 'a1');
    await settle();
    const steps = () => all('[data-agent-line] > [data-feed-message="step"]');
    expect(steps()).toHaveLength(100);
    // Newest first: its last read on top; the oldest it shows is the fourth of its 103.
    expect(text('[data-agent-feed] [data-step]')).toContain('f100.rs');
    expect(steps().at(-1)?.textContent).toContain('f1.rs');
    expect(text('[data-agent-older]')).toBe('Show 3 older steps');
    await click('[data-agent-older]');
    // The agent it started, the read of the chat's world and its own 101 reads.
    expect(steps()).toHaveLength(103);
    expect(document.querySelector('[data-agent-older]')).toBeNull();
    expect(steps()[100]).toBe(document.activeElement);
  });

  it('a command reads its output for the click, says where it is cut, and stops on the click', async () => {
    const { id } = await panel();
    ui.showAgent(id, 'b1');
    await settle();
    expect(calls).toEqual(['taskOutput:b1:click']);
    // What it ran, as the list names it (what it is for in its tooltip); on top of its terminal,
    // to copy; how it stands in one line with when it stops and who started it.
    expect(text('[data-agent-view="b1"] [data-agent-title]')).toBe('npm run dev');
    expect(text('[data-agent-command]')).toBe('$ npm run dev');
    expect(document.querySelector('[data-agent-command] button')).not.toBeNull();
    // A stop past midnight names its day (the test runs at any hour).
    expect(text('[data-agent-numbers]')).toMatch(
      /^Running 0:\d\d · stops at (?:\p{L}+ )?\d\d:\d\d · started by this chat$/u,
    );
    expect(text('[data-agent-output-text]')).toContain('VITE v8.3.8 ready in 312 ms');
    // In its colours, as a terminal draws them; no escape of them shows.
    expect($('[data-agent-output-text]').textContent).not.toContain('\u001b');
    const green = all('[data-agent-output-text] span').filter((s) => s.style.color === 'var(--ansi-2)');
    expect(green.map((s) => s.textContent)).toEqual(['VITE', ' v8.3.8', '➜']);
    expect(green[0]?.classList.contains('font-semibold')).toBe(true);
    // The address is one link, though its port is in bold.
    await shown('[data-agent-output-text] [data-output-url]');
    expect(all('[data-agent-output-text] [data-output-url]').map((a) => a.textContent)).toEqual([
      'http://localhost:5173/',
    ]);
    // Its tail, under it how much of it that is, and that it is live.
    expect(text('[data-agent-output-cut]')).toMatch(/^The last \d+ B of 40 KB$/u);
    expect(text('[data-agent-output-foot]')).toMatch(/live$/u);
    await click('[data-agent-stop] button');
    expect(calls).toEqual(['taskOutput:b1:click', 'stopTask:b1']);
  });

  it('a command whose call the chat never saw goes by what it is for, without a command line', async () => {
    const { id, emit } = await panel();
    // A workflow's agent's command: the CLI streams its task, never its call.
    emit([
      ev(id, 'taskStarted', {
        taskId: 'b9',
        toolUseId: 'toolu_wf_agent',
        kind: 'shell',
        description: 'Start Vite dev server on port 5500',
        background: true,
      }),
    ]);
    await settle();
    expect(text('[data-agent-row="b9"]')).toContain('Start Vite dev server on port 5500');
    expect(document.querySelector('[data-agent-row="b9"] .mono')).toBeNull();
    ui.showAgent(id, 'b9');
    await settle();
    expect(text('[data-agent-view="b9"] [data-agent-title]')).toBe('Start Vite dev server on port 5500');
    expect(document.querySelector('[data-agent-command]')).toBeNull();
  });

  it('a schedule asks Claude to cancel it on the click, once', async () => {
    const { id } = await panel();
    ui.showAgent(id, 'cron:x');
    await settle();
    expect(text('[data-agent-view="cron:x"] [data-agent-title]')).toBe('Check the build');
    expect(text('[data-agent-state]')).toBe('Every 5 minutes');
    await click('[data-agent-cancel]');
    expect(calls).toEqual(['send']);
    const cancel = $('[data-agent-cancel]') as HTMLButtonElement;
    expect([cancel.textContent?.trim(), cancel.disabled]).toEqual(['Asked to cancel', true]);
    expect(document.activeElement).toBe($('[data-agents-back]'));
  });

  it('a Stop that is gone, or a schedule whose process ended, leaves the focus in the panel', async () => {
    const { id, emit } = await panel();
    await click(row('b1'));
    $('[data-agent-stop] button').focus();
    // It ends on its own: its Stop is left out, and the focus it had goes to "All agents".
    emit([ev(id, 'taskEnded', { taskId: 'b1', toolUseId: 'sh', status: 'completed', summary: '' })]);
    await settle();
    expect(document.querySelector('[data-agent-stop]')).toBeNull();
    expect(document.activeElement).toBe($('[data-agents-back]'));
  });

  it('a schedule whose process ended leaves the focus in the panel', async () => {
    const { id, emit } = await panel();
    ui.showAgent(id, 'cron:x');
    await settle();
    $('[data-agent-cancel]').focus();
    emit([ev(id, 'processExited', { exitCode: 0 })]);
    await settle();
    // Without a process the button is left out, and the job with it: back to the list.
    expect(document.querySelector('[data-agent-cancel]')).toBeNull();
    expect(document.querySelector('[data-agent-view]')).toBeNull();
    expect(document.activeElement?.hasAttribute('data-agent-row')).toBe(true);
  });
});

describe('a picture in an agent’s steps', () => {
  it('opens the chat’s media viewer over the window while the chat is not on screen', async () => {
    const { id, emit } = await panel();
    emit([
      ev(id, 'toolCallFinished', {
        toolUseId: 'r1',
        result: {
          text: 'Image.',
          truncated: false,
          bytes: 6,
          images: 1,
          attachments: [{ hash: 'ab'.repeat(32), mediaType: 'image/png', bytes: 10, stored: true }],
        },
      }),
    ]);
    await click(row('a1'));
    // The read opened in place shows its picture: the strip and the viewer load as they are first shown.
    await click('[data-agent-line] [data-step="read"] [data-step-toggle]');
    await shown('[data-tool-images] button');
    await click('[data-tool-images] button');
    await shown('[data-media-viewer]');
    const viewer = $('[data-media-viewer]');
    expect(viewer.dataset.mediaViewer).toBe('window');
    expect(viewer.closest('[data-agents]')).toBeNull();
    await press('Escape');
    expect(document.querySelector('[data-media-viewer]')).toBeNull();
  });
});

describe('"Stop all"', () => {
  it('asks with the list first, writes nothing on Cancel, then stops every one, children first', async () => {
    const { id, item } = await panel();
    show(AgentsStopAll, { context: { projectId: 'p1', chat: item, session: sessions.get(id) ?? null } });
    await settle();
    await click('[data-agents-stop-all]');
    // As the panel lists them; the Stops go to the children first.
    expect(all('[data-stop-all-rows] > *').map((r) => r.textContent?.trim())).toEqual([
      'Trace how a session starts',
      'Read the manifests',
      'npm run dev',
    ]);
    // A command line in the code's font, as in the panel's list.
    expect(all('[data-stop-all-rows] > *').map((r) => r.querySelector('.mono') !== null)).toEqual([
      false,
      false,
      true,
    ]);
    expect(calls).toEqual([]);
    await press('Escape');
    expect(document.querySelector('[data-stop-all]')).toBeNull();
    expect(calls).toEqual([]);
    await click('[data-agents-stop-all]');
    await click('[data-stop-all-confirm]');
    expect(calls).toEqual(['stopTask:a2', 'stopTask:a1', 'stopTask:b1']);
    expect(document.querySelector('[data-stop-all]')).toBeNull();
    // Each row reads "Stopping…" until its end; the schedule stays as it was.
    for (const key of ['a1', 'a2', 'b1'])
      expect(text(`[data-agent-row="${key}"]`), key).toContain('Stopping…');
    expect(text('[data-agent-row="cron:x"]')).not.toContain('Stopping…');
    // Everything stops already: nothing is left to stop, and the focus is on the list's first row.
    expect(document.querySelector('[data-agents-stop-all]')).toBeNull();
    expect(document.activeElement).toBe(document.querySelector('[data-agent-row]'));
  });

  it('stands in the list’s header only, not over one agent, command or schedule', async () => {
    const { id, item } = await panel();
    show(AgentsStopAll, { context: { projectId: 'p1', chat: item, session: sessions.get(id) ?? null } });
    await settle();
    expect(all('[data-agents-stop-all]')).toHaveLength(1);
    for (const key of ['a1', 'b1', 'cron:x']) {
      ui.showAgent(id, key);
      await settle();
      expect(document.querySelector('[data-agents-stop-all]'), key).toBeNull();
    }
    // An item that is gone is no view: the list and its "Stop all" are back.
    ui.showAgent(id, 'gone');
    await settle();
    expect(all('[data-agents-stop-all]')).toHaveLength(1);
    ui.showAgent(id, null);
    await settle();
    expect(all('[data-agents-stop-all]')).toHaveLength(1);
    // The command's view read its output; nothing stopped.
    expect(calls).toEqual(['taskOutput:b1:click']);
  });
});
