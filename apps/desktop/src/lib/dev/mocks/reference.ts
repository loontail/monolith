// DEV ONLY. The world of the approved picture (flag `ref`): its projects,
// accounts and chats, in the state every screen shows them in. It takes the place of the demo
// chats; each area adds what it shows of these in its own `reference` hook (registry.ts): Git
// its repositories, Files its trees, Context its servers, the browser its pages.
//
// The picture's clock reads about 19:30 on a Tuesday: scripts/ui sets the day and the time
// (`CLOCK`), so "until 21:00" and "20:15" are ahead of it and the next Friday is within the week
// ("Resets on Friday"). Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import type {
  AccountPlan,
  InteractionRequest,
  PlanWindow,
  ProfileView,
  TaskOutputView,
} from '$lib/runtime/types';
import { rememberFile } from '$lib/workspace/quickOpen';
import { ui } from '$lib/stores';
import { mockProfile, mockView, PLAN } from './accounts';
import { opt, pickable, request, ruleSuggestion } from './cards';
import { REFERENCE_PICKED } from './referenceFiles';
import { later, type MockArea } from './registry';
import { backgroundLaunch, Script, vite } from './script';
import { refTurn } from './context';
import { initScript, type InitServers } from './session';
import type { MockChat } from './sidebar';
import type { MockSession, MockWorld } from './world';
import { workflowRows, type MockPhase } from './workflowsView';
import { worklogTurn } from './worklog';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The projects, by id: the id is also the name. */
export const ATLAS = 'atlas';
export const LOONTAIL = 'loontail-launcher';
export const BILLING = 'billing-api';
export const ADMIN = 'web-admin';
/** Their folders, as the picture has them; the core lists projects by folder, so this is their order. */
const FOLDERS: Readonly<Record<string, string>> = {
  [ATLAS]: 'C:\\src\\atlas',
  [LOONTAIL]: 'C:\\src\\loontail',
  [BILLING]: 'C:\\work\\billing-api',
  [ADMIN]: 'C:\\work\\web-admin',
};
const folder = (project: string): string => FOLDERS[project] ?? `C:\\src\\${project}`;

/** The accounts, by the letter of their avatar. */
export const ACCOUNT = { P: 'refpersonal', W: 'refwork', C: 'refclient' } as const;

/** The chats. */
export const CHAT = {
  working: 'working',
  decide: 'decide',
  done: 'done',
  limit: 'limit',
  sketch: 'sketch',
  tray: 'tray',
  invoice: 'invoice',
  audit: 'audit',
} as const;

const chat = (
  id: string,
  projectId: string,
  profileId: string,
  title: string,
  status: MockChat['status'],
  minutesAgo: number,
): MockChat => ({ id, projectId, profileId, title, status, minutesAgo });

/** Most recent first, as the side bar lists them. */
const CHATS: readonly MockChat[] = [
  chat(CHAT.working, ATLAS, ACCOUNT.P, 'Map the session runtime', { state: 'working' }, 1),
  chat(CHAT.decide, ATLAS, ACCOUNT.W, 'Review hook responses', { state: 'blocked', kind: 'permission' }, 4),
  chat(CHAT.done, ATLAS, ACCOUNT.P, 'Clamp terminal resize', { state: 'idle' }, 9),
  chat(CHAT.limit, ATLAS, ACCOUNT.W, 'Fix flaky migration', { state: 'idle' }, 26),
  chat(CHAT.sketch, ATLAS, ACCOUNT.C, 'Sketch the usage pane', { state: 'exited' }, 95),
  chat(CHAT.tray, LOONTAIL, ACCOUNT.P, 'Port the tray menu', { state: 'working' }, 2),
  chat(CHAT.invoice, BILLING, ACCOUNT.W, 'Invoice rounding', { state: 'blocked', kind: 'question' }, 3),
  chat(CHAT.audit, BILLING, ACCOUNT.C, 'Nightly audit', { state: 'working' }, 5),
];

/** The next time the clock reads this. */
function next(now: number, hours: number, minutes: number): number {
  const at = new Date(now).setHours(hours, minutes, 0, 0);
  return at > now ? at : at + DAY;
}

/** The next Friday at nine in the morning, as the picture has it. */
function friday(now: number): number {
  const at = new Date(now);
  at.setDate(at.getDate() + ((5 - at.getDay() + 7) % 7 || 7));
  return at.setHours(9, 0, 0, 0);
}

const limits = (
  now: number,
  fiveHour: [percent: number, resetsAt: number],
  week: [percent: number, resetsAt: number],
): PlanWindow[] => [
  {
    window: 'five_hour',
    label: null,
    usedPercent: fiveHour[0],
    resetsAt: fiveHour[1],
    status: fiveHour[0] >= 100 ? 'rejected' : 'allowed',
    at: now - 4 * MINUTE,
  },
  {
    window: 'seven_day',
    label: null,
    usedPercent: week[0],
    resetsAt: week[1],
    status: 'allowed',
    at: now - 4 * MINUTE,
  },
];

function accounts(world: MockWorld): void {
  const now = world.now;
  /** Signed in until then, in that month and on that day: the CLI's date is three days later. */
  const until = (month: number, day: number) => {
    const at = new Date(now);
    at.setMonth(month, day);
    at.setHours(12, 0, 0, 0);
    return at.getTime() + 3 * DAY;
  };
  const view = (
    id: string,
    label: string,
    color: string,
    plan: AccountPlan,
    loginExpiresAt: number,
    facts: Pick<ProfileView, 'email' | 'organization'>,
  ) =>
    mockView(mockProfile(id, label, color, true, now), 'signedIn', now, { plan, loginExpiresAt, ...facts });
  world.views = [
    view(ACCOUNT.P, 'Claude Personal', '#8457c9', PLAN.max, until(11, 24), {
      email: 'polina@example.com',
      organization: 'Polina’s Organization',
    }),
    view(ACCOUNT.W, 'Claude Work', '#2f6fd0', PLAN.team, until(11, 30), {
      email: 'polina@atlas.example.com',
      organization: 'Atlas Labs',
    }),
    // Not asked yet in this run: nothing is known of it but its plan.
    view(ACCOUNT.C, 'Claude Client', '#12877d', PLAN.pro, until(12, 3), { email: null, organization: null }),
  ];
  world.limits.set(ACCOUNT.P, limits(now, [38, next(now, 22, 10)], [91, friday(now)]));
  world.limits.set(ACCOUNT.W, limits(now, [100, next(now, 21, 0)], [34, next(now, 9, 0) + 3 * DAY]));
  world.limits.set(ACCOUNT.C, limits(now, [4, next(now, 23, 0)], [12, next(now, 9, 0) + 4 * DAY]));
}

// ---- Tokens ----

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';

/** `tokens` as responses use them, each once (usage/tokens.ts `countOnce`), besides cache reads. */
function used(
  tokens: number,
  cacheRead = 0,
): { input: number; output: number; cacheWrite: number; cacheRead: number } {
  const output = Math.round(tokens * 0.08);
  const input = Math.round(tokens * 0.02);
  return { input, output, cacheWrite: tokens - input - output, cacheRead };
}

/** A turn ends; the CLI's running totals of the chat are `models`. */
function turnEnds(
  s: Script,
  turn: { ms: number; contextTokens: number; costUsd: number },
  models: readonly [model: string, tokens: number][],
): void {
  s.add(
    'turnCompleted',
    {
      durationMs: turn.ms,
      numTurns: 6,
      costUsd: turn.costUsd,
      usage: used(6_000, turn.contextTokens),
      contextTokens: turn.contextTokens,
      contextWindow: 200_000,
      modelUsage: models.map(([model, tokens]) => {
        const u = used(tokens, tokens * 3);
        return {
          model,
          inputTokens: u.input,
          outputTokens: u.output,
          cacheReadTokens: u.cacheRead,
          cacheWriteTokens: u.cacheWrite,
        };
      }),
    },
    60,
  );
}

/** A response of the main conversation in the turn that runs. */
const responded = (s: Script, tokens: number, contextTokens: number): Script =>
  s.add(
    'usageUpdated',
    { messageId: `${s.id}-used`, model: OPUS, usage: used(tokens, contextTokens), contextTokens },
    20,
  );

// ---- The chats' histories ----

const ROOT = folder(ATLAS);
const file = (rel: string): string => `${ROOT}\\${rel.replaceAll('/', '\\')}`;

/** The first turn every atlas chat starts with. */
function firstTurn(s: Script): void {
  s.status('idle', 0);
  s.user('Why does the login console break on resize?');
  s.status('working', 30);
  s.tool(
    'Read',
    'read',
    { file_path: file('crates/runtime/src/session.rs') },
    'pub fn resize(&self, cols: u16, rows: u16) {',
  );
  s.tool(
    'Grep',
    'search',
    { pattern: 'fn resize', path: file('crates') },
    'crates\\runtime\\src\\session.rs:88:    pub fn resize(&self, cols: u16, rows: u16) {',
  );
  s.text(
    'The window size goes to the pseudo console without any limit. Above 1000 columns the host refuses it and the frame is never redrawn.',
  );
  turnEnds(s, { ms: 21_000, contextTokens: 20_400, costUsd: 0.04 }, [[OPUS, 40_000]]);
  s.status('idle', 30);
}

/** The turn "Clamp terminal resize" is about, with the files the Changes panel lists. */
function clampTurn(s: Script, calls?: (s: Script) => void): void {
  s.user('Clamp terminal resize to the runtime limits and cover it with a test.');
  s.status('working', 30);
  calls?.(s);
  s.tool(
    'Edit',
    'edit',
    {
      file_path: file('crates/runtime/src/session.rs'),
      old_string: '        self.pty.resize(cols, rows);',
      new_string:
        '        let (cols, rows) = size_for(cols, rows);\n        self.last_size.store(pack(cols, rows));\n        self.pty.resize(cols, rows);',
    },
    'The file was updated.',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: file('crates/pty/src/lib.rs'),
      old_string: 'mod ring;',
      new_string: 'mod ring;\n\npub use ring::Ring;',
    },
    'The file was updated.',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: file('README.md'),
      old_string: 'A host for agent sessions.',
      new_string: 'A desktop host for agent sessions.',
    },
    'The file was updated.',
  );
  s.tool(
    'Write',
    'write',
    { file_path: file('crates/runtime/tests/resize.rs'), content: '#[test]\nfn clamps_to_limits() {}\n' },
    'File created.',
  );
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p runtime', description: 'Run the runtime tests' },
    'test resize::clamps_to_limits ... ok',
    { ms: 6_200 },
  );
  s.text(
    'Resize now goes through `size_for`, so the terminal never gets more than 1000 × 500. The last size is kept, so a replay after re-attach starts at the right width.',
  );
  turnEnds(s, { ms: 94_000, contextTokens: 42_000, costUsd: 0.21 }, [
    [OPUS, 125_000],
    [SONNET, 79_000],
    [HAIKU, 10_000],
  ]);
  s.status('idle', 30);
}

interface Task {
  id: string;
  call: string;
  kind: 'agent' | 'shell';
  /** What its responses come from. */
  model?: string;
  description: string;
  type: string | null;
  parent: string | null;
  /** What its progress reports: tokens, tool calls, time, and what it does now. */
  progress?: { tokens: number; uses: number; ms: number; tool: string; now: string };
}

/** A file as the CLI's Read returns it: each line after its number and a tab. */
const numbered = (...lines: string[]) => lines.map((line, i) => `${i + 1}\t${line}`).join('\n');
const CARGO = numbered('[workspace]', 'members = ["crates/*"]', 'resolver = "3"');
const SESSION_RS = numbered(
  'use crate::lifecycle::launch;',
  '',
  'pub struct Session {',
  '    cfg: Config,',
  '}',
);

const FIX_REPORT =
  'Clamp the size in `size_for` before it reaches the console: `cols.min(1000)`, `rows.min(500)`. One change in `crates/runtime/src/lifecycle.rs`; its two callers stay as they are.';

const TRACE = 'ref_trace';
const CRON_CALL = 'working-cron';
const CRON_ID = 'cron:check-the-build';
/** What runs in "Map the session runtime", in the order it started. */
const TASKS: readonly Task[] = [
  {
    id: TRACE,
    call: 'working-trace',
    kind: 'agent',
    model: SONNET,
    description: 'Trace how a session starts',
    type: 'Explore',
    parent: null,
    progress: { tokens: 48_100, uses: 5, ms: 48_000, tool: 'Read', now: 'Reading lifecycle.rs' },
  },
  {
    id: 'ref_manifests',
    call: 'working-manifests',
    kind: 'agent',
    model: HAIKU,
    description: 'Read the manifests',
    type: 'general-purpose',
    parent: TRACE,
    progress: { tokens: 9_600, uses: 3, ms: 22_000, tool: 'Read', now: 'Reading Cargo.toml' },
  },
  {
    id: 'ref_tests',
    call: 'working-tests',
    kind: 'agent',
    model: HAIKU,
    description: 'Find the tests',
    type: 'general-purpose',
    parent: TRACE,
    progress: { tokens: 6_200, uses: 2, ms: 12_000, tool: 'Glob', now: 'Listing tests' },
  },
  {
    id: 'ref_callers',
    call: 'working-callers',
    kind: 'agent',
    model: SONNET,
    description: 'Check resize callers',
    type: 'Explore',
    parent: null,
    progress: { tokens: 31_200, uses: 4, ms: 41_000, tool: 'Grep', now: 'Searching for size_for' },
  },
  {
    id: 'ref_dev',
    call: 'working-dev',
    kind: 'shell',
    // The CLI names the task by its call's description.
    description: 'Start the dev server',
    type: null,
    parent: null,
  },
];

const started = (task: Task): Record<string, Value> => ({
  taskId: task.id,
  runId: `run_${task.id}`,
  toolUseId: task.call,
  rootToolUseId: task.call,
  parentTaskId: task.parent,
  depth: task.kind === 'shell' ? 0 : task.parent ? 2 : 1,
  taskType: task.kind === 'shell' ? 'local_bash' : 'local_agent',
  kind: task.kind,
  subagentType: task.type,
  description: task.description,
  background: true,
  ambient: false,
});

const liveSet = (tasks: readonly Task[]): Record<string, Value> => ({
  tasks: tasks.map(
    (t) =>
      ({
        taskId: t.id,
        runId: `run_${t.id}`,
        kind: t.kind,
        taskType: t.kind === 'shell' ? 'local_bash' : 'local_agent',
        description: t.description,
        subagentType: t.type,
        parentTaskId: t.parent,
      }) as unknown as Value,
  ),
  ambient: 0,
});

/** An agent's call, `lead` milliseconds after the event before it, and its start. */
function agent(s: Script, lead: number, task: Task, input: { prompt: string; model: string }): void {
  const parent = TASKS.find((t) => t.id === task.parent)?.call ?? null;
  s.add(
    'toolCallStarted',
    {
      toolUseId: task.call,
      name: 'Agent',
      kind: 'task',
      input: {
        subagent_type: task.type,
        description: task.description,
        prompt: input.prompt,
        model: input.model,
        run_in_background: true,
      },
      parentToolUseId: parent,
      mcpServer: null,
    },
    lead,
  );
  s.add('subagentStarted', { toolUseId: task.call, agentType: task.type, description: task.description }, 0);
  s.add('taskStarted', started(task), 0);
  s.add(
    'toolCallFinished',
    {
      toolUseId: task.call,
      result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
      background: { status: 'async_launched', taskId: task.id },
    },
    0,
  );
  s.add('subagentBackgrounded', { toolUseId: task.call, taskId: task.id, via: 'launch' }, 0);
  s.add(
    'agentUsage',
    {
      toolUseId: task.call,
      agentId: task.id,
      messageId: `${task.call}-used`,
      model: task.model ?? OPUS,
      usage: used(task.progress?.tokens ?? 0),
    },
    0,
  );
}

/**
 * A call of an agent, `lead` milliseconds after the event before it; done at once with `result`
 * after `ms` (its own time), unless `done` is false.
 */
function step(
  s: Script,
  lead: number,
  task: Task,
  name: string,
  kind: string,
  input: Record<string, Value>,
  { done = true, result = 'ok', ms = 0 }: { done?: boolean; result?: string; ms?: number } = {},
): void {
  const toolUseId = `${task.call}-${s.events.length}`;
  s.add(
    'toolCallStarted',
    { toolUseId, name, kind, input, parentToolUseId: task.call, mcpServer: null },
    lead,
  );
  if (!done) return;
  s.add(
    'toolCallFinished',
    { toolUseId, result: { text: result, truncated: false, bytes: result.length }, durationMs: ms },
    0,
  );
}

/**
 * What an agent thought, `lead` milliseconds after the event before it: the CLI sends a
 * subagent's messages whole, never streamed, so its thinking comes as one block without its
 * start or its length.
 */
function thought(s: Script, lead: number, task: Task, text: string): void {
  const messageId = `${task.call}-m${s.events.length}`;
  s.add(
    'agentThinking',
    { messageId, blockIndex: 0, text, redacted: false, parentToolUseId: task.call },
    lead,
  );
}

/** What an agent wrote between its calls, whole as the CLI sends it. */
function said(s: Script, lead: number, task: Task, text: string): void {
  const messageId = `${task.call}-m${s.events.length}`;
  s.add('agentText', { messageId, blockIndex: 0, text, parentToolUseId: task.call }, lead);
}

/** "Map the session runtime": the dev server, the planned check, and its agents. */
function workingTurn(s: Script, now: number): void {
  s.user('Map the session runtime and check every resize caller.');
  s.status('working', 30);
  s.text('I will split this between agents.');
  // With the first turn and the agents the chat has used 214k.
  responded(s, 45_900, 61_000);
  const [trace, manifests, tests, callers, dev] = TASKS as [Task, Task, Task, Task, Task];
  s.add('toolCallStarted', {
    toolUseId: dev.call,
    name: 'Bash',
    kind: 'bash',
    input: { command: 'npm run dev', description: 'Start the dev server', run_in_background: true },
    parentToolUseId: null,
    mcpServer: null,
  });
  s.add('taskStarted', started(dev), 10);
  s.add(
    'toolCallFinished',
    {
      toolUseId: dev.call,
      result: { text: backgroundLaunch(dev.id), truncated: false, bytes: backgroundLaunch(dev.id).length },
      durationMs: 400,
    },
    10,
  );
  // The check it planned: a one-shot cron at 20:15.
  s.add('toolCallStarted', {
    toolUseId: CRON_CALL,
    name: 'CronCreate',
    kind: 'schedule',
    input: { cron: '15 20 * * *', prompt: 'Check the build', recurring: false },
    parentToolUseId: null,
    mcpServer: null,
  });
  s.add(
    'toolCallFinished',
    { toolUseId: CRON_CALL, result: { text: 'Scheduled job check-the-build.', truncated: false, bytes: 30 } },
    10,
  );
  s.add(
    'scheduleChanged',
    {
      jobs: [
        {
          id: CRON_ID,
          source: 'cron',
          toolUseId: CRON_CALL,
          humanSchedule: 'at 20:15',
          recurring: false,
          durable: true,
          nextFireAt: next(now, 20, 15),
          expiresAt: null,
        },
      ],
      reason: 'scheduled',
    },
    10,
  );
  // Finished: the plan.
  const plan: Task = {
    id: 'ref_fix',
    call: 'working-fix',
    kind: 'agent',
    model: OPUS,
    description: 'Draft the fix',
    type: 'Plan',
    parent: null,
    progress: { tokens: 33_000, uses: 9, ms: 31_000, tool: 'Read', now: '' },
  };
  agent(s, 120, plan, { prompt: 'Draft the smallest fix for the resize.', model: 'opus' });
  step(
    s,
    4_000,
    plan,
    'Read',
    'read',
    { file_path: file('crates/runtime/src/lifecycle.rs') },
    {
      result: numbered(
        'pub fn resize(&mut self, cols: u16, rows: u16) {',
        '    self.pty.resize(cols, rows);',
        '}',
      ),
      ms: 700,
    },
  );
  step(
    s,
    6_000,
    plan,
    'Grep',
    'search',
    { pattern: 'size_for', output_mode: 'files_with_matches' },
    {
      result: [file('crates/runtime/src/lifecycle.rs'), file('crates/pty/src/session.rs')].join('\n'),
      ms: 500,
    },
  );
  // Its last text is its report: the CLI forwards it and its end says so (`summary_is_report`).
  said(s, 19_000, plan, FIX_REPORT);
  s.add(
    'taskEnded',
    {
      taskId: plan.id,
      toolUseId: plan.call,
      runId: `run_${plan.id}`,
      status: 'completed',
      summary: FIX_REPORT,
      report: true,
      usage: { tokens: plan.progress?.tokens ?? 0, toolUses: 9, durationMs: 31_000 },
    },
    2_000,
  );
  // The trace has run for 48 seconds, and what started meanwhile for as long as it says.
  const after = (seconds: number) => seconds * 1000;
  agent(s, 120, trace, {
    prompt: 'Map how a session starts, resizes and ends. List every caller with its file and line.',
    model: 'sonnet',
  });
  // Its thinking in words (Thinking summaries on), its calls with their results, and what it wrote
  // between them: what its view draws as the chat's rows.
  thought(s, after(3), trace, 'Start from the manifest, then follow the session type to where it launches.');
  step(s, after(3), trace, 'Read', 'read', { file_path: file('Cargo.toml') }, { result: CARGO, ms: 900 });
  agent(s, after(1), callers, { prompt: 'List the callers of resize.', model: 'sonnet' });
  step(
    s,
    after(13),
    trace,
    'Glob',
    'search',
    { pattern: 'crates/**/session*.rs' },
    {
      result: [file('crates/runtime/src/session.rs'), file('crates/pty/src/session.rs')].join('\n'),
      ms: 300,
    },
  );
  said(
    s,
    after(2),
    trace,
    'Two session files. The manifests and the tests go to two agents; I read the runtime myself.',
  );
  agent(s, after(4), manifests, { prompt: 'Read every Cargo.toml.', model: 'haiku' });
  step(
    s,
    after(7),
    trace,
    'Read',
    'read',
    { file_path: file('crates/runtime/src/session.rs') },
    { result: SESSION_RS, ms: 1_100 },
  );
  agent(s, after(3), tests, { prompt: 'Find the tests that resize.', model: 'haiku' });
  step(
    s,
    after(5),
    trace,
    'Grep',
    'search',
    { pattern: 'fn launch', output_mode: 'content', '-n': true },
    {
      result: [
        'src/lifecycle.rs:41:pub fn launch(',
        'src/session.rs:88:  launch(&cfg)?;',
        'tests/start.rs:12:  let s = launch(',
      ].join('\n'),
      ms: 800,
    },
  );
  step(
    s,
    after(5),
    trace,
    'Read',
    'read',
    { file_path: file('crates/runtime/src/lifecycle.rs') },
    { done: false },
  );
  step(
    s,
    after(2),
    callers,
    'Grep',
    'search',
    { pattern: 'size_for', path: file('crates') },
    { done: false },
  );
  s.add('backgroundTasksChanged', liveSet(TASKS), 0);
}

/** What still runs in the working chat: its Stop takes a task away. */
const stillRunning = new WeakMap<MockSession, Set<string>>();
function runningOf(s: MockSession): Set<string> {
  let live = stillRunning.get(s);
  if (!live) {
    live = new Set(TASKS.map((t) => t.id));
    stillRunning.set(s, live);
  }
  return live;
}

/**
 * Stop on a task of the working chat: it and what it started end as the CLI ends them, the
 * deepest first (`task_updated killed`, `task_notification stopped`, the smaller set).
 */
export function stopRefTask(world: MockWorld, s: MockSession, taskId: string): boolean {
  if (!world.flags.has('ref') || s.chat.id !== CHAT.working) return false;
  const live = runningOf(s);
  if (!live.has(taskId)) return false;
  const ending: Task[] = [];
  const walk = (id: string) => {
    for (const child of TASKS) if (child.parent === id && live.has(child.id)) walk(child.id);
    const own = TASKS.find((t) => t.id === id);
    if (own) ending.push(own);
  };
  walk(taskId);
  later(350, () => {
    for (const task of ending) {
      live.delete(task.id);
      const run = `run_${task.id}`;
      s.emit('taskUpdated', { taskId: task.id, runId: run, status: 'killed' });
      s.emit('taskEnded', {
        taskId: task.id,
        toolUseId: task.call,
        runId: run,
        status: 'stopped',
        summary: task.kind === 'shell' ? task.description : `Agent "${task.description}" was stopped`,
        usage: task.progress
          ? { tokens: task.progress.tokens, toolUses: task.progress.uses, durationMs: task.progress.ms }
          : null,
      });
    }
    s.emit('backgroundTasksChanged', liveSet(TASKS.filter((t) => live.has(t.id))));
  });
  return true;
}

/** What the dev server of the working chat printed: the end of 41 KB. */
export function refOutput(world: MockWorld, taskId: string): TaskOutputView | null {
  if (!world.flags.has('ref') || taskId !== 'ref_dev') return null;
  const lines = [
    '> atlas@0.1.0 dev',
    '> vite --port 5173',
    '',
    ...vite.banner('8.3.8', 412, 5173, true),
    vite.news('19:02:11', 'page reload', 'src/lib/session.ts'),
    vite.news('19:14:40', 'hmr update', '/src/lib/terminal.ts'),
    vite.news('19:28:05', 'hmr update', '/src/lib/terminal.ts, /src/app.css'),
  ];
  return {
    text: `${lines.join('\n')}\n`,
    totalBytes: 41_960,
    truncated: true,
    source: 'file',
    cached: false,
  };
}

// ---- A workflow in "Nightly audit" (flag `ref-workflow`; ended with `ref-workflow-done`, failed in its
// second phase with `ref-workflow-failed`; without phases with `ref-workflow-flat`) ----

const AUDIT_CALL = 'audit-workflow';
const AUDIT_ID = 'ref_audit';
/** The agents of its second phase, one per file of the ledger. */
const COMPARE = {
  labels: [
    'ledger/accounts.ts',
    'ledger/entries.ts',
    'ledger/rounding.ts',
    'ledger/currency.ts',
    'ledger/journal.ts',
    'ledger/periods.ts',
  ],
};
/** Its phases with their agents [done, running, queued]: now, once it completed, once it failed. */
const AUDIT_NOW: MockPhase[] = [
  ['Collect the accounts', 1, 0, 0],
  ['Compare the entries', 2, 3, 1, COMPARE],
  ['Write the report', 0, 0, 0],
];
const AUDIT_DONE: MockPhase[] = [
  ['Collect the accounts', 1, 0, 0],
  ['Compare the entries', 6, 0, 0, COMPARE],
  ['Write the report', 1, 0, 0],
];
const AUDIT_FAILED: MockPhase[] = [
  ['Collect the accounts', 1, 0, 0],
  [
    'Compare the entries',
    5,
    0,
    0,
    { ...COMPARE, failed: 1, error: 'The rounded totals of 3 entries do not match the account' },
  ],
  ['Write the report', 0, 0, 0],
];
const AUDIT_SCRIPT = `export const meta = {
  name: 'ledger-audit',
  description: 'Compare every account with its entries and list what does not add up',
  phases: [
    { title: 'Collect the accounts', detail: 'List every account of the ledger' },
    { title: 'Compare the entries', detail: 'Check each file of entries against its accounts' },
    { title: 'Write the report', detail: 'List what does not add up' },
  ],
}

phase('Collect the accounts')
`;
/** The same run from a script that names no phase: only its agents are counted. */
const AUDIT_FLAT_SCRIPT = `export const meta = {
  name: 'ledger-audit',
  description: 'Compare every account with its entries and list what does not add up',
}
`;
const AUDIT_FLAT_NOW = { total: 7, queued: 1, running: 2, done: 4, failed: 0, stopped: 0, skipped: 0 };

function auditWorkflow(s: Script, end: 'completed' | 'failed' | null, flat: boolean): void {
  s.add('toolCallStarted', {
    toolUseId: AUDIT_CALL,
    name: 'Workflow',
    kind: 'workflow',
    input: { script: flat ? AUDIT_FLAT_SCRIPT : AUDIT_SCRIPT },
    parentToolUseId: null,
    mcpServer: null,
  });
  s.add(
    'taskStarted',
    {
      taskId: AUDIT_ID,
      runId: 'wf_ref_audit',
      toolUseId: AUDIT_CALL,
      rootToolUseId: AUDIT_CALL,
      parentTaskId: null,
      depth: 0,
      taskType: 'local_workflow',
      kind: 'workflow',
      workflowName: 'ledger-audit',
      description: 'Compare every account with its entries',
      background: true,
      ambient: false,
    },
    10,
  );
  s.add(
    'toolCallFinished',
    {
      toolUseId: AUDIT_CALL,
      result: { text: 'Workflow launched in background.', truncated: false, bytes: 32 },
      structured: {
        v: 1,
        kind: 'workflow',
        tool: 'Workflow',
        status: 'async_launched',
        taskId: AUDIT_ID,
        workflowName: 'ledger-audit',
      },
    },
    10,
  );
  const ledger = (rel: string) => `${folder(BILLING)}\\${rel.replaceAll('/', '\\')}`;
  for (const [i, path] of ['ledger/accounts.ts', 'ledger/entries.ts', 'ledger/rounding.ts'].entries()) {
    const toolUseId = `${AUDIT_CALL}-read-${i}`;
    s.add(
      'toolCallStarted',
      {
        toolUseId,
        name: 'Read',
        kind: 'read',
        input: { file_path: ledger(path) },
        parentToolUseId: AUDIT_CALL,
      },
      (i + 1) * 9_000,
    );
    s.add(
      'toolCallFinished',
      { toolUseId, result: { text: 'ok', truncated: false, bytes: 2 }, durationMs: 0 },
      0,
    );
  }
  if (end) {
    // It ended: its end keeps its phases, how long each took, and where it failed.
    s.add(
      'taskEnded',
      {
        taskId: AUDIT_ID,
        toolUseId: AUDIT_CALL,
        status: end,
        summary: `Dynamic workflow "ledger-audit" ${end}`,
        report: false,
        runId: 'wf_ref_audit',
        usage: { tokens: end === 'completed' ? 412_800 : 296_400, toolUses: 61, durationMs: 128_000 },
        kind: 'workflow',
        workflow: workflowRows(end === 'completed' ? AUDIT_DONE : AUDIT_FAILED, Date.now() - 128_000),
      },
      2_000,
    );
    s.add('backgroundTasksChanged', { tasks: [], ambient: 0 }, 0);
    return;
  }
  s.add(
    'backgroundTasksChanged',
    {
      tasks: [
        {
          taskId: AUDIT_ID,
          runId: 'wf_ref_audit',
          kind: 'workflow',
          taskType: 'local_workflow',
          description: 'Compare every account with its entries',
          subagentType: null,
          parentTaskId: null,
        },
      ],
      ambient: 0,
    },
    0,
  );
}

/** What every agent reported last; live only, so it is told again to every view. */
function report(s: MockSession): void {
  const live = runningOf(s);
  for (const task of TASKS) {
    if (!task.progress || !live.has(task.id)) continue;
    s.emit(
      'taskProgress',
      {
        taskId: task.id,
        runId: `run_${task.id}`,
        usage: { tokens: task.progress.tokens, toolUses: task.progress.uses, durationMs: task.progress.ms },
        lastTool: task.progress.tool,
        description: task.progress.now,
        summary: null,
      },
      { transient: true },
    );
  }
}

const asked = (project: string) => ({
  hookEvent: 'PermissionRequest',
  cwd: folder(project),
  permissionMode: 'default',
  permissionSuggestions: [],
});

/** "Review hook responses" waits on a command. */
const decision = (toolUseId: string | null = null): InteractionRequest =>
  request(
    'ref-decide',
    CHAT.decide,
    { type: 'permission' },
    'Bash',
    {
      ...asked(ATLAS),
      toolName: 'Bash',
      toolKind: 'bash',
      toolInput: { command: 'cargo test -p bridge -- --nocapture', description: 'Run the bridge tests' },
      toolUseId,
      route: 'canUseTool',
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Always allow Bash(cargo test:*) in this project (for you)',
        'allowAlways',
        'localSettings',
        ruleSuggestion('Bash', 'cargo test:*', 'localSettings'),
        pickable('localSettings'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    null,
  );

// ---- What else "Review hook responses" may wait on (flags `chat-question`, `chat-plan`, …) ----

const ownWords = { type: 'string', minLength: 1, maxLength: 4000 };

/** It asks how to check the responses: one answer, or several, or the user's own words. */
function hookQuestion(): InteractionRequest {
  const questions = [
    {
      question: 'Which responses should the bridge tests check?',
      header: 'Responses',
      multiSelect: true,
      options: [
        { label: 'Permission requests', description: 'Allow, deny and the rules they save.' },
        { label: 'Elicitations', description: 'Forms and addresses of MCP servers.' },
        { label: 'Stop hooks', description: 'What may keep a turn going.' },
      ],
    },
    {
      question: 'How should a response the CLI does not document be treated?',
      header: 'Unknown fields',
      multiSelect: false,
      options: [
        { label: 'Refuse it', description: 'The answer is not sent and the card says why.' },
        { label: 'Drop the field', description: 'Send the documented part only.' },
      ],
    },
  ];
  return request(
    'ref-question',
    CHAT.decide,
    { type: 'question' },
    'AskUserQuestion',
    { ...asked(ATLAS), toolName: 'AskUserQuestion', toolInput: { questions } },
    [opt('submit', 'Submit answers', 'allowOnce'), opt('decline', 'Decline', 'deny')],
    {
      type: 'object',
      properties: Object.fromEntries(
        questions.map((q, i) => {
          const choice = { anyOf: [{ type: 'string', enum: q.options.map((o) => o.label) }, ownWords] };
          const prop = q.multiSelect
            ? { type: 'array', items: choice, uniqueItems: true, minItems: 1 }
            : choice;
          return [
            `q${i}`,
            {
              ...prop,
              title: q.question,
              description: q.header,
              'x-optionDescriptions': q.options.map((o) => o.description),
            },
          ];
        }),
      ),
      additionalProperties: false,
    },
    null,
  );
}

const HOOK_PLAN = [
  '# Plan: check every hook response against its documented shape',
  '',
  '1. Load the documented shapes of PermissionRequest and Elicitation.',
  '2. Check each response the bridge writes before it goes out.',
  '3. Refuse a response with a field the CLI does not document, and say which.',
  '4. Run the bridge tests with the fake CLI.',
  '',
  '## Files',
  '',
  '- `crates/bridge/src/response.rs`',
  '- `crates/bridge/tests/shapes.rs`',
].join('\n');

/** It asks to approve the plan for the checks. */
const hookPlan = (toolUseId: string | null): InteractionRequest =>
  request(
    'ref-plan',
    CHAT.decide,
    { type: 'planApproval' },
    'ExitPlanMode',
    {
      ...asked(ATLAS),
      toolName: 'ExitPlanMode',
      toolInput: { plan: HOOK_PLAN },
      toolUseId,
      route: 'canUseTool',
    },
    [
      opt('approve', 'Approve', 'allowOnce'),
      opt(
        'approve-mode-0',
        'Approve and accept edits',
        'allowSession',
        'session',
        JSON.stringify({ type: 'setMode', mode: 'acceptEdits', destination: 'session' }),
      ),
      opt('keep-planning', 'Keep planning', 'deny'),
    ],
    null,
    null,
  );

/** An MCP server of the project asks for the issue to file. */
const hookElicitation = (): InteractionRequest =>
  request(
    'ref-elicit',
    CHAT.decide,
    { type: 'elicitation' },
    'issue-tracker',
    {
      hookEvent: 'Elicitation',
      cwd: folder(ATLAS),
      mcpServerName: 'issue-tracker',
      message: 'File the missing check as an issue?',
      mode: 'form',
      route: 'elicitation',
      displayTitle: 'File an issue',
      propertyOrder: ['title', 'severity', 'notify'],
    },
    [
      opt('accept', 'Submit', 'allowOnce'),
      opt('decline', 'Decline', 'deny'),
      opt('cancel', 'Cancel', 'cancel'),
    ],
    {
      type: 'object',
      properties: {
        title: { type: 'string', title: 'Title', maxLength: 120 },
        severity: { type: 'string', title: 'Severity', enum: ['low', 'medium', 'high'] },
        notify: { type: 'boolean', title: 'Notify the owners' },
      },
      required: ['title'],
    },
    null,
  );

/** It asks to edit the response check. */
const hookEdit = (toolUseId: string | null): InteractionRequest =>
  request(
    'ref-edit',
    CHAT.decide,
    { type: 'permission' },
    'Edit',
    {
      ...asked(ATLAS),
      toolName: 'Edit',
      toolKind: 'edit',
      toolUseId,
      toolInput: {
        file_path: file('crates/bridge/src/response.rs'),
        old_string: [
          'pub fn check(body: &Value) -> Vec<String> {',
          '    let mut problems = Vec::new();',
          '    walk(body, "", &mut problems);',
          '    problems',
          '}',
        ].join('\n'),
        new_string: [
          'pub fn check(body: &Value) -> Vec<String> {',
          '    let mut problems = Vec::new();',
          '    walk(body, "", &mut problems);',
          '    if body.get("hookSpecificOutput").is_none() {',
          '        problems.push("no hookSpecificOutput".into());',
          '    }',
          '    problems',
          '}',
        ].join('\n'),
      },
      route: 'canUseTool',
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Allow Edit for this chat',
        'allowSession',
        'session',
        JSON.stringify({
          type: 'addRules',
          rules: [{ toolName: 'Edit' }],
          behavior: 'allow',
          destination: 'session',
        }),
        pickable('session'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    null,
  );

/** A tool of an MCP server. */
const hookMcp = (toolUseId: string | null): InteractionRequest =>
  request(
    'ref-mcp',
    CHAT.decide,
    { type: 'permission' },
    'mcp__issue-tracker__create_issue',
    {
      ...asked(ATLAS),
      toolName: 'mcp__issue-tracker__create_issue',
      toolKind: 'mcp',
      toolUseId,
      toolInput: { title: 'Refuse undocumented hook fields', labels: ['bridge', 'security'], priority: 2 },
      mcpServer: { name: 'issue-tracker', source: 'project' },
      route: 'canUseTool',
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Always allow mcp__issue-tracker__create_issue in this project (for you)',
        'allowAlways',
        'localSettings',
        JSON.stringify({
          type: 'addRules',
          rules: [{ toolName: 'mcp__issue-tracker__create_issue' }],
          behavior: 'allow',
          destination: 'localSettings',
        }),
        pickable('localSettings'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    null,
  );

/** A command with a right-to-left override, which the CLI suggests denying: no key approves it. */
const hookGuard = (toolUseId: string | null): InteractionRequest =>
  request(
    'ref-guard',
    CHAT.decide,
    { type: 'permission' },
    'Bash',
    {
      ...asked(ATLAS),
      toolName: 'Bash',
      toolKind: 'bash',
      toolUseId,
      toolInput: { command: 'node scripts/clean.js --keep \u202esj.lla\u202c', description: 'Clean up' },
      route: 'canUseTool',
      hiddenCharacters: true,
      defaultToNo: true,
      decisionReason: 'The command holds characters that change how it reads',
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    null,
  );

/** What "Review hook responses" waits on: the command, or the card a flag asks for. */
function hookCard(world: MockWorld, review: Script): void {
  const f = world.flags;
  if (f.has('chat-question')) {
    review.card(hookQuestion());
    return;
  }
  if (f.has('chat-elicitation')) {
    review.card(hookElicitation());
    return;
  }
  if (f.has('chat-plan')) {
    const id = review.tool('ExitPlanMode', 'plan', { plan: HOOK_PLAN }, null);
    review.card(hookPlan(id));
    return;
  }
  if (f.has('chat-diff-card')) {
    const edit = hookEdit(null);
    const id = review.tool(
      'Edit',
      'edit',
      (edit.payload as Record<string, Value>).toolInput as Record<string, Value>,
      null,
    );
    review.card(hookEdit(id));
    return;
  }
  if (f.has('chat-mcp-card')) {
    const mcp = hookMcp(null);
    const input = (mcp.payload as Record<string, Value>).toolInput as Record<string, Value>;
    const id = review.tool('mcp__issue-tracker__create_issue', 'mcp', input, null, {
      mcpServer: 'issue-tracker',
    });
    review.card(hookMcp(id));
    return;
  }
  if (f.has('chat-guard')) {
    const guard = hookGuard(null);
    const id = review.tool(
      'Bash',
      'bash',
      (guard.payload as Record<string, Value>).toolInput as Record<string, Value>,
      null,
    );
    review.card(hookGuard(id));
    return;
  }
  const id = review.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p bridge -- --nocapture', description: 'Run the bridge tests' },
    null,
  );
  review.card(decision(id));
}

/** "Invoice rounding" asks two questions about currency (the Inbox reads "Two questions about currency"). */
function currency(): InteractionRequest {
  const questions = [
    {
      question: 'Which currency are the totals rounded in?',
      header: 'Currency',
      multiSelect: false,
      options: [
        { label: 'The invoice', description: 'Round each line in its own currency.' },
        { label: 'The account', description: 'Convert first, then round once.' },
      ],
    },
    {
      question: 'How are halves of the smallest unit rounded?',
      header: 'Currency',
      multiSelect: false,
      options: [
        { label: 'To even', description: 'As the ledger does.' },
        { label: 'Up', description: 'As the old invoices did.' },
      ],
    },
  ];
  const ownWords = { type: 'string', minLength: 1, maxLength: 4000 };
  return request(
    'ref-currency',
    CHAT.invoice,
    { type: 'question' },
    'AskUserQuestion',
    { ...asked(BILLING), toolName: 'AskUserQuestion', toolInput: { questions } },
    [opt('submit', 'Submit answers', 'allowOnce'), opt('decline', 'Decline', 'deny')],
    {
      type: 'object',
      properties: Object.fromEntries(
        questions.map((q, i) => [
          `q${i}`,
          {
            anyOf: [{ type: 'string', enum: q.options.map((o) => o.label) }, ownWords],
            title: q.question,
            description: q.header,
            'x-optionDescriptions': q.options.map((o) => o.description),
          },
        ]),
      ),
      required: questions.map((_q, i) => `q${i}`),
      additionalProperties: false,
    },
    null,
  );
}

/**
 * The MCP servers of atlas's chats, as the picture's Context has them: the database wants its
 * sign-in again (the amber dot on the Context button), a plugin's server failed.
 */
const ATLAS_SERVERS: InitServers = [
  { name: 'issue-tracker', status: 'connected' },
  { name: 'browser', status: 'connected' },
  { name: 'database', status: 'needs-auth' },
  { name: 'plugin:ui-kit:design-bridge', status: 'failed' },
];

/** A chat whose process runs: its history ends `secondsAgo`. */
function running(world: MockWorld, id: string): MockSession {
  const s = world.session(world.chat(id));
  s.running = true;
  s.options = { ...s.options, model: 'opus', effort: 'medium', permissionMode: 'default' };
  const project = world.project(s.chat.projectId)?.path ?? '';
  s.record(initScript(id, true, project, s.chat.projectId === ATLAS ? ATLAS_SERVERS : undefined));
  return s;
}

/** The time a history's events take, so its last one is now. */
function endNow(world: MockWorld, s: MockSession, script: Script): void {
  s.lastTs = world.now - script.events.reduce((n, e) => n + e.delay, 0);
  s.record(script);
}

function histories(world: MockWorld): void {
  const working = running(world, CHAT.working);
  const map = new Script(CHAT.working);
  firstTurn(map);
  workingTurn(map, world.now);
  if (world.flags.has('chat-todos'))
    map.todos([
      ['Read the session runtime', 'Reading the session runtime', 'completed'],
      ['Find every resize caller', 'Finding every resize caller', 'in_progress'],
      ['Write down what each caller expects', 'Writing down what each caller expects', 'pending'],
    ]);
  // A fifth of the window is left: the composer says it.
  if (world.flags.has('chat-context-low')) responded(map, 9_000, 176_000);
  if (world.flags.has('chat-queue'))
    map.add(
      'userPrompt',
      { text: 'Also note which callers run on the UI thread.', attachments: [], queued: true },
      400,
      { itemId: `${map.id}-queued` },
    );
  endNow(world, working, map);

  const decide = running(world, CHAT.decide);
  const review = new Script(CHAT.decide);
  firstTurn(review);
  review.user('Review the hook responses and run the bridge tests.');
  review.status('working', 30);
  // The picture's "Worked" line above the text: the responses were read first.
  review.tool(
    'Read',
    'read',
    { file_path: file('crates/bridge/src/hooks.rs') },
    'pub fn respond(event: &HookEvent) -> HookResponse {',
  );
  review.text('The responses match the documented shapes. I will run the bridge tests to be sure.');
  hookCard(world, review);
  review.status('needsYou');
  endNow(world, decide, review);

  const done = running(world, CHAT.done);
  const clamp = new Script(CHAT.done);
  firstTurn(clamp);
  clampTurn(clamp, refTurn);
  if (world.flags.has('chat-long')) longTurn(clamp);
  if (world.flags.has('worklog'))
    worklogTurn(clamp, file, {
      live: world.flags.has('worklog-live'),
      failed: world.flags.has('worklog-failed'),
    });
  endNow(world, done, clamp);

  const limit = running(world, CHAT.limit);
  const migration = new Script(CHAT.limit);
  firstTurn(migration);
  if (world.flags.has('moved')) {
    // The chat went on in the personal account after its first answer.
    migration.add('accountMoved', { from: { name: 'Claude Work' }, to: { name: 'Claude Personal' } }, 60);
    clampTurn(migration);
  } else {
    clampTurn(migration);
    migration.user('Now update the docs.');
    migration.status('working', 30);
    failure(migration, world.now, failedCause(world));
  }
  migration.status('idle', 30);
  endNow(world, limit, migration);

  const sketch = world.session(world.chat(CHAT.sketch));
  const usage = new Script(CHAT.sketch);
  usage.status('idle', 0).user('Sketch the usage pane: the context, the tokens and the plan limits.');
  usage.text(
    'A first sketch: the context as a bar, the tokens as a small table, the limits with their times.',
  );
  usage.turn(6_100, 600, 300, 9_000, 0.03);
  usage.add('processExited', { exitCode: 0, stopRequested: false }, MINUTE).status('exited');
  endNow(world, sketch, usage);

  const tray = running(world, CHAT.tray);
  const port = new Script(CHAT.tray);
  port.user('Port the tray menu to the new launcher.');
  port.status('working', 30);
  port.text('I will start with the menu itself.');
  responded(port, 61_000, 38_000);
  port.tool('Read', 'read', { file_path: `${folder(LOONTAIL)}\\src\\tray.ts` }, null);
  endNow(world, tray, port);

  const invoice = running(world, CHAT.invoice);
  const rounding = new Script(CHAT.invoice);
  rounding.user('Make the invoice totals add up.');
  rounding.status('working', 30);
  rounding.text('Two things decide how the totals round.');
  rounding.card(currency()).status('needsYou');
  endNow(world, invoice, rounding);

  const audit = running(world, CHAT.audit);
  const nightly = new Script(CHAT.audit);
  nightly.user('Run the nightly audit of the ledger.');
  nightly.status('working', 30);
  nightly.text('Comparing every account with its entries.');
  responded(nightly, 388_000, 120_000);
  nightly.tool('Bash', 'bash', { command: 'npm run audit', description: 'Audit the ledger' }, null);
  if (world.flags.has('ref-workflow'))
    auditWorkflow(
      nightly,
      world.flags.has('ref-workflow-done')
        ? 'completed'
        : world.flags.has('ref-workflow-failed')
          ? 'failed'
          : null,
      world.flags.has('ref-workflow-flat'),
    );
  endNow(world, audit, nightly);
}

// ---- How a turn ends badly (flag `chat-failed:<cause>`) ----

/** What the CLI says, by the cause of a failed turn. */
const SAYS: Readonly<Record<string, string>> = {
  limit: 'You have reached your limit.',
  auth: 'Your session has expired.',
  overloaded: 'API Error: 529 Overloaded.',
  contextFull: 'Prompt is too long.',
  modelNotFound: 'There is no model claude-opus-5-5 for this account.',
  network: 'API Error: Connection error.',
  maxTurns: 'Reached the maximum number of turns (20).',
  budget: 'Reached the budget of $5.00.',
  start: 'No conversation found with session ID: 0b3f6d2e',
  other: 'An unexpected error occurred.',
};

/** The cause `chat-failed:<cause>` names; a limit without it. */
function failedCause(world: MockWorld): string {
  const flag = [...world.flags].find((f) => f.startsWith('chat-failed:'));
  return flag?.slice('chat-failed:'.length) || 'limit';
}

function failure(s: Script, now: number, cause: string): void {
  if (cause === 'exit') {
    s.add('processExited', {
      exitCode: 3221225477,
      stopRequested: false,
      error: 'thread main panicked at crates/runtime/src/host.rs:212',
    });
    return;
  }
  if (cause === 'limit')
    s.add('rateLimitUpdated', {
      status: 'rejected',
      resetsAt: next(now, 21, 0),
      utilization: 1,
      rateLimitType: 'five_hour',
    });
  s.add('turnFailed', {
    subtype: cause === 'maxTurns' ? 'error_max_turns' : 'error_during_execution',
    cause,
    message: SAYS[cause] ?? SAYS.other ?? '',
    ...(cause === 'limit' ? { limit: { resetsAt: next(now, 21, 0), window: 'five_hour' } } : {}),
    ...(cause === 'start' ? { startupFailureReason: 'conversationNotFound' } : {}),
    interrupted: false,
  });
}

// ---- A long turn (flag `chat-long`): the steps of one line are rows of the list ----

function longTurn(s: Script): void {
  s.user('Check every caller of resize across the crates.');
  s.status('working', 30);
  for (let i = 0; i < 2_000; i++) {
    const crate = ['runtime', 'pty', 'host', 'view'][i % 4] ?? 'runtime';
    if (i % 3 === 0)
      s.tool('Read', 'read', { file_path: file(`crates/${crate}/src/part_${i}.rs`) }, 'fn resize() {}', {
        ms: 40,
      });
    else if (i % 3 === 1)
      s.tool(
        'Grep',
        'search',
        { pattern: `resize_${i}`, path: file(`crates/${crate}`) },
        'part.rs:1:resize',
        {
          ms: 40,
        },
      );
    else s.tool('Bash', 'bash', { command: `cargo check -p ${crate}` }, 'Finished', { ms: 40 });
  }
  s.text('Every caller now goes through `size_for`; none of them passes a size of its own.');
  turnEnds(s, { ms: 412_000, contextTokens: 61_000, costUsd: 0.9 }, [[OPUS, 210_000]]);
  s.status('idle', 30);
}

export const reference: MockArea = {
  flags: {
    ref: 'the world of the approved picture: its projects, accounts and chats in place of the demo ones',
    moved: 'with ref: "Fix flaky migration" went on in the personal account after its first answer',
    'chat-long': 'with ref: "Clamp terminal resize" ends with a turn of 2,000 steps',
    worklog:
      'with ref: "Clamp terminal resize" ends with the turn of the work’s line: thoughts, two reads, an agent, an edit, a test run with its output',
    'worklog-live': 'with worklog: the test run of that turn still goes on',
    'worklog-failed': 'with worklog: a first test run of that turn fails before the edit',
    'chat-todos': 'with ref: the working chat has a checklist that moves',
    'chat-queue': 'with ref: a message waits in the working chat’s queue',
    'chat-context-low': 'with ref: 12 % of the working chat’s context is left',
    'chat-question': 'with ref: "Review hook responses" asks two questions in place of the command',
    'chat-plan': 'with ref: "Review hook responses" asks to approve a plan',
    'chat-elicitation': 'with ref: an MCP server of "Review hook responses" asks to fill in a form',
    'chat-diff-card': 'with ref: "Review hook responses" asks to edit a file',
    'chat-mcp-card': 'with ref: "Review hook responses" asks to use a tool of an MCP server',
    'chat-guard': 'with ref: "Review hook responses" asks to run a command with hidden characters',
    'ref-workflow':
      'with ref: "Nightly audit" runs a workflow in the background, in the second of its three phases',
    'ref-workflow-done':
      'with ref-workflow: the workflow completed, each phase done with its agents and time',
    'ref-workflow-failed':
      'with ref-workflow: the workflow failed in its second phase, one of its agents with the reason',
    'ref-workflow-flat': 'with ref-workflow: its script names no phase; only its agents are counted',
  },
  reference: (world) => {
    world.projects = [ATLAS, LOONTAIL, BILLING, ADMIN].map((id) => ({
      id,
      name: id,
      path: folder(id),
      missing: false,
    }));
    world.trusted = new Set(world.projects.map((p) => p.id));
    world.chats = CHATS.map((c) => ({ ...c, status: { ...c.status } }) as MockChat);
    if (world.flags.has('moved')) {
      const moved = world.chats.find((c) => c.id === CHAT.limit);
      if (moved) moved.profileId = ACCOUNT.P;
    }
    const clamping = world.flags.has('worklog-live')
      ? world.chats.find((c) => c.id === CHAT.done)
      : undefined;
    if (clamping) clamping.status = { state: 'working' };
    accounts(world);
    histories(world);
    // A result the user has not seen, and the files picked before, in the + menu's order.
    ui.resultArrived(CHAT.done);
    for (const path of [...REFERENCE_PICKED].reverse()) rememberFile(ATLAS, { base: ROOT, path });
  },
  afterAttach: (world, s) => {
    if (world.flags.has('ref') && s.chat.id === CHAT.working) report(s);
    const ended = world.flags.has('ref-workflow-done') || world.flags.has('ref-workflow-failed');
    if (world.flags.has('ref-workflow') && !ended && s.chat.id === CHAT.audit)
      s.emit(
        'taskProgress',
        {
          taskId: AUDIT_ID,
          runId: 'wf_ref_audit',
          usage: { tokens: 142_300, toolUses: 3, durationMs: 27_000 },
          // A workflow's progress names no tool: its phases, the second of three at work.
          lastTool: null,
          description: null,
          summary: null,
          workflow: world.flags.has('ref-workflow-flat')
            ? { phases: [], agents: AUDIT_FLAT_NOW }
            : workflowRows(AUDIT_NOW, Date.now() - 27_000, 12_000),
        },
        { transient: true },
      );
  },
};
