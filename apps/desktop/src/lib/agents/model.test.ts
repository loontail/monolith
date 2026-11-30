// The Agents panel's model and the store's
// controls behind it: the tree by parent (orphans, cycles, any depth, agents of the turn itself
// without a task), what the live set names alone, what is never listed, how a row stands, what an
// agent does now, its steps, the order Stop goes in, and when a command stops on its own. Stop
// writes `stop_task` only on the click and reads "Stopping…" until the task's end, for 10 s at
// most; a command's output is read for the click and while its view shows. The turns the CLI began
// say why on their work line.
import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { ChatTimeline, SubagentItem, TextItem, ThinkingItem, ToolItem } from '$lib/chat/timeline.svelte';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import WorkLine from '$lib/components/chat/rows/WorkLine.svelte';
import AgentList from '$lib/components/agents/AgentList.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import { notConnected } from '$lib/runtime';
import type { EventsHandler, Runtime } from '$lib/runtime/ports';
import type { Result, SessionEvent, TaskOutputView } from '$lib/runtime/types';
import { STOP_CONFIRM_MS, type BackgroundTask } from '$lib/stores/activity.svelte';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import {
  agentsBusy,
  agentsView,
  BACKGROUND_LIMIT_MS,
  FINISHED_MAX,
  nowLine,
  stopOrder,
  stoppables,
  subtree,
  treeRows,
  type AgentNode,
  type AgentsSource,
  type AgentsView,
  type CommandNode,
} from './model';
import { agentFeed, feedRuns, onRail } from './feed';
import { agentValue, endedText, nowText, nowWords, scheduleTitle } from './words';

const t = i18n.t;
let seq = 0;
function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: Date.now() - 60_000 + seq,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/\s(?:class|style)="[^"]*"/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

const task = (over: Partial<BackgroundTask> & { taskId: string }): BackgroundTask => ({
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

/** A chat's facts as the panel reads them, from tasks alone (and what the test adds). */
function source(
  tasks: readonly BackgroundTask[],
  over: { activity?: Partial<AgentsSource['parts']['activity']>; openCards?: AgentsSource['openCards'] } = {},
): AgentsSource {
  return {
    parts: {
      activity: {
        tasks: new Map(tasks.map((x) => [x.taskId, x])),
        liveTasks: [],
        schedule: [],
        stopping: [],
        agentUsage: new Map(),
        ...over.activity,
      },
    },
    timeline: { agents: [], get: () => undefined },
    openCards: over.openCards ?? [],
  };
}

const keys = (rows: readonly { key: string }[]) => rows.map((r) => r.key);
/** What the list is given: nothing pointed out, no finished workflow unfolded. */
const listProps = (view: AgentsView, unfolded: ReadonlySet<string> = new Set<string>()) => ({
  view,
  marked: new Set<string>(),
  unfolded,
  onfold: () => {},
  onopen: () => {},
});

/** The chat's launch, then a background agent and a background command. */
function background(): SessionEvent[] {
  return [
    ev('processStarted', { pid: 1, perTaskStopAffordance: true }),
    ev('statusChanged', { state: 'idle' }),
    ev('userPrompt', { text: 'map the crates and start the dev server' }),
    ev('statusChanged', { state: 'working' }),
    ev('toolCallStarted', {
      toolUseId: 'task1',
      name: 'Agent',
      kind: 'task',
      input: {
        subagent_type: 'Explore',
        description: 'Map the crates',
        prompt: 'List every crate.',
        run_in_background: true,
      },
    }),
    ev('subagentStarted', { toolUseId: 'task1', agentType: 'Explore', description: 'Map the crates' }),
    ev('taskStarted', {
      taskId: 'a5c2',
      runId: 'r1',
      toolUseId: 'task1',
      rootToolUseId: 'task1',
      depth: 1,
      kind: 'agent',
      subagentType: 'Explore',
      description: 'Map the crates',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'task1',
      result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
      background: { status: 'async_launched', taskId: 'a5c2' },
    }),
    ev('subagentBackgrounded', { toolUseId: 'task1', taskId: 'a5c2', via: 'launch' }),
    ev('toolCallStarted', {
      toolUseId: 'sh1',
      name: 'Bash',
      kind: 'bash',
      input: { command: 'npm run dev', run_in_background: true },
    }),
    ev('taskStarted', {
      taskId: 'bash_1',
      toolUseId: 'sh1',
      rootToolUseId: 'sh1',
      depth: 0,
      kind: 'shell',
      description: 'npm run dev',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'sh1',
      result: { text: 'Command running in background with ID: bash_1' },
    }),
    ev('backgroundTasksChanged', {
      tasks: [
        {
          taskId: 'a5c2',
          runId: 'r1',
          kind: 'agent',
          description: 'Map the crates',
          subagentType: 'Explore',
        },
        { taskId: 'bash_1', kind: 'shell', description: 'npm run dev' },
      ],
      ambient: 0,
    }),
    ev('turnCompleted', { durationMs: 900, usage: {} }),
    ev('statusChanged', { state: 'idle' }),
  ];
}

/** A call made inside the agent of `parent`. */
const inside = (
  parent: string,
  toolUseId: string,
  name: string,
  kind: string,
  input: Record<string, Value>,
) => ev('toolCallStarted', { toolUseId, name, kind, input, parentToolUseId: parent });

function runtime() {
  let handler: EventsHandler = () => {};
  const calls: string[] = [];
  const ok = <T>(data: T) => ({ status: 'ok', data }) as Result<T>;
  const output: TaskOutputView = {
    text: '> vite\n  ready in 312 ms\n',
    totalBytes: 24,
    truncated: false,
    source: 'file',
    cached: false,
  };
  const refuse: Record<string, string> = {};
  const rt: Runtime = {
    ...notConnected,
    available: true,
    sessions: {
      ...notConnected.sessions,
      attachEvents: vi.fn(async (_id, _after, onEvents) => {
        handler = onEvents;
        return ok(true);
      }),
      interrupt: vi.fn(async () => {
        calls.push('interrupt');
        return ok(null);
      }),
      stop: vi.fn(async (_id, force) => {
        calls.push(force ? 'stop:force' : 'stop');
        return ok({ exited: true });
      }),
      stopTask: vi.fn(async (_id, taskId) => {
        calls.push(`stopTask:${taskId}`);
        const code = refuse[taskId];
        return code
          ? ({
              status: 'error',
              error: { kind: 'refused', code, message: `refused ${taskId}` },
            } as Result<null>)
          : ok(null);
      }),
      taskOutput: vi.fn(async (_id, taskId, visible) => {
        calls.push(`taskOutput:${taskId}:${visible ? 'visible' : 'click'}`);
        return ok(output);
      }),
    },
    interactions: { open: vi.fn(async () => ({ status: 'ok', data: [] }) as never), answer: vi.fn() },
  };
  return { rt, calls, refuse, emit: (batch: SessionEvent[]) => handler(batch) };
}

async function opened(batch = background()) {
  const r = runtime();
  const store = new SessionsStore(
    () => r.rt,
    { reloadSessions: vi.fn(async () => {}), patchSession: vi.fn(), projectOf: () => 'p1' },
    (run) => run(),
  );
  await store.open('s1');
  r.emit(batch);
  const session = store.get('s1');
  if (!session) throw new Error('the chat did not open');
  return { ...r, store, session };
}

describe('the lists', () => {
  it('build Working from parentTaskId; orphans and cycles start the tree; what ended is Finished', () => {
    const view = agentsView(
      source([
        task({ taskId: 'p', startedAt: 1 }),
        task({ taskId: 'c1', parentTaskId: 'p', startedAt: 2 }),
        task({ taskId: 'g', parentTaskId: 'c1', startedAt: 3 }),
        task({ taskId: 'c2', parentTaskId: 'p', startedAt: 4 }),
        task({ taskId: 'orphan', parentTaskId: 'gone', startedAt: 5 }),
        task({ taskId: 'x', parentTaskId: 'y', startedAt: 6 }),
        task({ taskId: 'y', parentTaskId: 'x', startedAt: 7 }),
        task({ taskId: 'done', status: 'completed', startedAt: 8, endedAt: 9 }),
        task({ taskId: 'watch', ambient: true, startedAt: 9 }),
      ]),
    );
    expect(treeRows(view.working).map((r) => [r.node.key, r.level, r.bars, r.last])).toEqual([
      ['p', 0, [], false],
      ['c1', 1, [], false],
      ['g', 2, [true], true],
      ['c2', 1, [], true],
      ['orphan', 0, [], false],
      ['x', 0, [], true],
      ['y', 1, [], true],
    ]);
    expect(keys(view.finished)).toEqual(['done']);
    expect(view.find('watch')).toBeUndefined();
    // A child whose parent ended stands on its own; who started it stays known.
    const after = agentsView(
      source([
        task({ taskId: 'p', status: 'completed', startedAt: 1, endedAt: 5 }),
        task({ taskId: 'c', parentTaskId: 'p', startedAt: 2 }),
      ]),
    );
    expect(keys(after.working)).toEqual(['c']);
    expect(after.working[0]?.parent?.key).toBe('p');
  });

  it('keep every ended row, newest first; the list shows 50, then Show all', () => {
    const ended = Array.from({ length: 60 }, (_, i) =>
      task({ taskId: `t${i}`, status: 'completed', startedAt: i, endedAt: 1000 + i }),
    );
    const view = agentsView(source([...ended, task({ taskId: 'live' })]));
    expect(view.finished).toHaveLength(60);
    expect(view.finished[0]?.key).toBe('t59');
    const html = render(AgentList, { props: listProps(view) }).body;
    expect(html.match(/data-agent-row="t\d+"/gu)).toHaveLength(FINISHED_MAX);
    expect(html).toContain('data-agents-all');
  });

  it('keep what runs apart from what ended: Commands run, Finished is agents and commands, newest first', () => {
    const shell = (taskId: string, over: Partial<BackgroundTask> = {}) =>
      task({ taskId, kind: 'shell', title: `make ${taskId}`, ...over });
    const view = agentsView(
      source([
        shell('ok', { status: 'completed', startedAt: 1, endedAt: 10 }),
        shell('run2', { startedAt: 5 }),
        shell('bad', { status: 'failed', startedAt: 2, endedAt: 30 }),
        task({ taskId: 'agent', status: 'completed', startedAt: 3, endedAt: 20 }),
        shell('cut', { status: 'stopped', startedAt: 4, endedAt: 40 }),
        shell('run1', { startedAt: 4 }),
      ]),
    );
    expect(keys(view.commands)).toEqual(['run1', 'run2']);
    expect(keys(view.finished)).toEqual(['cut', 'bad', 'agent', 'ok']);
    const html = render(AgentList, { props: listProps(view) }).body;
    expect(html.indexOf('data-agents-group="commands"')).toBeLessThan(
      html.indexOf('data-agents-group="finished"'),
    );
    expect(html.match(/data-agent-row="[^"]+"/gu)).toEqual(
      ['run1', 'run2', 'cut', 'bad', 'agent', 'ok'].map((k) => `data-agent-row="${k}"`),
    );
    // A failed command says so under its title, a stopped one too; a finished one has no word.
    const finished = textOf(html.slice(html.indexOf('data-agents-group="finished"')));
    expect(finished).toMatch(/make cut Stopped .*make bad Failed .*make ok/u);
  });

  it('say how a row stands: needs you, failed with its reason, stopped, ended without a word', () => {
    const view = agentsView(
      source(
        [
          task({ taskId: 'ask', toolUseId: 'call-ask' }),
          task({ taskId: 'bad', status: 'failed', error: 'API Error: 500\nmore', endedAt: 3 }),
          task({ taskId: 'stop', status: 'stopped', endedAt: 2 }),
          task({ taskId: 'gone', status: 'ended', endedAt: 1 }),
          task({ taskId: 'fine', status: 'completed', endedAt: 4, report: true, summary: '## Found it' }),
        ],
        { openCards: [{ request: { payload: { agentId: 'ask' } } }] },
      ),
    );
    const of = (key: string) => view.find(key) as AgentNode;
    expect(of('ask').state).toBe('needsYou');
    expect(nowText(nowLine(of('ask'), view), t)).toBe('Waits for you');
    expect([of('bad').state, endedText(of('bad'), t)]).toEqual(['failed', 'Failed: API Error: 500']);
    expect([of('stop').state, endedText(of('stop'), t)]).toEqual(['stopped', 'Stopped']);
    expect(of('gone').state).toBe('stopped');
    expect([of('fine').report, endedText(of('fine'), t)]).toEqual([
      '## Found it',
      'Finished, report is ready',
    ]);
    const html = render(AgentList, { props: listProps(view) }).body;
    expect(textOf(html)).toContain('API Error: 500');
    expect(html).toContain('data-mark="failed"');
    expect(html).toContain('data-mark="stopped"');
  });

  it('list what the live set names alone, and never a page fetch or a command of the turn', () => {
    const view = agentsView(
      source(
        [
          task({ taskId: 'fetch', subagentType: 'web-fetch' }),
          task({ taskId: 'fg', kind: 'shell', background: false }),
          task({ taskId: 'bg', kind: 'shell', title: 'npm run dev' }),
          task({ taskId: 'w', kind: 'monitor', title: 'tail -f log' }),
        ],
        {
          activity: {
            liveTasks: [
              {
                taskId: 'cloud',
                runId: null,
                kind: 'remote',
                description: 'Review',
                subagentType: null,
                parentTaskId: null,
              },
              {
                taskId: 'sh',
                runId: null,
                kind: 'shell',
                description: 'make',
                subagentType: null,
                parentTaskId: null,
              },
            ],
          },
        },
      ),
    );
    expect(keys(view.working)).toEqual(['cloud']);
    expect(view.commands.map((n) => [n.key, n.kind])).toEqual([
      ['bg', 'command'],
      ['w', 'watcher'],
      ['sh', 'command'],
    ]);
    expect(view.find('fetch')).toBeUndefined();
    expect(view.find('fg')).toBeUndefined();
    expect(stoppables(view).map((n) => n.taskId)).toEqual(['cloud', 'bg', 'w', 'sh']);
  });

  it('take the agents of the turn itself, at any depth, by their calls', async () => {
    const agentCall = (key: string, parent: string | null, description: string) => [
      ev('toolCallStarted', {
        toolUseId: key,
        name: 'Agent',
        kind: 'task',
        input: { description, prompt: `Do ${description}` },
        ...(parent ? { parentToolUseId: parent } : {}),
      }),
      ev('subagentStarted', { toolUseId: key, agentType: 'general-purpose', description }),
    ];
    const { session } = await opened([
      ev('processStarted', { pid: 1 }),
      ev('userPrompt', { text: 'go deep' }),
      ev('statusChanged', { state: 'working' }),
      ...agentCall('f1', null, 'One'),
      ...agentCall('f2', 'f1', 'Two'),
      ...agentCall('f3', 'f2', 'Three'),
      ...agentCall('f4', 'f3', 'Four'),
      ...agentCall('f5', 'f4', 'Five'),
      inside('f5', 'r1', 'Read', 'read', { file_path: 'C:\\src\\atlas\\crates\\pty\\src\\lib.rs' }),
    ]);
    const view = agentsView(session);
    expect(treeRows(view.working).map((r) => [r.node.title, r.level, r.node.taskId])).toEqual([
      ['One', 0, null],
      ['Two', 1, null],
      ['Three', 2, null],
      ['Four', 3, null],
      ['Five', 4, null],
    ]);
    const five = view.find('f5') as AgentNode;
    expect(five.prompt).toBe('Do Five');
    expect(nowText(nowLine(five, view), t)).toBe('Reading lib.rs');
    expect(nowText(nowLine(view.find('f4') as AgentNode, view), t)).toBe('Waiting for Five');
    // Without a task, nothing can stop them.
    expect(stoppables(view)).toEqual([]);
    expect(agentsBusy(session)).toBe(true);
    // Deeper than three keeps the third indent in the list.
    const html = render(AgentList, { props: listProps(view) }).body;
    expect(html.match(/padding-left: 112px/gu)).toHaveLength(2);
  });

  it('name a schedule by what it asks, by the CLI’s words, or by what it is', async () => {
    const { session, emit } = await opened();
    emit([
      ev('toolCallStarted', {
        toolUseId: 'c1',
        name: 'CronCreate',
        kind: 'schedule',
        input: { cron: '*/5 * * * *', prompt: 'Check the deploy\nand say so' },
      }),
      ev('scheduleChanged', {
        jobs: [
          {
            id: 'cron:a',
            source: 'cron',
            toolUseId: 'c1',
            humanSchedule: 'every 5 minutes',
            recurring: true,
            nextFireAt: 9,
          },
          { id: 'cron:b', source: 'cron', humanSchedule: 'hourly', recurring: true, nextFireAt: 8 },
          { id: 'wakeup:c', source: 'wakeup', nextFireAt: 7 },
        ],
        reason: 'scheduled',
      }),
    ]);
    const view = agentsView(session);
    const schedules = view.scheduled;
    expect(schedules.map((n) => scheduleTitle(n, t))).toEqual(['Wakeup', 'Hourly', 'Check the deploy']);
    expect(schedules[2]?.prompt).toBe('Check the deploy\nand say so');
    // A schedule is nothing that works, and nothing Stop all stops.
    expect(stoppables(view).map((n) => n.key)).toEqual(['a5c2', 'bash_1']);
  });
});

describe('what an agent does now', () => {
  const node = (over: Partial<AgentNode>): AgentNode => ({
    type: 'agent',
    key: 'a',
    taskId: 'a',
    callId: 'call',
    kind: 'agent',
    title: 'Trace',
    agentType: null,
    state: 'working',
    stopping: false,
    retrying: false,
    tokens: null,
    toolUses: null,
    model: null,
    startedAt: 0,
    endedAt: null,
    durationMs: null,
    prompt: null,
    report: null,
    error: null,
    lastTool: null,
    input: null,
    phases: [],
    morePhases: 0,
    phase: null,
    endedIn: null,
    runAgents: null,
    item: null,
    parent: null,
    children: [],
    ...over,
  });
  const empty = { find: () => undefined };
  const call = (name: string, kind: ToolItem['toolKind'], input: Record<string, Value>) =>
    new ToolItem(`k-${name}`, name, kind, input, 'call', null, 1);
  const says = (children: SubagentItem['children'], over: Partial<AgentNode> = {}) => {
    const item = new SubagentItem('call', null, 0);
    item.children = children;
    return nowText(nowLine(node({ item, ...over }), empty), t);
  };

  it('is its last call in plain words, file names without folders', () => {
    const cases: [ToolItem, string][] = [
      [call('Read', 'read', { file_path: 'C:\\src\\crates\\lifecycle.rs' }), 'Reading lifecycle.rs'],
      [call('Grep', 'search', { pattern: 'size_for' }), 'Searching for size_for'],
      [call('Glob', 'search', { pattern: '**/Cargo.toml' }), 'Looking for **/Cargo.toml'],
      [call('LS', 'search', { path: 'C:\\src\\atlas\\src' }), 'Listing src'],
      [call('Bash', 'bash', { command: 'cargo test\n--nocapture' }), 'Running cargo test'],
      [call('PowerShell', 'bash', { command: 'Get-ChildItem' }), 'Running Get-ChildItem'],
      // A shell's output, its stop and a watcher run no command; other searches look for nothing.
      [call('TaskOutput', 'bash', { task_id: 'bash_1' }), 'Using TaskOutput'],
      [call('BashOutput', 'bash', { bash_id: 'bash_1' }), 'Using BashOutput'],
      [call('KillShell', 'bash', { shell_id: 'bash_1' }), 'Using KillShell'],
      [call('TaskStop', 'bash', { task_id: 'bash_1' }), 'Using TaskStop'],
      [call('Monitor', 'bash', { command: 'tail -f log' }), 'Using Monitor'],
      [call('ToolSearch', 'search', { query: 'select:Read,Edit' }), 'Using ToolSearch'],
      [call('LSP', 'search', { operation: 'hover' }), 'Using LSP'],
      [call('Edit', 'edit', { file_path: '/repo/src/lib.rs' }), 'Editing lib.rs'],
      [call('Write', 'write', { file_path: 'tests/resize.rs' }), 'Writing resize.rs'],
      [call('WebFetch', 'web', { url: 'https://docs.example.org/a' }), 'Opening docs.example.org'],
      [call('WebSearch', 'web', { query: 'conpty resize' }), 'Searching the web for conpty resize'],
      [call('Skill', 'skill', { skill: 'triage' }), 'Using triage'],
      [call('mcp__tracker__search', 'mcp', {}), 'Using search'],
      [call('TodoWrite', 'todo', {}), 'Planning'],
      [call('TaskCreate', 'checklist', {}), 'Planning'],
      [call('Odd', 'other', {}), 'Using Odd'],
    ];
    for (const [item, words] of cases) expect(says([item]), item.name).toBe(words);
  });

  it('keeps the last call while it thinks or writes; else thinks, writes, uses, starts', () => {
    const read = call('Read', 'read', { file_path: 'a.rs' });
    expect(says([read, new ThinkingItem('th', 'call', 2)])).toBe('Reading a.rs');
    expect(says([new ThinkingItem('th', 'call', 2)])).toBe('Thinking');
    expect(says([new TextItem('tx', 'call', 2)])).toBe('Writing');
    expect(says([], { lastTool: 'Grep' })).toBe('Using Grep');
    expect(says([])).toBe('Starting');
  });

  it('says first that it stops, waits for the user, waits out an error, or waits for its agents', () => {
    const read = call('Read', 'read', { file_path: 'a.rs' });
    expect(says([read], { stopping: true, state: 'needsYou' })).toBe('Stopping…');
    expect(says([read], { state: 'needsYou', retrying: true })).toBe('Waits for you');
    expect(says([read], { retrying: true })).toBe('Retrying');
    const sub = (key: string, description: string) => {
      const s = new SubagentItem(key, 'call', 3);
      s.description = description;
      return s;
    };
    expect(says([read, sub('s1', 'Read the manifests')])).toBe('Waiting for Read the manifests');
    expect(says([read, sub('s1', 'One'), new ThinkingItem('th', 'call', 4), sub('s2', 'Two')])).toBe(
      'Waiting for 2 agents',
    );
    const done = sub('s3', 'Done');
    done.phase = 'done';
    expect(says([read, done])).toBe('Reading a.rs');
  });
});

describe('the feed', () => {
  /** What an agent's thinking, text and calls make of its feed, as `[kind, key]`. */
  const kinds = (feed: ReturnType<typeof agentFeed>) =>
    feed.entries.map((e) => [e.kind === 'step' ? e.step.kind : 'text', e.key]);

  it('is its thoughts, calls, agents and texts oldest first, one row a call', async () => {
    const { session, emit } = await opened();
    emit([
      ev('taskStarted', { taskId: 'a5c2', toolUseId: 'task1', kind: 'agent', background: true }),
      ev('agentThinking', {
        messageId: 'm1',
        blockIndex: 0,
        text: 'Start from the manifest.',
        redacted: false,
        parentToolUseId: 'task1',
      }),
      inside('task1', 's1', 'Read', 'read', { file_path: 'C:\\src\\atlas\\Cargo.toml' }),
      inside('task1', 's2', 'Glob', 'search', { pattern: 'crates/**/session*.rs' }),
      ev('agentText', {
        messageId: 'm2',
        blockIndex: 0,
        text: 'Two session files.',
        parentToolUseId: 'task1',
      }),
      inside('task1', 's4', 'Agent', 'task', { description: 'Find the tests' }),
      ev('subagentStarted', { toolUseId: 's4', agentType: 'Explore', description: 'Find the tests' }),
      inside('task1', 's5', 'Grep', 'search', { pattern: 'fn launch' }),
    ]);
    const node = agentsView(session).find('a5c2') as AgentNode;
    const feed = agentFeed(node.item?.children ?? [], node.report);
    // The chat would fold the read and the search into "Explored": here each is its own row.
    expect(kinds(feed)).toEqual([
      ['thought', 'th:m1:0'],
      ['call', 's1'],
      ['call', 's2'],
      ['text', 't:m2:0'],
      ['agent', 's4'],
      ['call', 's5'],
    ]);
    // The line runs from the thought to the last call; the text between them stands on it.
    expect(onRail(feed.entries).map((r) => [r.first, r.last])).toEqual([
      [true, false],
      [false, false],
      [false, false],
      [false, false],
      [false, false],
      [false, true],
    ]);
    expect(feedRuns(feed.entries)).toBe(true);
    // A subagent's thinking comes whole: "Thought", never a time the stream did not give.
    const thought = feed.entries[0];
    expect(thought?.kind === 'step' && thought.step.kind === 'thought' && thought.step.item.endedAt).toBe(
      thought?.kind === 'step' && thought.step.kind === 'thought' ? thought.step.item.startedAt : -1,
    );
  });

  it('says once that it thought where thoughts without text follow, and keeps the one with text', () => {
    const think = (key: string, text: string) => {
      const item = new ThinkingItem(key, 'call', 1);
      item.text = text;
      item.streaming = false;
      return item;
    };
    const read = new ToolItem('r', 'Read', 'read', {}, 'call', null, 2);
    read.phase = 'done';
    const feed = agentFeed(
      [think('a', ''), think('b', ''), read, think('c', ''), think('d', 'Now the tests.')],
      null,
    );
    expect(kinds(feed)).toEqual([
      ['thought', 'a'],
      ['call', 'r'],
      ['thought', 'd'],
    ]);
    expect(feedRuns(feed.entries)).toBe(false);
  });

  it('draws the text that is its report as its answer, not between its steps', () => {
    const read = new ToolItem('r', 'Read', 'read', {}, 'call', null, 2);
    const said = (key: string, text: string) => {
      const item = new TextItem(key, 'call', 3);
      item.text = text;
      item.streaming = false;
      return item;
    };
    const report = said('t2', 'The README is at the root.');
    const feed = agentFeed([said('t1', 'Looking.'), read, report], 'The README is at the root.\n');
    expect(feed.answer).toBe(report);
    expect(kinds(feed)).toEqual([
      ['text', 't1'],
      ['call', 'r'],
    ]);
    // A text before every step begins the line, with its own sign.
    expect(onRail(feed.entries).map((r) => [r.first, r.last])).toEqual([
      [true, false],
      [false, true],
    ]);
    // Another report is its own: the last text stays.
    expect(agentFeed([read, said('t3', 'Done.')], 'Something else').answer).toBeNull();
  });
});

describe('the list’s words', () => {
  it('says the time first and the tokens as its note; the tokens alone without a time', () => {
    expect(agentValue({ tokens: 48_100 }, 48_000)).toEqual({ value: '0:48', note: '48k' });
    expect(agentValue({ tokens: null }, 48_000)).toEqual({ value: '0:48', note: undefined });
    expect(agentValue({ tokens: 2_200_000 }, null)).toEqual({ value: '2.2M', note: undefined });
  });

  it('parts the verb of what it does from its target, which does not shimmer', () => {
    const read = new ToolItem('r', 'Read', 'read', { file_path: 'C:\\p\\lifecycle.rs' }, 'call', null, 1);
    expect(nowWords({ kind: 'call', item: read }, t)).toEqual({
      word: 'Reading',
      target: 'lifecycle.rs',
      live: true,
    });
    const grep = new ToolItem('g', 'Grep', 'search', { pattern: 'size_for' }, 'call', null, 1);
    expect(nowWords({ kind: 'call', item: grep }, t)).toEqual({
      word: 'Searching for',
      target: 'size_for',
      live: true,
    });
    expect(nowWords({ kind: 'using', tool: 'Grep' }, t)).toEqual({
      word: 'Using',
      target: 'Grep',
      live: true,
    });
    expect(nowWords({ kind: 'thinking' }, t)).toEqual({ word: 'Thinking', target: '', live: true });
    expect(nowWords({ kind: 'waits' }, t)).toEqual({ word: 'Waits for you', target: '', live: false });
  });
});

describe('Stop', () => {
  it('goes to what a parent started first, deepest first, then to the parent', () => {
    const view = agentsView(
      source([
        task({ taskId: 'p', startedAt: 1 }),
        task({ taskId: 'c1', parentTaskId: 'p', startedAt: 2 }),
        task({ taskId: 'g', parentTaskId: 'c1', startedAt: 3 }),
        task({ taskId: 'c2', parentTaskId: 'p', startedAt: 4 }),
        task({ taskId: 'q', startedAt: 5 }),
      ]),
    );
    expect(subtree(view.find('p') as AgentNode).map((n) => n.key)).toEqual(['g', 'c1', 'c2', 'p']);
    // "Stop all" lists them as the panel does; their Stops go out deepest first.
    const all = stoppables(view);
    expect(all.map((n) => n.key)).toEqual(['p', 'c1', 'g', 'c2', 'q']);
    expect(stopOrder(view, all)).toEqual(['g', 'c1', 'c2', 'p', 'q']);
  });

  it('leaves out of "Stop all" what stops already', () => {
    const view = agentsView(
      source(
        [
          task({ taskId: 'p', startedAt: 1 }),
          task({ taskId: 'c', parentTaskId: 'p', startedAt: 2 }),
          task({ taskId: 'sh', kind: 'shell', startedAt: 3 }),
        ],
        { activity: { stopping: ['c', 'sh'] } },
      ),
    );
    const left = stoppables(view);
    expect(left.map((n) => n.key)).toEqual(['p']);
    expect(stopOrder(view, left)).toEqual(['p']);
    expect(
      stoppables(agentsView(source([task({ taskId: 'p' })], { activity: { stopping: ['p'] } }))),
    ).toEqual([]);
  });

  it('writes stop_task only on the click; the row says "Stopping…" until the task’s end (F10)', async () => {
    const { store, session, calls, emit } = await opened();
    expect(calls).toEqual([]);
    const result = await store.activity.stopMany(session, ['a5c2', 'bash_1']);
    expect(result).toEqual({ sent: 2, failed: 0, error: null });
    expect(calls).toEqual(['stopTask:a5c2', 'stopTask:bash_1']);
    const view = () => agentsView(session);
    expect((view().find('a5c2') as AgentNode).stopping).toBe(true);
    expect(nowText(nowLine(view().find('a5c2') as AgentNode, view()), t)).toBe('Stopping…');
    // A second click while it stops sends nothing more.
    await store.activity.stopTask(session, 'a5c2');
    expect(calls).toHaveLength(2);
    // The live set loses it first, or a `killed` update comes: still not its end.
    emit([
      ev('taskUpdated', { taskId: 'bash_1', status: 'killed' }),
      ev('backgroundTasksChanged', { tasks: [{ taskId: 'a5c2', kind: 'agent' }], ambient: 0 }),
    ]);
    expect((view().find('bash_1') as CommandNode).state).toBe('working');
    emit([ev('taskEnded', { taskId: 'bash_1', status: 'stopped', summary: 'npm run dev' })]);
    expect((view().find('bash_1') as CommandNode).state).toBe('stopped');
    expect(session.parts.activity.stopping).toEqual(['a5c2']);
  });

  it('counts a task the CLI does not know as stopped, and keeps why another refused', async () => {
    const { store, session, refuse } = await opened();
    refuse.a5c2 = 'unknownTask';
    refuse.bash_1 = 'notRunning';
    const result = await store.activity.stopMany(session, ['a5c2', 'bash_1']);
    expect(result).toMatchObject({
      sent: 1,
      failed: 1,
      error: { code: 'notRunning', message: 'refused bash_1' },
    });
    expect(session.parts.activity.stopErrors.get('bash_1')?.message).toBe('refused bash_1');
    expect(session.parts.activity.stopping).toEqual([]);
    // The next Stop starts without the last one's reason.
    delete refuse.bash_1;
    expect(await store.activity.stopTask(session, 'bash_1')).toBe(true);
    expect(session.parts.activity.stopErrors.has('bash_1')).toBe(false);
  });

  it('gives up after 10 s: "ended" off the live set, else why, and the Stop works again', async () => {
    vi.useFakeTimers();
    try {
      const { store, session, emit } = await opened();
      const activity = session.parts.activity;
      await store.activity.stopMany(session, ['a5c2', 'bash_1']);
      emit([ev('backgroundTasksChanged', { tasks: [{ taskId: 'a5c2', kind: 'agent' }], ambient: 0 })]);
      vi.advanceTimersByTime(STOP_CONFIRM_MS + 1);
      expect(activity.stopping).toEqual([]);
      expect(activity.tasks.get('bash_1')?.status).toBe('ended');
      expect(activity.tasks.get('a5c2')?.status).toBe('running');
      expect(activity.stopErrors.get('a5c2')?.code).toBe('stopUnconfirmed');
      // A task the user did not stop, lost from the set without its end.
      emit([ev('backgroundTasksChanged', { tasks: [], ambient: 0 })]);
      expect(activity.tasks.get('a5c2')?.status).toBe('ended');
      // Its end, when it comes after all, says how.
      emit([ev('taskEnded', { taskId: 'a5c2', status: 'completed' })]);
      expect(activity.tasks.get('a5c2')?.status).toBe('completed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up after 10 s on a task only the live set names: why, while the set still lists it', async () => {
    vi.useFakeTimers();
    try {
      const { store, session, calls, emit } = await opened();
      const activity = session.parts.activity;
      const live = (ids: string[]) =>
        ev('backgroundTasksChanged', { tasks: ids.map((taskId) => ({ taskId, kind: 'agent' })), ambient: 0 });
      emit([live(['a5c2', 'x1', 'x2'])]);
      expect(agentsView(session).find('x1')).toMatchObject({ taskId: 'x1', startedAt: null });
      await store.activity.stopMany(session, ['x1', 'x2']);
      expect(calls).toEqual(['stopTask:x1', 'stopTask:x2']);
      // The set drops the second: it is gone. The first runs on.
      emit([live(['a5c2', 'x1'])]);
      vi.advanceTimersByTime(STOP_CONFIRM_MS + 1);
      expect(activity.stopping).toEqual([]);
      expect(activity.stopErrors.get('x1')?.code).toBe('stopUnconfirmed');
      expect(activity.stopErrors.has('x2')).toBe(false);
      // The Stop works again.
      expect(await store.activity.stopTask(session, 'x1')).toBe(true);
      expect(calls).toEqual(['stopTask:x1', 'stopTask:x2', 'stopTask:x1']);
      expect(activity.stopErrors.has('x1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an interrupt leaves background agents running; the chat’s Stop lists what ends first', async () => {
    const { store, session, calls, emit } = await opened();
    emit([ev('userPrompt', { text: 'and explain it' }), ev('statusChanged', { state: 'working' })]);
    expect(session.parts.activity.perTaskStop).toBe(true);
    // No confirm: the interrupt spares the background tasks.
    expect(await store.interrupt('s1')).toBe(true);
    expect(calls).toEqual(['interrupt']);
    expect(session.parts.activity.confirm).toBeNull();
    expect(session.parts.activity.backgroundRunning.map((x) => x.taskId)).toEqual(['a5c2', 'bash_1']);
    emit([
      ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
      ev('statusChanged', { state: 'idle' }),
      ev('scheduleChanged', {
        jobs: [{ id: 'wakeup:w', source: 'wakeup', nextFireAt: Date.now() + 60_000 }],
        reason: 'scheduled',
      }),
    ]);
    // Stop in the chat's menu: the question lists what ends; Cancel writes nothing.
    expect(await store.stop('s1')).toBe(false);
    const confirm = session.parts.activity.confirm;
    expect(confirm?.action).toBe('stop');
    expect(confirm?.tasks.map((x) => x.title)).toEqual(['Map the crates', 'npm run dev']);
    expect(confirm?.jobs.map((j) => j.source)).toEqual(['wakeup']);
    store.cancelStop('s1');
    expect(calls).toEqual(['interrupt']);
    expect(await store.stop('s1')).toBe(false);
    expect(await store.confirmStop('s1')).toBe(true);
    expect(calls).toEqual(['interrupt', 'stop']);
  });
});

describe('a command', () => {
  it('stops on its own after 30 minutes; its output is read for the click and while it shows', async () => {
    const { store, session, calls } = await opened();
    const node = agentsView(session).find('bash_1') as CommandNode;
    expect(node).toMatchObject({ kind: 'command', command: 'npm run dev', state: 'working' });
    expect(node.stopsAt).toBe((node.startedAt ?? 0) + BACKGROUND_LIMIT_MS);
    expect(calls).toEqual([]);
    await store.activity.readOutput(session, 'bash_1', false);
    await store.activity.readOutput(session, 'bash_1', true);
    expect(calls).toEqual(['taskOutput:bash_1:click', 'taskOutput:bash_1:visible']);
    expect(session.parts.activity.outputs.get('bash_1')?.view?.text).toContain('ready in 312 ms');
    // Only Bash and PowerShell are commands; a watcher stops at no set time.
    expect(agentsBusy(session)).toBe(true);
  });
});

describe('the Agents button spins', () => {
  it('while the panel lists work: a task decides for its subagent, not the subagent’s end', async () => {
    const { session, emit } = await opened();
    expect(agentsBusy(session)).toBe(true);
    // The live set drops both without their ends: they ended, though the subagent never said so.
    emit([ev('backgroundTasksChanged', { tasks: [], ambient: 0 })]);
    const view = agentsView(session);
    expect(view.working).toEqual([]);
    // What ended is Finished, agents and commands alike; nothing of it stands with what runs.
    expect(view.finished.map((n) => `${n.key}:${n.state}`)).toEqual(['a5c2:stopped', 'bash_1:stopped']);
    expect(view.commands).toEqual([]);
    expect(session.timeline.agents.map((a) => `${a.key}:${a.phase}`)).toEqual(['task1:running']);
    expect(agentsBusy(session)).toBe(false);
    // An agent of the turn itself, which no task stands for, works while its call runs.
    emit([
      ev('userPrompt', { text: 'and look again' }),
      ev('toolCallStarted', { toolUseId: 'f1', name: 'Agent', kind: 'task', input: { description: 'Look' } }),
      ev('subagentStarted', { toolUseId: 'f1', agentType: 'Explore', description: 'Look' }),
    ]);
    expect(agentsView(session).working.map((n) => n.key)).toEqual(['f1']);
    expect(agentsBusy(session)).toBe(true);
  });

  it('not for a page fetch, which the panel does not list', () => {
    const fetch = source([task({ taskId: 'fetch', subagentType: 'web-fetch', background: false })]);
    expect(agentsView(fetch).working).toEqual([]);
    expect(agentsBusy(fetch)).toBe(false);
  });
});

describe('a workflow', () => {
  const SCRIPT = `export const meta = {
  name: 'strip-docs',
  description: 'Strip documentation references from code comments',
  phases: [{ title: 'Clean' }, { title: 'Review' }, { title: 'Extract' }, { title: 'Verify' }, { title: 'Write' }],
}
phase('Clean')`;
  const TITLES = ['Clean', 'Review', 'Extract', 'Verify', 'Write'];
  /** The adapter's counts of the run's rows: these phases' agents (done, running, queued). */
  const rows = (by: Record<string, [number, number, number]>): Record<string, Value> => {
    const phases = TITLES.map((title, i) => {
      const [done, running, queued] = by[title] ?? [0, 0, 0];
      return {
        index: i + 1,
        title,
        child: false,
        agents: { total: done + running + queued, queued, running, done, failed: 0, stopped: 0, skipped: 0 },
        tokens: 0,
        startedAt: done + running > 0 ? 1_000 * (i + 1) : null,
        endedAt: done > 0 && running + queued === 0 ? 1_000 * (i + 1) + 30_000 : null,
        listed: [],
      };
    });
    return {
      phases,
      agents: { total: 0, queued: 0, running: 0, done: 0, failed: 0, stopped: 0, skipped: 0 },
    };
  };
  const progress = (workflow: Record<string, Value>, lastTool: string | null = null) =>
    ev('taskProgress', {
      taskId: 'w1',
      runId: 'wf_1',
      usage: { tokens: 14_400, toolUses: 48, durationMs: 30_000 },
      lastTool,
      summary: null,
      workflow,
    });
  const launch = (script = SCRIPT) => [
    ev('processStarted', { pid: 1, perTaskStopAffordance: true }),
    ev('userPrompt', { text: 'strip the docs references' }),
    ev('toolCallStarted', { toolUseId: 'wf', name: 'Workflow', kind: 'workflow', input: { script } }),
    ev('taskStarted', {
      taskId: 'w1',
      runId: 'wf_1',
      toolUseId: 'wf',
      rootToolUseId: 'wf',
      depth: 0,
      kind: 'workflow',
      workflowName: 'strip-docs',
      description: 'Strip documentation references from code comments',
      background: true,
      ambient: false,
    }),
    ev('toolCallFinished', {
      toolUseId: 'wf',
      result: { text: 'Workflow launched in background.', truncated: false, bytes: 32 },
    }),
  ];

  it('says the phase it is in, in the list and in its view; never the label of an agent', async () => {
    const { session, emit } = await opened(launch());
    const wf = () => agentsView(session).find('w1') as AgentNode;
    // Before any progress: the planned phases, no marks, and it starts.
    expect(wf().phases.map((p) => [p.title, p.state])).toEqual(TITLES.map((title) => [title, 'unknown']));
    expect(nowText(nowLine(wf(), agentsView(session)), t)).toBe('Starting');
    // An older runtime's frame named the agent that changed last as its tool: never shown.
    emit([progress(rows({ Clean: [11, 1, 0] }), 'clean:12')]);
    expect(wf().lastTool).toBeNull();
    expect(nowText(nowLine(wf(), agentsView(session)), t)).toBe('Clean · phase 1 of 5');
    emit([progress(rows({ Clean: [12, 0, 0], Review: [0, 2, 1] }))]);
    const view = agentsView(session);
    expect(nowText(nowLine(wf(), view), t)).toBe('Review · phase 2 of 5');
    expect(wf().phases.map((p) => p.state)).toEqual(['done', 'running', 'pending', 'pending', 'pending']);
    // A frame without phases keeps the last ones.
    emit([
      ev('taskProgress', {
        taskId: 'w1',
        runId: 'wf_1',
        usage: { tokens: 15_000, toolUses: 50, durationMs: 31_000 },
      }),
    ]);
    expect(wf().phase).toMatchObject({ titles: ['Review'], from: 2, to: 2, total: 5 });
    expect(wf().tokens).toBe(15_000);
    // The list's row: the phase under its title, muted.
    const html = render(AgentList, { props: listProps(agentsView(session)) }).body;
    expect(textOf(html)).toContain('Strip documentation references from code comments Review · phase 2 of 5');
    expect(html).not.toContain('clean:12');
  });

  it('never takes its script for what it was asked', async () => {
    // 2.1.331's `task_started` of a workflow carries the whole script as its `prompt`.
    const started = launch().map((e) =>
      'value' in e.kind && e.kind.value === 'taskStarted'
        ? { ...e, payload: { ...(e.payload as Record<string, Value>), prompt: SCRIPT } }
        : e,
    );
    const { session } = await opened(started);
    expect((agentsView(session).find('w1') as AgentNode).prompt).toBeNull();
  });

  it('without phases says how many of its agents finished', async () => {
    // A script with neither meta phases nor phase() calls: its agents name no phase.
    const { session, emit } = await opened(launch(`export const meta = { name: 'strip-docs' }`));
    const wf = () => agentsView(session).find('w1') as AgentNode;
    expect(nowText(nowLine(wf(), agentsView(session)), t)).toBe('Starting');
    emit([
      progress(
        {
          phases: [],
          agents: { total: 8, queued: 2, running: 3, done: 2, failed: 0, stopped: 0, skipped: 1 },
        },
        'clean:6',
      ),
    ]);
    expect(wf().phases).toEqual([]);
    expect(wf().phase).toBeNull();
    expect(nowText(nowLine(wf(), agentsView(session)), t)).toBe('3/8 agents');
    const html = render(AgentList, { props: listProps(agentsView(session)) }).body;
    expect(textOf(html)).toContain('Strip documentation references from code comments 3/8 agents');
    expect(html).not.toContain('clean:6');
  });

  it('keeps its phases with its end: done up to the last that worked once it completed', async () => {
    const { session, emit } = await opened(launch());
    emit([
      progress(rows({ Clean: [12, 0, 0], Review: [3, 0, 0], Extract: [1, 0, 0], Verify: [0, 1, 0] })),
      ev('taskEnded', {
        taskId: 'w1',
        toolUseId: 'wf',
        status: 'completed',
        summary: 'Dynamic workflow "strip-docs" completed',
        usage: { tokens: 8_540_000, toolUses: 900, durationMs: 2_714_000 },
        kind: 'workflow',
        workflow: rows({ Clean: [12, 0, 0], Review: [3, 0, 0], Extract: [1, 0, 0], Verify: [0, 1, 0] }),
      }),
    ]);
    const view = agentsView(session);
    const wf = view.find('w1') as AgentNode;
    expect(view.finished.map((n) => n.key)).toEqual(['w1']);
    // Write had no agent: the run ended before it.
    expect(wf.phases.map((p) => p.state)).toEqual(['done', 'done', 'done', 'done', 'pending']);
    expect(wf.phases[0]?.durationMs).toBe(30_000);
    expect(wf.phase).toBeNull();
    // A reload has only the stored end: its phases are there.
    const again = await opened([
      ...launch(),
      ev('taskEnded', { taskId: 'w1', status: 'completed', summary: '' }),
    ]);
    expect((agentsView(again.session).find('w1') as AgentNode).phases.map((p) => p.state)).toEqual(
      Array(5).fill('done'),
    );
  });
});

describe('turns the CLI started say why on their work line (G13)', () => {
  it('names a finished task, a scheduled run, or that it went on by itself; not the user', async () => {
    const { session } = await opened();
    const says = (kind: string, runId: string | null = null) =>
      textOf(
        render(WorkLine, {
          props: { word: { origin: { kind, runId } }, open: false, opens: true, onToggle: () => {} },
        }).body,
      );
    // A task the chats know is named by it; this one ran in no chat the app holds.
    expect(session.parts.activity.tasks.get('a5c2')?.runId).toBe('r1');
    expect(says('task-notification', 'r-unknown')).toBe('Continued by itself');
    expect(says('scheduled-trigger')).toBe('Ran on schedule');
    expect(says('wakeup')).toBe('Ran on schedule');
    expect(says('cron')).toBe('Ran on schedule');
    expect(says('peer')).toBe('Continued by itself');
    const worked = render(WorkLine, {
      props: { word: 'worked', open: false, opens: false, onToggle: () => {} },
    });
    expect(textOf(worked.body)).toBe('Worked');
  });
});

describe('the timeline', () => {
  it('lists every subagent once, in the order they came', () => {
    const timeline = new ChatTimeline((run) => run());
    const apply = (batch: SessionEvent[]) =>
      timeline.apply(batch.map((e) => chatEvent(e)).filter((e): e is ChatEvent => e !== null));
    apply([
      ev('toolCallStarted', { toolUseId: 'a', name: 'Agent', kind: 'task', input: { description: 'A' } }),
      ev('subagentStarted', { toolUseId: 'a', agentType: 'Explore', description: 'A' }),
      inside('a', 'b', 'Agent', 'task', { description: 'B' }),
      ev('subagentStarted', { toolUseId: 'b', agentType: 'Explore', description: 'B' }),
    ]);
    expect(timeline.agents.map((s) => s.key)).toEqual(['a', 'b']);
  });
});
