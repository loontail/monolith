// DEV ONLY. The Activity view in the dev mocks, used by the `activity` area
// (mocks/activity.ts), which owns the flags and the runtime methods: m1 with a background
// Explore agent and the agent it started, a background dev server whose output grows, a
// scheduled wakeup and a finished agent (`act`); a live turn that runs `cargo test` in the
// foreground (`act-turn`, "Run in background" after 2 s); twenty tasks that report progress
// for the frame budget (`act-perf`). Stop on any of them ends it as the CLI does
// (`task_updated killed`, `task_notification stopped`, the smaller set). Paths use
// placeholders.

import type { Value } from '$lib/ipc/client';
import type { TaskOutputView } from '$lib/runtime/types';
import { later } from './registry';
import { backgroundLaunch, Script } from './script';
import type { MockSession, MockWorld } from './world';

const AGENT = 'a7d03c9e5f21b8640';
const CHILD = 'b19f6e2d07c4a5381';
const SHELL = 'bash_1';
const DONE = 'c42e8b1f9d0a6e573';
const MOVED = 'bash_2';
const WAKEUP_IN = 9 * 60_000;

export interface Row {
  taskId: string;
  kind: string;
  taskType: string;
  description: string;
  subagentType: string | null;
  parentTaskId: string | null;
  /** The call that started it (a task's end names it). */
  call?: string;
  /** A workflow's phases after its n-th progress (its progress names no tool). */
  phases?: (n: number) => Value;
}

/** What runs in a world's m1 (the live set), and the progress of each agent. */
interface Live {
  rows: Row[];
  uses: Map<string, number>;
  output: number;
  timer: ReturnType<typeof setInterval> | null;
}
const live = new WeakMap<MockWorld, Live>();

function state(world: MockWorld): Live {
  let l = live.get(world);
  if (!l) {
    l = { rows: [], uses: new Map(), output: 0, timer: null };
    live.set(world, l);
  }
  return l;
}

/** The live set as the CLI reports it: the rows without the call each started from (Monolith's own). */
const set = (rows: Row[]): Record<string, Value> => ({
  tasks: rows.map((r) => {
    const row: Record<string, unknown> = { ...r };
    delete row.call;
    return row as unknown as Value;
  }),
  ambient: 0,
});

function started(s: Script, row: Row, call: string, depth: number): void {
  row.call = call;
  s.add(
    'taskStarted',
    {
      taskId: row.taskId,
      runId: `run_${row.taskId.slice(0, 6)}`,
      toolUseId: call,
      rootToolUseId: call,
      parentTaskId: row.parentTaskId,
      depth,
      taskType: row.taskType,
      kind: row.kind,
      subagentType: row.subagentType,
      description: row.description,
      background: true,
      ambient: false,
    },
    40,
  );
}

/** A task another scene started joins the live set, so its Stop ends it (`wf`). */
export function track(world: MockWorld, row: Row): void {
  const l = state(world);
  l.rows = [...l.rows.filter((r) => r.taskId !== row.taskId), row];
}

/** The `act` history of m1: an agent that finished earlier. */
export function seedActivity(m1: MockSession): void {
  const s = new Script('m1-act-done');
  // An earlier agent that finished (the Finished section).
  s.user('Find where the PTY code lives.');
  s.status('working', 30);
  const done = s.subagent('Explore', 'Find the PTY code', () => {}, null);
  started(
    s,
    {
      taskId: DONE,
      kind: 'agent',
      taskType: 'local_agent',
      description: 'Find the PTY code',
      subagentType: 'Explore',
      parentTaskId: null,
    },
    done,
    1,
  );
  s.add('toolCallFinished', {
    toolUseId: done,
    result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
    background: { status: 'async_launched', taskId: DONE },
  });
  s.add('subagentBackgrounded', { toolUseId: done, taskId: DONE, via: 'launch' }, 10);
  s.add(
    'taskEnded',
    {
      taskId: DONE,
      toolUseId: done,
      status: 'completed',
      summary: 'Agent "Find the PTY code" completed',
      usage: { tokens: 18_400, toolUses: 12, durationMs: 48_000 },
    },
    2_000,
  );
  s.text('The PTY code lives in `crates/monolith-pty`.');
  s.turn(3_100, 420, 90, 12_000, 0.01);
  s.status('idle');
  m1.record(s);
}

/**
 * The `act` work that still runs, played when m1 opens (so its times are now): an Explore
 * agent in the background, the agent it started, a dev server and a wakeup.
 */
export function playActivity(world: MockWorld, m1: MockSession): void {
  const l = state(world);
  const s = new Script('m1-act');
  s.user('Map the session runtime in the background, start the dev server, and check back in ten minutes.');
  s.status('working', 30);
  const agent: Row = {
    taskId: AGENT,
    kind: 'agent',
    taskType: 'local_agent',
    description: 'Map the session runtime',
    subagentType: 'Explore',
    parentTaskId: null,
  };
  const call = s.subagent(
    'Explore',
    agent.description,
    (parent) => {
      s.tool(
        'Glob',
        'search',
        { pattern: 'crates/**/structured/*.rs' },
        'crates\\monolith-adapter-claude\\src\\structured\\mod.rs',
        { parent },
      );
      s.add(
        'toolCallStarted',
        {
          toolUseId: 'm1-act-child',
          name: 'Task',
          kind: 'task',
          input: { subagent_type: 'Explore', description: 'Read the manifests' },
          parentToolUseId: parent,
        },
        80,
      );
      s.add(
        'subagentStarted',
        { toolUseId: 'm1-act-child', agentType: 'Explore', description: 'Read the manifests' },
        20,
      );
    },
    null,
    { prompt: 'List the files of the session runtime and what each one does' },
  );
  started(s, agent, call, 1);
  const child: Row = {
    taskId: CHILD,
    kind: 'agent',
    taskType: 'local_agent',
    description: 'Read the manifests',
    subagentType: 'Explore',
    parentTaskId: AGENT,
  };
  started(s, child, 'm1-act-child', 2);
  s.add('toolCallFinished', {
    toolUseId: call,
    result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
    background: { status: 'async_launched', taskId: AGENT },
  });
  s.add('subagentBackgrounded', { toolUseId: call, taskId: AGENT, via: 'launch' }, 10);
  const shell: Row = {
    taskId: SHELL,
    kind: 'shell',
    taskType: 'local_bash',
    // The CLI names the task by its call's description.
    description: 'Start the dev server',
    subagentType: null,
    parentTaskId: null,
  };
  const dev = s.tool(
    'Bash',
    'bash',
    { command: 'npm run dev', description: 'Start the dev server', run_in_background: true },
    backgroundLaunch(SHELL),
  );
  started(s, shell, dev, 0);
  const wake = s.tool(
    'ScheduleWakeup',
    'schedule',
    { delaySeconds: 600, reason: 'the build is still running' },
    'Scheduled.',
  );
  const at = Date.now() + WAKEUP_IN;
  s.add(
    'scheduleChanged',
    {
      jobs: [
        {
          id: `wakeup:${wake}`,
          source: 'wakeup',
          toolUseId: wake,
          humanSchedule: null,
          recurring: false,
          durable: null,
          nextFireAt: at,
          expiresAt: at + 300_000,
        },
      ],
      reason: 'scheduled',
    },
    20,
  );
  l.rows = [agent, child, shell];
  l.uses.set(AGENT, 3).set(CHILD, 1);
  s.add('backgroundTasksChanged', set(l.rows), 20);
  s.text(
    'The Explore agent maps the session runtime in the background and the dev server runs. I will check back in ten minutes.',
  );
  s.turn(4_800, 620, 180, 41_000, 0.02);
  s.status('idle');
  m1.play(s, 0.05);
}

/** Twenty background tasks (the `act-perf` work of m1, played when it opens). */
export function playMany(world: MockWorld, m1: MockSession): void {
  const l = state(world);
  const s = new Script('m1-many');
  s.user('Run the whole audit in parallel.');
  s.status('working', 30);
  l.rows = [];
  for (let i = 0; i < 20; i++) {
    const shell = i % 5 === 4;
    const row: Row = {
      taskId: shell ? `bash_${i}` : `a${String(i).padStart(2, '0')}e8f41b09d7a36`,
      kind: shell ? 'shell' : 'agent',
      taskType: shell ? 'local_bash' : 'local_agent',
      description: shell ? `cargo test -p crate-${i}` : `Audit area ${i + 1}`,
      subagentType: shell ? null : 'general-purpose',
      parentTaskId: !shell && i % 3 === 2 ? `a${String(i - 1).padStart(2, '0')}e8f41b09d7a36` : null,
    };
    started(s, row, `m1-many-c${i}`, row.parentTaskId ? 2 : 1);
    l.rows.push(row);
    if (!shell) l.uses.set(row.taskId, 1);
  }
  s.add('backgroundTasksChanged', set(l.rows), 20);
  s.turn(2_000, 300, 60, 20_000, 0.01);
  s.status('idle');
  m1.play(s, 0.05);
}

/** The running agents report progress (transient frames), `every` ms, until they end. */
export function startProgress(world: MockWorld, s: MockSession, every: number): void {
  const l = state(world);
  if (l.timer) clearInterval(l.timer);
  const tools = ['Read', 'Grep', 'Glob', 'Read', 'Bash'];
  l.timer = setInterval(() => {
    if (!s.running || l.rows.length === 0) return;
    for (const row of l.rows) {
      if (row.kind !== 'agent' && row.kind !== 'workflow') continue;
      const n = (l.uses.get(row.taskId) ?? 0) + 1;
      l.uses.set(row.taskId, n);
      s.emit(
        'taskProgress',
        {
          taskId: row.taskId,
          runId: `run_${row.taskId.slice(0, 6)}`,
          usage: { tokens: 2_400 * n, toolUses: n, durationMs: n * every },
          ...(row.phases
            ? { lastTool: null, workflow: row.phases(n) }
            : { lastTool: tools[n % tools.length] ?? 'Read' }),
          summary: null,
        },
        { transient: true },
      );
    }
  }, every);
}

/** The `act-turn` live turn: `cargo test` runs in the foreground. */
export function playForeground(s: MockSession): void {
  const turn = new Script('m1-act-turn');
  turn.user('Run the adapter tests while the agents work.', [], 600);
  turn.status('working', 20);
  turn.thinkingLive('', 1_600, 900);
  turn.tool('Bash', 'bash', { command: 'cargo test -p monolith-adapter-claude' }, null);
  s.play(turn);
}

/** Stop on one of the world's tasks: its children first, as the CLI ends them. */
export function stopTask(world: MockWorld, s: MockSession, taskId: string): boolean {
  const l = state(world);
  const row = l.rows.find((r) => r.taskId === taskId);
  if (!row) return false;
  const ending = [taskId, ...l.rows.filter((r) => r.parentTaskId === taskId).map((r) => r.taskId)].reverse();
  later(350, () => {
    for (const id of ending) {
      const uses = l.uses.get(id) ?? 0;
      s.emit('taskUpdated', { taskId: id, status: 'killed' });
      s.emit('taskEnded', {
        taskId: id,
        toolUseId: l.rows.find((r) => r.taskId === id)?.call ?? null,
        status: 'stopped',
        summary: `${id === taskId ? row.description : 'A child task'} was stopped`,
        usage: uses > 0 ? { tokens: 2_400 * uses, toolUses: uses, durationMs: uses * 1200 } : null,
      });
    }
    l.rows = l.rows.filter((r) => !ending.includes(r.taskId));
    s.emit('backgroundTasksChanged', set(l.rows));
  });
  return true;
}

/** "Run in background" on the foreground `cargo test` (Ctrl+B): it becomes a task. */
export function moveToBackground(world: MockWorld, s: MockSession, toolUseId: string): boolean {
  if (toolUseId !== 'm1-act-turn-t1') return false;
  const l = state(world);
  const row: Row = {
    taskId: MOVED,
    kind: 'shell',
    taskType: 'local_bash',
    description: 'cargo test -p monolith-adapter-claude',
    subagentType: null,
    parentTaskId: null,
  };
  later(200, () => {
    s.emit('taskStarted', {
      taskId: MOVED,
      toolUseId,
      rootToolUseId: toolUseId,
      depth: 0,
      taskType: row.taskType,
      kind: row.kind,
      description: row.description,
      background: true,
      ambient: false,
    });
    s.emit('toolCallFinished', {
      toolUseId,
      result: { text: `Command was moved to the background with ID: ${MOVED}`, truncated: false, bytes: 48 },
      durationMs: 3_000,
    });
    l.rows = [...l.rows, row];
    s.emit('backgroundTasksChanged', set(l.rows));
    s.stopPlaying();
    const rest = new Script('m1-act-moved');
    rest.text('The tests run in the background now; I will report when they finish.', { stream: true });
    rest.turn(5_200, 380, 60, 22_000, 0.01);
    rest.status('idle');
    s.play(rest);
  });
  return true;
}

/** The dev server's output: a line more on every read (the passive tail of its file). */
export function shellOutput(world: MockWorld, taskId: string): TaskOutputView | null {
  if (taskId !== SHELL && taskId !== MOVED && !taskId.startsWith('bash_')) return null;
  const l = state(world);
  l.output += 1;
  const lines =
    taskId === SHELL
      ? [
          '> monolith-desktop@0.1.0 dev',
          '> vite --port 5173',
          '',
          '  VITE v8.0.16  ready in 312 ms',
          '',
          '  ➜  Local:   http://localhost:5173/',
          ...Array.from({ length: l.output }, (_, i) => `  hmr update /src/lib/chat/view.ts (x${i + 1})`),
        ]
      : ['running 214 tests', ...Array.from({ length: l.output * 7 }, (_, i) => `test t${i} ... ok`)];
  const text = `${lines.join('\n')}\n`;
  return { text, totalBytes: text.length, truncated: false, source: 'file', cached: false };
}
