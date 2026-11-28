// DEV ONLY. The workflow scenes in the dev mocks, used by the `activity` area (mocks/activity.ts),
// which owns the flags and the runtime methods:
// - `wf`: m1 runs the workflow `audit-routes` in the background (its card was answered
//   earlier) with three planned phases and live progress (Discover, then six Audit agents three at
//   a time, then Verify), has a session cron every 5 minutes and a wakeup pending, and Claude's
//   checklist from the task tools (ids #1-#4) half done;
// - `wf-card`: with `wf`, a new turn in m1 asks to run a second workflow (the Workflow card:
//   name, phases, the usage caution, Once / Always / Deny), and Ultracode is on for m1.
// Stop on the workflow ends it as the CLI does.

import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';
import { track } from './activityView';
import { Script } from './script';
import type { MockSession, MockWorld } from './world';

const WORKFLOW = 'wf7e21c0a9d43b58e';
const RUN = 'wf_3c9a71e05b2d';
const FIVE_MIN = 5 * 60_000;
const DAY = 24 * 60 * 60_000;

export const AUDIT_SCRIPT = `export const meta = {
  name: 'audit-routes',
  description: 'Audit every route handler for missing auth checks',
  phases: ['Discover', 'Audit', 'Verify'],
}

phase('Discover')
const found = await agent('List every route file under src/routes/.', {
  schema: { type: 'object', required: ['files'], properties: { files: { type: 'array', items: { type: 'string' } } } },
})

phase('Audit')
const audits = await pipeline(found.files, (file) =>
  agent(\`Audit \${file} for missing authentication checks.\`, { label: file }),
)

phase('Verify')
return await agent('Check each finding against the tests and drop the false ones.', { input: audits })
`;

const DOCS_SCRIPT = `export const meta = {
  name: 'docs-sweep',
  description: 'Update the docs for every changed public API',
  phases: [{ title: 'Find changes' }, { title: 'Draft' }, { title: 'Review' }, { title: 'Apply' }],
}

phase('Find changes')
const changed = await agent('List the public APIs changed since main.')
phase('Draft')
const drafts = await parallel(changed.items.map((api) => () => agent(\`Draft the docs for \${api}.\`)))
phase('Review')
const reviewed = await agent('Review the drafts for accuracy.', { input: drafts })
phase('Apply')
return await agent('Apply the reviewed drafts.', { input: reviewed })
`;

const CHECKLIST: [string, string, 'pending' | 'in_progress' | 'completed'][] = [
  ['List the route handlers', 'Listing the route handlers', 'completed'],
  ['Run the audit workflow', 'Running the audit workflow', 'in_progress'],
  ['Fix the missing checks', 'Fixing the missing checks', 'pending'],
  ['Add a regression test', 'Adding a regression test', 'pending'],
];

/** What else a mock phase has: agents that failed (why), and its agents' labels in the order they started. */
export interface MockPhaseMore {
  failed?: number;
  error?: string;
  labels?: readonly string[];
}

/** A mock phase: its title, its agents [done, running, queued], and what else it has. */
export type MockPhase = readonly [string, number, number, number, MockPhaseMore?];

/**
 * A workflow's phases as the adapter counts its rows, with the agents it names under each: those
 * that finished, failed, run and wait, in that order, labelled as `labels` says (else `<phase>:<n>`).
 * The phases start `step` apart from `start`.
 */
export function workflowRows(phases: readonly MockPhase[], start: number, step = 40_000): Value {
  const all = { total: 0, queued: 0, running: 0, done: 0, failed: 0, stopped: 0, skipped: 0 };
  let index = 0;
  const rows = phases.map(([title, done, running, queued, more = {}], i) => {
    const failed = more.failed ?? 0;
    const total = done + failed + running + queued;
    all.total += total;
    all.done += done;
    all.failed += failed;
    all.running += running;
    all.queued += queued;
    const at = start + i * step;
    const states = [
      ...Array<string>(done).fill('done'),
      ...Array<string>(failed).fill('failed'),
      ...Array<string>(running).fill('running'),
      ...Array<string>(queued).fill('queued'),
    ];
    const listed = states.map((state, n) => {
      index += 1;
      const row: Record<string, Value> = {
        index,
        label: more.labels?.[n] ?? `${title.split(' ')[0]?.toLowerCase()}:${n + 1}`,
        state,
      };
      if (state !== 'queued') {
        row.startedAt = at + n * 1_500;
        row.tokens = state === 'running' ? 41_000 + n * 7_300 : 18_000 + n * 2_100;
      }
      if (state === 'done' || state === 'failed') row.durationMs = 24_000 + n * 1_200;
      if (state === 'failed') row.error = more.error ?? 'The agent stopped with an error';
      return row;
    });
    return {
      index: i + 1,
      title,
      child: false,
      agents: { total, queued, running, done, failed, stopped: 0, skipped: 0 },
      tokens: done * 18_000 + failed * 21_000 + running * 6_000,
      startedAt: done + failed + running > 0 ? at : null,
      endedAt: done + failed > 0 && running + queued === 0 ? at + 38_000 : null,
      listed,
    };
  });
  return { phases: rows, agents: all };
}

/** `audit-routes` after its n-th progress: Discover, six audits three at a time, then Verify. */
function auditPhases(started: number): (n: number) => Value {
  // [done, running, queued] of Discover, Audit and Verify.
  const steps: [number, number, number][][] = [
    [
      [0, 1, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    [
      [1, 0, 0],
      [0, 3, 3],
      [0, 0, 0],
    ],
    [
      [1, 0, 0],
      [3, 3, 0],
      [0, 0, 0],
    ],
    [
      [1, 0, 0],
      [6, 0, 0],
      [0, 1, 0],
    ],
  ];
  const names = ['Discover', 'Audit', 'Verify'];
  return (n) => {
    const step = steps[Math.min(Math.max(n, 1), steps.length) - 1] ?? [];
    return workflowRows(
      names.map((title, i): MockPhase => {
        const [done, running, queued] = step[i] ?? [0, 0, 0];
        return [title, done, running, queued];
      }),
      started,
    );
  };
}

const todos = (statuses: ('pending' | 'in_progress' | 'completed')[]): Value =>
  CHECKLIST.map(([content, activeForm], i) => ({
    id: String(i + 1),
    content,
    activeForm,
    status: statuses[i] ?? 'pending',
  }));

/** The `wf` work, played when m1 opens (so its times are now). */
export function playWorkflows(world: MockWorld, m1: MockSession): void {
  const s = new Script('m1-wf');
  s.add('processStarted', { perTaskStopAffordance: true, checklist: true }, 10);
  s.user(
    'Audit every route for missing auth checks with a workflow, keep a checklist, and check the deploy every 5 minutes.',
  );
  s.status('working', 30);
  // Claude's checklist from the task tools: ids from TaskCreate.
  CHECKLIST.forEach(([subject, activeForm], i) => {
    s.tool(
      'TaskCreate',
      'checklist',
      { subject, activeForm },
      `Task #${i + 1} created successfully: ${subject}`,
    );
  });
  s.add(
    'taskListChanged',
    { todos: todos(['pending', 'pending', 'pending', 'pending']), toolUseId: 'm1-wf-t4', source: 'tasks' },
    10,
  );
  s.tool('TaskUpdate', 'checklist', { taskId: '1', status: 'completed' }, 'Updated task #1 status');
  s.add(
    'taskListChanged',
    { todos: todos(['completed', 'pending', 'pending', 'pending']), toolUseId: 'm1-wf-t5', source: 'tasks' },
    10,
  );
  // The workflow: its card was answered (Allow once), then it launched in the background.
  const call = s.tool('Workflow', 'workflow', { script: AUDIT_SCRIPT }, null);
  s.add(
    'taskStarted',
    {
      taskId: WORKFLOW,
      runId: RUN,
      toolUseId: call,
      rootToolUseId: call,
      parentTaskId: null,
      depth: 0,
      taskType: 'local_workflow',
      kind: 'workflow',
      workflowName: 'audit-routes',
      subagentType: null,
      description: 'Audit every route handler for missing auth checks',
      background: true,
      ambient: false,
    },
    300,
  );
  s.add(
    'backgroundTasksChanged',
    {
      tasks: [
        {
          taskId: WORKFLOW,
          runId: RUN,
          taskType: 'local_workflow',
          kind: 'workflow',
          description: 'Audit every route handler for missing auth checks',
          subagentType: null,
          parentTaskId: null,
        },
      ],
      ambient: 0,
    },
    20,
  );
  s.add(
    'toolCallFinished',
    {
      toolUseId: call,
      result: { text: 'Workflow launched in background.', truncated: false, bytes: 32 },
      structured: {
        v: 1,
        kind: 'workflow',
        tool: 'Workflow',
        status: 'async_launched',
        taskId: WORKFLOW,
        taskType: 'local_workflow',
        workflowName: 'audit-routes',
        runId: RUN,
        summary: 'Audit every route handler for missing auth checks',
      },
      durationMs: 420,
    },
    60,
  );
  s.tool('TaskUpdate', 'checklist', { taskId: '2', status: 'in_progress' }, 'Updated task #2 status');
  s.add(
    'taskListChanged',
    {
      todos: todos(['completed', 'in_progress', 'pending', 'pending']),
      toolUseId: 'm1-wf-t7',
      source: 'tasks',
    },
    10,
  );
  // The session cron and a wakeup (scheduleChanged: the whole list).
  const cron = s.tool(
    'CronCreate',
    'schedule',
    { cron: '*/5 * * * *', prompt: 'Check the deploy and tell me if it failed', recurring: true },
    'Scheduled job cron_4f1a2b: every 5 minutes.',
  );
  const wake = s.tool(
    'ScheduleWakeup',
    'schedule',
    { delaySeconds: 1200, reason: 'the audit is still running', prompt: 'Sum up the audit when it finishes' },
    'Wakeup scheduled in 1200 seconds.',
  );
  const now = Date.now();
  s.add(
    'scheduleChanged',
    {
      jobs: [
        {
          id: 'cron:cron_4f1a2b',
          source: 'cron',
          toolUseId: cron,
          humanSchedule: 'every 5 minutes',
          recurring: true,
          durable: false,
          nextFireAt: now + FIVE_MIN,
          expiresAt: now + 30 * DAY,
        },
        {
          id: `wakeup:${wake}`,
          source: 'wakeup',
          toolUseId: wake,
          humanSchedule: null,
          recurring: false,
          durable: null,
          nextFireAt: now + 20 * 60_000,
          expiresAt: now + 25 * 60_000,
        },
      ],
      reason: 'scheduled',
    },
    20,
  );
  track(world, {
    taskId: WORKFLOW,
    kind: 'workflow',
    taskType: 'local_workflow',
    description: 'Audit every route handler for missing auth checks',
    subagentType: null,
    parentTaskId: null,
    call,
    phases: auditPhases(Date.now()),
  });
  s.text(
    'The `audit-routes` workflow runs in the background (Discover, Audit, Verify). A job checks the deploy every 5 minutes, and I will sum up the audit when it finishes.',
  );
  s.turn(6_200, 820, 240, 48_000, 0.02);
  s.status('idle');
  m1.play(s, 0.05);
}

/** The Workflow card of `wf-card`: a second workflow waits for the user's answer. */
export function workflowCard(sessionId: string, now: number): InteractionRequest {
  const rule = JSON.stringify({
    type: 'addRules',
    rules: [{ toolName: 'Workflow', ruleContent: 'docs-sweep' }],
    behavior: 'allow',
    destination: 'localSettings',
  });
  return {
    id: 'mr-workflow',
    sessionId,
    itemId: null,
    kind: { type: 'permission' },
    title: 'Workflow',
    payload: {
      toolName: 'Workflow',
      toolKind: 'workflow',
      toolInput: { script: DOCS_SCRIPT },
      toolUseId: 'm1-wf-card-t1',
      route: 'canUseTool',
      permissionSuggestions: [],
      cwd: 'C:\\src\\monolith',
      permissionMode: 'default',
    },
    options: [
      { id: 'allow-once', label: 'Once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
      {
        id: 'always-0',
        label: 'Always',
        kind: 'allowAlways',
        scope: 'localSettings',
        detail: rule,
        scopes: ['localSettings', 'session', 'projectSettings', 'userSettings'],
      },
      { id: 'deny', label: 'Deny', kind: 'deny', scope: null, detail: null, scopes: [] },
    ],
    form: null,
    expiresAt: now + 9 * 60_000,
  };
}

/** `wf-card`: a new turn that asks to run the docs workflow. */
export function playWorkflowCard(m1: MockSession): void {
  const turn = new Script('m1-wf-card');
  turn.user('Then update the docs for the changed APIs with a workflow.', [], 900);
  turn.status('working', 20);
  turn.add(
    'toolCallStarted',
    { toolUseId: 'm1-wf-card-t1', name: 'Workflow', kind: 'workflow', input: { script: DOCS_SCRIPT } },
    600,
  );
  turn.card(workflowCard(m1.chat.id, Date.now()), 200);
  turn.status('needsYou', 20);
  m1.play(turn);
}
