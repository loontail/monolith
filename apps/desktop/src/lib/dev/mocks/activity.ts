// DEV ONLY. Background work in the dev mocks (docs/design/activity.md): a subagent launched
// in the background (`toolCallFinished.background`, `taskStarted`, the live set) that runs on
// after its turn ended, then ends with its task (`taskEnded`) and the CLI's
// task-notification turn (W2-13, CU-05); W2-10's controls (Stop on its block, the Esc and
// Stop confirm, the "finishing background work" refusal) and notes (a chat held open past
// its idle time, a chat closed to make room). W3-01a: the Activity view's scenarios
// (`act`, `act-turn`, `act-perf`, built in ./activityView.ts) and their controls. W3-01c:
// workflows, schedules and the checklist (`wf`, `wf-card`, built in ./workflowsView.ts).
// Paths use placeholders.

import type { Value } from '$lib/ipc/client';
import type { TaskOutputView } from '$lib/runtime/types';
import { fail, later, ok, type MockArea } from './registry';
import {
  moveToBackground,
  playActivity,
  playForeground,
  playMany,
  seedActivity,
  shellOutput,
  startProgress,
  stopTask as stopActivityTask,
} from './activityView';
import { refOutput, stopRefTask } from './reference';
import { stopRunTask } from './running';
import { p, Script } from './script';
import { checklistOn, playWorkflowCard, playWorkflows } from './workflowsView';
import type { MockSession } from './world';

const TYPE = 'Explore';
const DESCRIPTION = 'Map the session runtime';
const TASK_ID = 'a5c2e8f41b09d7a36';
const RUN_ID = 'run_7f2c91d0';
/** The Agent call of the seeded script (`Script` ids: `<script>-t<n>`, the call first). */
const CALL = 'm1-bg-t1';
const WAKEUP_AT = () => Date.now() + 9 * 60_000;

/** The CLI's live set with the background agent in it (or empty). */
const liveSet = (running: boolean): Record<string, Value> => ({
  tasks: running
    ? [
        {
          taskId: TASK_ID,
          runId: RUN_ID,
          taskType: 'local_agent',
          kind: 'agent',
          description: DESCRIPTION,
          subagentType: TYPE,
          parentTaskId: null,
        },
      ]
    : [],
  ambient: 0,
});

/** The agent's end: `task_updated`, `task_notification`, the smaller set. */
function endAgent(s: MockSession, status: 'completed' | 'stopped'): void {
  s.emit('taskUpdated', {
    taskId: TASK_ID,
    runId: RUN_ID,
    status: status === 'stopped' ? 'killed' : 'completed',
  });
  s.emit('taskEnded', {
    taskId: TASK_ID,
    toolUseId: CALL,
    runId: RUN_ID,
    status,
    summary: status === 'stopped' ? `Agent "${DESCRIPTION}" was stopped` : `Agent "${DESCRIPTION}" completed`,
    usage: { tokens: 18_400, toolUses: 6, durationMs: 41_000 },
  });
  s.emit('backgroundTasksChanged', liveSet(false));
}

export const activity: MockArea = {
  flags: {
    'bg-agent':
      'm1 ends with an agent running in the background; its task ends about 6 s after the chat opens',
    'bg-long': 'with bg-agent: the background agent never ends on its own (Stop on its block ends it)',
    'bg-turn': 'with bg-agent: a new turn runs in m1 when it opens, so Esc and Stop confirm what ends',
    'bg-held': 'with bg-agent: a wakeup is pending and the chat was held open past its idle time (the note)',
    'bg-evicted': 'm2 was closed to make room for another chat of its account (the note)',
    'bg-refusal': 'sends are refused: Claude Code is finishing background work (backgroundWork, with Stop)',
    act: 'W3-01a: m1 has a background agent and the agent it started (both report progress), a background dev server, a pending wakeup and a finished agent',
    'act-turn':
      'with act: a new turn runs `cargo test` in the foreground when m1 opens (the activity line; Run in background after 2 s)',
    'act-perf': 'm1 has 20 background tasks that report progress every 50 ms (the frame budget)',
    wf: 'W3-01c: m1 runs a workflow with planned phases in the background, has a cron and a wakeup scheduled and a checklist with ids; its account shows the checklist',
    'wf-card': 'with wf: a new turn in m1 asks to run a second workflow (the Workflow card); Ultracode is on',
    'wf-off':
      'with wf: the Work account has “Show Claude’s checklist” off (open m2: the hint in its Activity tab)',
  },
  init: (world) => {
    if (world.flags.has('wf') && !world.flags.has('wf-off')) checklistOn(world);
  },
  gate: (world) =>
    world.flags.has('bg-refusal')
      ? fail('backgroundWork', 'Claude Code is finishing background work in this chat; stop it to continue')
      : null,
  seed: (world) => {
    if (world.flags.has('act')) seedActivity(world.session(world.chat('m1')));
    if (world.flags.has('wf-card')) {
      const m1 = world.session(world.chat('m1'));
      m1.options = { ...m1.options, effort: 'high', ultracode: true };
    }
    if (!world.flags.has('bg-agent')) return;
    const s = new Script('m1-bg');
    s.user('Map the session runtime in the background while I look at the PR.');
    s.status('working', 30);
    s.subagent(
      TYPE,
      DESCRIPTION,
      (parent) => {
        s.tool(
          'Glob',
          'search',
          { pattern: 'crates/**/structured/*.rs' },
          'crates\\monolith-adapter-claude\\src\\structured\\mod.rs\ncrates\\monolith-adapter-claude\\src\\structured\\lifecycle.rs',
          { parent },
        );
      },
      null,
      { prompt: 'List the files of the session runtime and what each one does' },
    );
    s.add(
      'taskStarted',
      {
        taskId: TASK_ID,
        runId: RUN_ID,
        toolUseId: CALL,
        rootToolUseId: CALL,
        parentTaskId: null,
        depth: 1,
        taskType: 'local_agent',
        kind: 'agent',
        subagentType: TYPE,
        description: DESCRIPTION,
        background: true,
        ambient: false,
      },
      60,
    );
    s.add('backgroundTasksChanged', liveSet(true), 20);
    s.add(
      'toolCallFinished',
      {
        toolUseId: CALL,
        result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
        background: { status: 'async_launched', taskId: TASK_ID },
      },
      240,
    );
    s.add(
      'subagentBackgrounded',
      { toolUseId: CALL, taskId: TASK_ID, via: 'launch', status: 'async_launched' },
      10,
    );
    s.text(
      'An Explore agent maps the session runtime in the background. I will sum it up when it reports back.',
    );
    s.turn(4_800, 620, 180, 41_000, 0.02);
    s.status('idle');
    if (world.flags.has('bg-held')) {
      // A wakeup Claude scheduled, and the idle ceiling held by it (no write; one note).
      const at = WAKEUP_AT();
      s.add(
        'scheduleChanged',
        {
          jobs: [
            {
              id: 'wakeup:m1-bg-w',
              source: 'wakeup',
              toolUseId: 'm1-bg-w',
              humanSchedule: null,
              recurring: false,
              durable: null,
              nextFireAt: at,
              expiresAt: at + 300_000,
            },
          ],
          reason: 'scheduled',
        },
        400,
      );
      s.add('idleCeilingHeld', { reasons: ['schedule', 'background'], until: at + 300_000 }, 900);
    }
    world.session(world.chat('m1')).record(s);
  },
  afterAttach: (world, s) => {
    if (world.flags.has('bg-evicted') && s.chat.id === 'm2' && s.handlers.length === 1) {
      // Another chat of the account needed the room: this idle one was closed (BT-10).
      const e = new Script('m2-evicted');
      e.add(
        'chatEvicted',
        {
          forSessionId: 'm1',
          forTitle: 'Fix the flaky reconnect test',
          message:
            'Closed to make room for “Fix the flaky reconnect test”. Approvals you gave in this chat will be asked again.',
        },
        600,
      );
      e.add('processExited', { exitCode: 0, stopRequested: true }, 200);
      e.status('exited', 10);
      s.play(e);
    }
    if (world.flags.has('wf-off') && s.chat.id === 'm2' && s.handlers.length === 1)
      s.play(
        new Script('m2-wf-off').add('processStarted', { perTaskStopAffordance: true, checklist: false }, 10),
      );
    if (world.flags.has('wf') && s.chat.id === 'm1' && s.handlers.length === 1) {
      playWorkflows(world, s);
      if (!world.flags.has('act')) startProgress(world, s, 1_200);
      if (world.flags.has('wf-card')) playWorkflowCard(s);
    }
    if (
      (world.flags.has('act') || world.flags.has('act-perf')) &&
      s.chat.id === 'm1' &&
      s.handlers.length === 1
    ) {
      if (world.flags.has('act')) playActivity(world, s);
      if (world.flags.has('act-perf')) playMany(world, s);
      startProgress(world, s, world.flags.has('act-perf') ? 50 : 1_200);
      if (world.flags.has('act-turn')) playForeground(s);
    }
    if (!world.flags.has('bg-agent') || s.chat.id !== 'm1' || s.handlers.length !== 1) return;
    if (world.flags.has('bg-turn')) {
      // A new turn while the agent runs: Esc now asks first (W2-10).
      const turn = new Script('m1-bg-turn');
      turn.user('Also check whether the reconnect test is flaky.', [], 300);
      turn.status('working', 20);
      turn.thinkingLive('', 60_000, 9_000);
      s.play(turn);
    }
    if (world.flags.has('bg-long')) return;
    // The agent works on with no message from the user, then its task ends.
    const end = new Script('m1-bg-end');
    end.add(
      'toolCallStarted',
      {
        toolUseId: 'm1-bg-end-t1',
        name: 'Read',
        kind: 'read',
        input: { file_path: p('crates/monolith-adapter-claude/src/structured/lifecycle.rs') },
        parentToolUseId: CALL,
      },
      2_400,
    );
    end.add(
      'toolCallFinished',
      {
        toolUseId: 'm1-bg-end-t1',
        result: { text: '//! The lifecycle of a chat process.', truncated: false, bytes: 37 },
        durationMs: 300,
      },
      300,
    );
    end.add(
      'taskEnded',
      {
        taskId: TASK_ID,
        toolUseId: CALL,
        runId: RUN_ID,
        status: 'completed',
        summary: `Agent "${DESCRIPTION}" completed`,
        usage: { tokens: 18_400, toolUses: 6, durationMs: 41_000 },
      },
      3_200,
    );
    end.add('backgroundTasksChanged', liveSet(false), 20);
    end.status('working', 20);
    end.text(
      'The agent finished: the session runtime lives in `structured/` (the process and its lifecycle) and `stream/` (the protocol mapping).',
      { stream: true },
    );
    end.turn(2_900, 540, 120, 42_000, 0.01);
    end.status('idle');
    s.play(end);
  },
  runtime: (world) => ({
    sessions: {
      // Stop on a background task: it ends `stopped` (the CLI's notification), no turn.
      stopTask: async (sessionId, taskId) => {
        const s = world.sessions.get(sessionId);
        if (s?.running && stopActivityTask(world, s, taskId)) return ok(null);
        // W3-01b: mr1's tasks (mocks/running.ts).
        if (s?.running && stopRunTask(world, s, taskId)) return ok(null);
        // The world of the picture (mocks/reference.ts).
        if (s?.running && stopRefTask(world, s, taskId)) return ok(null);
        if (!s?.running || taskId !== TASK_ID || !world.flags.has('bg-agent'))
          return fail('unknownTask', 'no running task has that id');
        later(350, () => endAgent(s, 'stopped'));
        return ok(null);
      },
      background: async (sessionId, toolUseId) => {
        const s = world.sessions.get(sessionId);
        if (s?.running && toolUseId && moveToBackground(world, s, toolUseId))
          return ok({ backgrounded: [toolUseId] });
        return fail('noTurnRunning', 'nothing runs in the foreground');
      },
      taskOutput: async (_sessionId, taskId) => {
        const ref = refOutput(world, taskId);
        if (ref) return ok(ref);
        const view = shellOutput(world, taskId);
        if (view && (world.flags.has('act') || world.flags.has('act-perf'))) return ok(view);
        return taskId === 'bash_1'
          ? ok<TaskOutputView>({
              text: '> dev\n> vite --port 5173\n\n  VITE ready in 312 ms\n  ➜  Local: http://localhost:5173/\n',
              totalBytes: 92,
              truncated: false,
              source: 'file',
              cached: false,
            })
          : fail('unknownTask', 'no task has that id');
      },
    },
  }),
};
