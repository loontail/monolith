// DEV ONLY. Chat rows in the dev mocks: a call waiting for approval, a long Write whose
// input streams, the named rows of the 2.1.330 tools (Workflow, Skill with a forked child,
// schedules, worktrees, messages, findings, the checklist, a web search with links, a
// web-fetch agent), denials without a card, the classifier-charges notice, warning notes,
// and edits folded into one group. Each flag adds a turn at the end of m1. Texts and paths
// are the mocks' (placeholders).

import type { Value } from '$lib/ipc/client';
import { permissionCard } from './cards';
import type { MockArea } from './registry';
import { p, Script } from './script';
import type { MockSession } from './world';

const CLASSIFIER =
  "We're changing auto mode to no longer charge for classifier requests in Claude Code. However, this session isn't eligible.";

/** A call that waits on its card: the card's payload names the call. */
function waiting(now: number): Script {
  const s = new Script('m1-wait');
  s.status('idle', 0);
  s.user('Run the bridge tests once more, then summarise the failures.');
  s.status('working');
  s.tool('Read', 'read', { file_path: p('crates/monolith-bridge/src/respond.rs') }, '…');
  const id = s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p monolith-bridge', description: 'Run the tests' },
    null,
  );
  const card = permissionCard('m1', now);
  s.card({
    ...card,
    id: 'mr-wait',
    payload: { ...(card.payload as Record<string, Value>), toolUseId: id },
  });
  s.status('needsYou', 10);
  return s;
}

/** The 2.1.330 tools, each with its own row, and a page fetched by web-fetch. */
function named(): Script {
  const s = new Script('m1-named');
  s.status('idle', 0);
  s.user('Audit the routes with a workflow, review the bridge, and check again in ten minutes.');
  s.status('working');
  // A forked skill: its own text and calls run inside the Skill row.
  s.add('toolCallStarted', {
    toolUseId: 'm1-named-skill',
    name: 'Skill',
    kind: 'skill',
    input: { skill: 'review', args: 'the bridge hook responses' },
  });
  s.add('agentText', {
    messageId: 'm1-named-sk',
    blockIndex: 0,
    text: 'Reviewing the hook responses.',
    parentToolUseId: 'm1-named-skill',
  });
  s.tool('Read', 'read', { file_path: p('crates/monolith-bridge/src/respond.rs') }, '…', {
    parent: 'm1-named-skill',
  });
  s.add('toolCallFinished', {
    toolUseId: 'm1-named-skill',
    result: { text: 'Launching skill: review', truncated: false, bytes: 23 },
  });
  s.add('toolCallStarted', {
    toolUseId: 'm1-named-wf',
    name: 'Workflow',
    kind: 'workflow',
    input: { name: 'audit-routes', args: { scope: 'apps/desktop' } },
  });
  s.add('toolCallFinished', {
    toolUseId: 'm1-named-wf',
    result: { text: 'Workflow audit-routes started in the background.', truncated: false, bytes: 48 },
    structured: {
      v: 1,
      kind: 'workflow',
      tool: 'Workflow',
      status: 'async_launched',
      workflowName: 'audit-routes',
    },
  });
  s.tool(
    'WebSearch',
    'web',
    { query: 'tauri 2 webview2 cdp port' },
    'Web search results for query: "tauri 2 webview2 cdp port"\n\nLinks: [{"title":"WebView2 browser flags","url":"https://learn.microsoft.com/microsoft-edge/webview2/concepts/webview-features-flags"},{"title":"Tauri 2 configuration","url":"https://v2.tauri.app/reference/config/"},{"title":"Debugging WebView2","url":"https://learn.microsoft.com/microsoft-edge/webview2/how-to/debug"}]\n\nThe port comes from --remote-debugging-port.',
  );
  s.subagent(
    'web-fetch',
    'Fetch the Tauri config reference',
    (parent) => {
      s.text('The reference lists `app.windows[].additionalBrowserArgs`.', { parent });
    },
    'The config reference documents `additionalBrowserArgs` per window.',
    { prompt: 'Read https://v2.tauri.app/reference/config/ and find the browser arguments.' },
  );
  s.tool('EnterWorktree', 'worktree', { name: 'audit-routes' }, 'Entered the worktree.');
  s.tool(
    'SendMessage',
    'message',
    { to: 'reviewer', message: 'The audit runs; I will report back.' },
    'Sent.',
  );
  s.tool(
    'ReportFindings',
    'findings',
    {
      findings: [
        { file: 'src/routes/+page.ts', summary: 'Unused load', failure_scenario: 'none' },
        { file: 'src/lib/ipc.ts', summary: 'Unchecked result', failure_scenario: 'a crash' },
      ],
    },
    'Reported.',
  );
  // The task tools come deferred: ToolSearch loads them first (2.1.331, b2-resume), its result
  // names what it loaded; found by words, it names them too.
  s.tool('ToolSearch', 'search', { query: 'select:TaskCreate,TaskUpdate', max_results: 2 }, '', {
    structured: {
      kind: 'toolSearch',
      tool: 'ToolSearch',
      matches: ['TaskCreate', 'TaskUpdate'],
      query: 'select:TaskCreate,TaskUpdate',
    },
  });
  s.tool('ToolSearch', 'search', { query: 'notebook jupyter', max_results: 5 }, '', {
    structured: {
      kind: 'toolSearch',
      tool: 'ToolSearch',
      matches: ['NotebookEdit'],
      query: 'notebook jupyter',
    },
  });
  s.tool(
    'TaskCreate',
    'checklist',
    { subject: 'Fix the unchecked IPC result', description: 'd' },
    'Task #4 created successfully: Fix the unchecked IPC result',
    {
      structured: {
        kind: 'task',
        tool: 'TaskCreate',
        task: { id: '4', subject: 'Fix the unchecked IPC result' },
      },
    },
  );
  s.tool('TaskUpdate', 'checklist', { taskId: '4', status: 'completed' }, 'Updated task #4 status', {
    structured: {
      kind: 'task',
      tool: 'TaskUpdate',
      success: true,
      taskId: '4',
      updatedFields: ['status'],
      statusChange: { from: 'pending', to: 'completed' },
    },
  });
  s.tool(
    'CronCreate',
    'schedule',
    { cron: '*/30 * * * *', prompt: 'Check the audit', recurring: true },
    'Scheduled.',
  );
  s.tool(
    'ScheduleWakeup',
    'schedule',
    { delaySeconds: 600, reason: 'the workflow still runs', prompt: 'Check the audit' },
    'Wakeup scheduled.',
  );
  s.tool('PushNotification', 'notify', { message: 'The route audit started.', status: 'proactive' }, 'Sent.');
  s.text('The audit runs in the background; I will look again in ten minutes.');
  s.turn(14_000, 900, 420, 30_000, 0.05);
  s.status('idle');
  return s;
}

/** Calls denied without a card: auto mode on a call's row, and a rule with no row. */
function denied(): Script {
  const s = new Script('m1-denied');
  s.status('idle', 0);
  s.user('Clean the old build folder and read the .env to check the port.');
  s.status('working');
  const id = s.tool(
    'Bash',
    'bash',
    { command: 'rm -rf ../build', description: 'Remove the old build' },
    null,
  );
  s.add('permissionDenied', {
    toolUseId: id,
    toolName: 'Bash',
    reasonType: 'classifier',
    reason: 'The command deletes files outside the working directory',
    message: 'Permission to use Bash has been denied by auto mode.',
  });
  s.add('toolCallFailed', { toolUseId: id, error: 'Permission to use Bash has been denied by auto mode.' });
  s.add('permissionDenied', {
    toolUseId: 'm1-denied-env',
    toolName: 'Read',
    reasonType: 'rule',
    reason: 'Read(./.env) is in the deny rules (projectSettings)',
    message: 'Permission to use Read has been denied because a deny rule matches.',
  });
  // A call that failed: its sign says so, in red.
  s.tool('Read', 'read', { file_path: p('build/port.txt') }, { error: 'File does not exist.' });
  s.text('Both were denied: auto mode kept the build folder, and a rule keeps `.env` closed.');
  s.turn(4_000, 300, 120, 9_000, 0.01);
  s.status('idle');
  return s;
}

/** The classifier-charges notice, sent twice and shown once. */
function classifier(): Script {
  const s = new Script('m1-classifier');
  s.status('idle', 0);
  s.user('Run the linter in auto mode.');
  s.status('working');
  s.add('notification', {
    message: CLASSIFIER,
    level: 'warning',
    source: 'informational',
    code: 'classifierCharges',
  });
  s.tool('Bash', 'bash', { command: 'pnpm lint' }, 'All files pass.');
  s.add('notification', {
    message: CLASSIFIER,
    level: 'warning',
    source: 'informational',
    code: 'classifierCharges',
  });
  s.text('The linter passes.');
  s.turn(3_000, 200, 60, 8_000, 0.01);
  s.status('idle');
  return s;
}

/** Warning notes: one per code and process, a repeat counted. */
function warnings(): Script {
  const s = new Script('m1-warnings');
  s.status('idle', 0);
  s.user('Continue with the refactor.');
  s.status('working');
  s.add('warning', {
    code: 'runtimeFilesChanged',
    message: 'Monolith runtime files changed while the chat ran; stop the chat to be safe.',
  });
  s.add('warning', { code: 'lineTooLong', message: 'A line from Claude Code was too long and was dropped.' });
  s.add('warning', { code: 'lineTooLong', message: 'A line from Claude Code was too long and was dropped.' });
  s.add('warning', { code: 'lineTooLong', message: 'A line from Claude Code was too long and was dropped.' });
  s.add('warning', {
    code: 'unknownMessage',
    type: 'system/something_new',
    message: 'Claude Code sent a message type Monolith does not know (system/something_new); it is ignored.',
  });
  s.add('warning', { code: 'creditsRequired', message: "The plan's included usage is used up." });
  s.text('Stopped here: the plan usage is used up.');
  s.turn(2_000, 100, 40, 8_000, 0.0);
  s.status('idle');
  return s;
}

const SESSION_OLD = 'let size = COORD { X: cols as i16, Y: rows as i16 };';
const SESSION_NEW = [
  'let cols = cols.clamp(2, MAX_COLS);',
  'let rows = rows.clamp(1, MAX_ROWS);',
  'let size = COORD { X: cols as i16, Y: rows as i16 };',
].join('\n');

/** Consecutive edits folded into "Edited 3 files +n −m". */
function edits(): Script {
  const s = new Script('m1-edits');
  s.status('idle', 0);
  s.user('Clamp the size and export the limits.');
  s.status('working');
  s.tool(
    'Edit',
    'edit',
    { file_path: p('crates/monolith-pty/src/session.rs'), old_string: SESSION_OLD, new_string: SESSION_NEW },
    'ok',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/monolith-pty/src/lib.rs'),
      old_string: 'pub use session::Session;',
      new_string: 'pub use session::{Session, MAX_COLS, MAX_ROWS};',
    },
    'ok',
  );
  s.tool(
    'Write',
    'write',
    {
      file_path: p('crates/monolith-pty/tests/resize.rs'),
      content: 'use monolith_pty::{MAX_COLS, MAX_ROWS};\n\n#[test]\nfn clamps() {}\n',
    },
    'ok',
  );
  s.tool('Bash', 'bash', { command: 'cargo test -p monolith-pty' }, 'test result: ok. 3 passed', {
    ms: 4200,
  });
  s.text('Clamped, exported and covered by a test.');
  s.turn(9_000, 600, 220, 20_000, 0.03);
  s.status('idle');
  return s;
}

/** A long Write whose input streams for a while, live. */
function writing(s: MockSession): void {
  const live = new Script('m1-writing');
  live.status('working', 20);
  const id = 'm1-writing-w';
  live.add(
    'toolInputProgress',
    {
      toolUseId: id,
      name: 'Write',
      kind: 'write',
      messageId: 'm1-writing-m',
      blockIndex: 1,
      bytes: 0,
      started: true,
    },
    200,
    { transient: true, itemId: id },
  );
  for (let kb = 1; kb <= 60; kb++)
    live.add('toolInputProgress', { toolUseId: id, bytes: kb * 1024 }, 120, { transient: true, itemId: id });
  live.add('toolCallStarted', {
    toolUseId: id,
    name: 'Write',
    kind: 'write',
    input: { file_path: p('docs/design/long-notes.md'), content: '# Notes\n\n…' },
  });
  live.add(
    'toolCallFinished',
    { toolUseId: id, result: { text: 'File created.', truncated: false, bytes: 13 } },
    300,
  );
  s.emit(
    'userPrompt',
    { text: 'Write the long design notes into docs/design/long-notes.md.', attachments: [] },
    {
      itemId: 'm1-writing-u',
    },
  );
  s.play(live);
}

export const rows: MockArea = {
  flags: {
    'rows-waiting': 'm1 ends with a Bash call waiting for its approval card (E8)',
    'rows-writing': 'm1 streams a long Write input when opened (Writing… KB, E3)',
    'rows-named': 'm1 shows the 2.1.330 tool rows: Workflow, Skill, schedules, worktree, web (E10, G18, G19)',
    'rows-denied': 'm1 shows calls denied without a card (auto mode and a rule) and a call that failed',
    'rows-classifier': 'm1 shows the auto-mode classifier-charges notice (sent twice, shown once)',
    'rows-warnings': 'm1 shows warning notes, a repeat counted (BT-05)',
    'rows-edits': 'm1 shows consecutive edits folded into one group (P1-7)',
  },
  seed: (world) => {
    const f = world.flags;
    const m1 = world.session(world.chat('m1'));
    if (f.has('rows-named')) m1.record(named());
    if (f.has('rows-denied')) m1.record(denied());
    if (f.has('rows-classifier')) m1.record(classifier());
    if (f.has('rows-warnings')) m1.record(warnings());
    if (f.has('rows-edits')) m1.record(edits());
    if (f.has('rows-waiting')) m1.record(waiting(world.now));
  },
  afterAttach: (world, s) => {
    if (s.chat.id !== 'm1' || s.handlers.length !== 1) return;
    if (world.flags.has('rows-writing')) writing(s);
  },
};
