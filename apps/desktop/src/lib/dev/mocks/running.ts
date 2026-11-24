// DEV ONLY. W3-01b (docs/design/activity.md "Aggregates (W3-01b)"): background work in a
// chat of the second project, beside m1's in the first (`act`), so the sidebar rows, the
// project sums, the chat tab and the title bar's popover have two chats of two projects to
// count. `run`: mr1 in loontail-launcher ran a background Explore agent and a dev server
// and scheduled a cron; its turn is over, so its tab reads "Background". `attach:mr1`
// (index.ts) attaches its events as a chat this run opened earlier does. Stop on its tasks
// ends them as the CLI does (`task_updated killed`, `task_notification stopped`, the
// smaller set). Paths use placeholders.

import type { Value } from '$lib/ipc/client';
import { later, type MockArea } from './registry';
import { Script } from './script';
import { PROJECTS, type MockChat } from './sidebar';
import type { MockSession, MockWorld } from './world';

export const RUN_CHAT = 'mr1';
const AGENT = 'a3f81c0e7d2b49561';
const SHELL = 'bash_r1';
const CRON = 'cron:7c1d2e3f';

interface Row {
  taskId: string;
  runId: string;
  kind: string;
  taskType: string;
  description: string;
  subagentType: string | null;
  parentTaskId: string | null;
  call: string;
}

/** What still runs in mr1 per world (its live set). */
const live = new WeakMap<MockWorld, Row[]>();
const setOf = (rows: readonly Row[]): Record<string, Value> => ({
  tasks: rows.map(
    (r) =>
      ({
        taskId: r.taskId,
        runId: r.runId,
        kind: r.kind,
        taskType: r.taskType,
        description: r.description,
        subagentType: r.subagentType,
        parentTaskId: r.parentTaskId,
      }) as unknown as Value,
  ),
  ambient: 0,
});

const CHAT: MockChat = {
  id: RUN_CHAT,
  projectId: 'mockp2',
  profileId: 'mockhome',
  title: 'Port the tray menu to the new launcher',
  status: { state: 'idle' },
  minutesAgo: 1,
};

function seed(world: MockWorld): void {
  const s = world.session(world.chat(RUN_CHAT));
  s.running = true;
  // Its history ends about a minute ago (the tasks' elapsed times start there).
  s.lastTs = world.now - 75_000;
  s.record(
    new Script(`${RUN_CHAT}-init`).add('processStarted', { pid: 4343, perTaskStopAffordance: true }, 0).add(
      'vendorSessionStarted',
      {
        vendorSessionId: `vendor-${RUN_CHAT}`,
        model: 'claude-opus-5-5',
        permissionMode: 'default',
        cwd: PROJECTS.find((p) => p.id === CHAT.projectId)?.path ?? '',
        tools: ['Read', 'Edit', 'Bash', 'Grep', 'Glob', 'Task', 'CronCreate'],
        slashCommands: ['compact', 'context'],
        mcpServers: [],
        apiKeySource: 'none',
      },
      200,
    ),
  );
  const h = new Script(`${RUN_CHAT}-bg`);
  h.user('Map the tray code in the background, start the dev server and check the build every 10 minutes.');
  h.status('working', 30);
  const call = h.subagent('Explore', 'Map the tray menu code', () => {}, null, {
    prompt: 'Find the tray menu code and list what each file does',
  });
  const agent: Row = {
    taskId: AGENT,
    runId: 'run_a3f81c',
    kind: 'agent',
    taskType: 'local_agent',
    description: 'Map the tray menu code',
    subagentType: 'Explore',
    parentTaskId: null,
    call,
  };
  const started = (row: Row, depth: number) =>
    h.add('taskStarted', {
      taskId: row.taskId,
      runId: row.runId,
      toolUseId: row.call,
      rootToolUseId: row.call,
      parentTaskId: row.parentTaskId,
      depth,
      taskType: row.taskType,
      kind: row.kind,
      subagentType: row.subagentType,
      description: row.description,
      background: true,
      ambient: false,
    });
  started(agent, 1);
  h.add('toolCallFinished', {
    toolUseId: call,
    result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
    background: { status: 'async_launched', taskId: AGENT },
  });
  h.add('subagentBackgrounded', { toolUseId: call, taskId: AGENT, via: 'launch' }, 10);
  const dev = h.tool(
    'Bash',
    'bash',
    { command: 'pnpm dev', description: 'Start the dev server', run_in_background: true },
    `Command running in background with ID: ${SHELL}`,
  );
  const shell: Row = {
    taskId: SHELL,
    runId: 'run_bashr1',
    kind: 'shell',
    taskType: 'local_bash',
    description: 'pnpm dev',
    subagentType: null,
    parentTaskId: null,
    call: dev,
  };
  started(shell, 0);
  const cron = h.tool(
    'CronCreate',
    'schedule',
    { cron: '*/10 * * * *', prompt: 'Check whether the launcher build is green', recurring: true },
    'Scheduled recurring job 7c1d2e3f (every 10 minutes).',
  );
  const now = Date.now();
  h.add('scheduleChanged', {
    jobs: [
      {
        id: CRON,
        source: 'cron',
        toolUseId: cron,
        humanSchedule: 'every 10 minutes',
        recurring: true,
        durable: false,
        nextFireAt: now + 7 * 60_000,
        expiresAt: now + 30 * 24 * 3_600_000,
      },
    ],
    reason: 'scheduled',
  });
  const rows = [agent, shell];
  live.set(world, rows);
  h.add('backgroundTasksChanged', setOf(rows), 20);
  h.text(
    'The Explore agent maps the tray code and the dev server runs. The build is checked every 10 minutes.',
  );
  h.turn(3_900, 540, 150, 38_000, 0.02);
  h.status('idle');
  s.record(h);
}

/** Stop on one of mr1's tasks: it ends `stopped` and leaves the set. False: not mr1's. */
export function stopRunTask(world: MockWorld, s: MockSession, taskId: string): boolean {
  if (s.chat.id !== RUN_CHAT) return false;
  const rows = live.get(world) ?? [];
  const row = rows.find((r) => r.taskId === taskId);
  if (!row) return false;
  later(350, () => {
    s.emit('taskUpdated', { taskId, runId: row.runId, status: 'killed' });
    s.emit('taskEnded', {
      taskId,
      toolUseId: row.call,
      runId: row.runId,
      status: 'stopped',
      summary: `${row.description} was stopped`,
      usage: null,
    });
    const left = rows.filter((r) => r.taskId !== taskId);
    live.set(world, left);
    s.emit('backgroundTasksChanged', setOf(left));
  });
  return true;
}

export const running: MockArea = {
  flags: {
    run: 'W3-01b: mr1 (loontail-launcher) has a background agent, a dev server and a cron after its turn; add attach:mr1 to attach it, and act for m1’s work in monolith',
  },
  init: (world) => {
    if (world.flags.has('run') && !world.flags.has('empty')) world.chats = [{ ...CHAT }, ...world.chats];
  },
  seed: (world) => {
    if (world.flags.has('run')) seed(world);
  },
  afterAttach: (world, s) => {
    if (!world.flags.has('run') || s.chat.id !== RUN_CHAT || s.handlers.length !== 1) return;
    // The agent reports progress while it runs (transient frames, the CLI's pace).
    let uses = 2;
    const timer = setInterval(() => {
      if (!s.running || !(live.get(world) ?? []).some((r) => r.taskId === AGENT)) {
        clearInterval(timer);
        return;
      }
      uses += 1;
      s.emit(
        'taskProgress',
        {
          taskId: AGENT,
          runId: 'run_a3f81c',
          usage: { tokens: 1_900 * uses, toolUses: uses, durationMs: uses * 1_500 },
          lastTool: uses % 2 === 0 ? 'Grep' : 'Read',
          summary: null,
        },
        { transient: true },
      );
    }, 1_500);
  },
};
