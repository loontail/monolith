// W2-05 in the timeline: rows that wait for approval (E8), provisional rows of a streaming
// input (E3), named rows for the 2.1.330 tools (E10), children of a non-Task row (G19),
// denials without a card, warning notes (BT-05), the classifier notice, withdrawn replies
// (P13), exact thinking times (CU-09), todo rows only on a change (P2-2), edit groups
// (P1-7), web rows (D6), web-fetch agents (G18) and the attach-failed tail (CU-20).

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import {
  ChatTimeline,
  chatRows,
  DenialItem,
  editSummary,
  NoticeItem,
  SubagentItem,
  TextItem,
  ThinkingItem,
  ToolItem,
  TurnItem,
} from './timeline.svelte';
import { fetchTarget, groupKind, toolStatus, toolView, webLinks, type ToolLike } from './tools';
import { tailRow } from './view';

let seq = 0;
const VARIANTS = new Set([
  'userPrompt',
  'agentText',
  'agentThinking',
  'toolCallStarted',
  'toolCallFinished',
  'toolCallFailed',
  'interactionOpened',
  'interactionAnswered',
  'interactionClosed',
  'turnCompleted',
  'notification',
  'warning',
  'processStarted',
  'processExited',
  'toolInputProgress',
  'permissionDenied',
]);

function ev(
  kind: string,
  payload: Record<string, Value> = {},
  extra: Partial<SessionEvent> = {},
): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: VARIANTS.has(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

function timeline(): ChatTimeline {
  return new ChatTimeline((run) => run());
}

const started = (
  id: string,
  name: string,
  kind: string,
  input: Record<string, Value> = {},
  parent?: string,
) =>
  ev('toolCallStarted', { toolUseId: id, name, kind, input, ...(parent ? { parentToolUseId: parent } : {}) });
const finished = (id: string, text = 'ok', structured?: Record<string, Value>) =>
  ev('toolCallFinished', {
    toolUseId: id,
    result: { text, truncated: false, bytes: text.length },
    ...(structured ? { structured: { v: 1, ...structured } } : {}),
  });
const card = (id: string, toolUseId: string): Value => ({
  id,
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Bash',
  payload: { toolName: 'Bash', toolInput: { command: 'cargo test' }, toolUseId },
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
});
const tool = (t: ChatTimeline, key: string) => t.get(key) as ToolItem;
const view = (name: string, kind: string, input: Record<string, Value>, extra: Partial<ToolLike> = {}) =>
  toolView(
    { name, kind: kind as ToolLike['kind'], input, phase: 'done', result: null, mcpServer: null, ...extra },
    null,
  );

describe('a call a card asks about (E8)', () => {
  it('reads "Waiting for approval" while the card is open, then runs', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'test it' }),
        started('t1', 'Bash', 'bash', { command: 'cargo test' }),
        ev('interactionOpened', { request: card('c1', 't1') }),
      ),
    );
    expect(tool(t, 't1').waiting).toBe(true);
    expect(toolStatus(tool(t, 't1'))).toBe('waiting');
    t.apply(events(ev('interactionAnswered', { requestId: 'c1', optionId: 'allow-once' })));
    expect(tool(t, 't1').waiting).toBe(false);
    expect(toolStatus(tool(t, 't1'))).toBe('running');
    t.apply(events(finished('t1')));
    expect(toolStatus(tool(t, 't1'))).toBe('done');
  });

  it('waits also when the card came before the row, and stops waiting when it closes', () => {
    const t = timeline();
    t.apply(events(ev('interactionOpened', { request: card('c2', 't2') }), started('t2', 'Bash', 'bash')));
    expect(tool(t, 't2').waiting).toBe(true);
    t.apply(events(ev('interactionClosed', { requestId: 'c2', reason: 'cancelled' })));
    expect(tool(t, 't2').waiting).toBe(false);
    // A process exit settles the row: no longer waiting.
    t.apply(events(started('t3', 'Read', 'read'), ev('interactionOpened', { request: card('c3', 't3') })));
    t.apply(events(ev('processExited', { exitCode: 0, stopRequested: true })));
    expect(tool(t, 't3').waiting).toBe(false);
  });

  it('keeps a waiting read out of an Explored group, so the row says it waits', () => {
    const t = timeline();
    t.apply(
      events(
        started('r1', 'Read', 'read', { file_path: 'a' }),
        finished('r1'),
        started('r2', 'Read', 'read', { file_path: 'b' }),
        ev('interactionOpened', { request: card('c4', 'r2') }),
      ),
    );
    const rows = chatRows(t.items);
    expect(rows.filter((r) => r.kind === 'group')).toEqual([]);
    expect(rows.map((r) => r.key)).toContain('r2');
  });
});

describe('a call whose input still streams (E3)', () => {
  const input = (extra: Record<string, Value>) => ev('toolInputProgress', extra, { seq: 0 });

  it('shows a provisional row with the bytes so far, upgraded by its call', () => {
    const t = timeline();
    t.apply(events(ev('userPrompt', { text: 'write it' })));
    t.apply(
      events(
        input({
          toolUseId: 'w1',
          name: 'Write',
          kind: 'write',
          messageId: 'm1',
          blockIndex: 1,
          bytes: 0,
          started: true,
        }),
      ),
    );
    const row = tool(t, 'w1');
    expect(row.provisional).toBe(true);
    expect(toolStatus(row)).toBe('writing');
    t.apply(events(input({ toolUseId: 'w1', bytes: 12_288 })));
    expect(row.inputBytes).toBe(12_288);
    t.apply(events(started('w1', 'Write', 'write', { file_path: 'C:\\p\\a.md', content: 'x' })));
    expect(tool(t, 'w1')).toBe(row);
    expect(row.provisional).toBe(false);
    expect(row.input).toEqual({ file_path: 'C:\\p\\a.md', content: 'x' });
    expect(toolStatus(row)).toBe('running');
    expect(t.items.filter((i) => i.kind === 'tool')).toHaveLength(1);
  });

  it('opens none for agents, plans and questions; one cut off reads as stopped', () => {
    const t = timeline();
    for (const [id, kind] of [
      ['a', 'task'],
      ['p', 'plan'],
      ['q', 'question'],
    ])
      t.apply(events(input({ toolUseId: id, name: 'X', kind, bytes: 0, started: true })));
    expect(t.items).toEqual([]);
    t.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        input({ toolUseId: 'e1', name: 'Edit', kind: 'edit', bytes: 0, started: true }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
      ),
    );
    expect(toolStatus(tool(t, 'e1'))).toBe('stopped');
  });
});

describe('the 2.1.330 tools have rows of their own (E10 = P25)', () => {
  it('reads every new kind from its name when an older payload has no kind', () => {
    const kinds = [
      ['Workflow', 'workflow'],
      ['Skill', 'skill'],
      ['SendMessage', 'message'],
      ['SendToProjectSession', 'message'],
      ['ScheduleWakeup', 'schedule'],
      ['CronCreate', 'schedule'],
      ['RemoteTrigger', 'schedule'],
      ['EnterWorktree', 'worktree'],
      ['ListAgents', 'agents'],
      ['PushNotification', 'notify'],
      ['ReportFindings', 'findings'],
      ['TaskCreate', 'checklist'],
    ];
    for (const [name, kind] of kinds) {
      const e = chatEvent(ev('toolCallStarted', { toolUseId: name, name, input: {} }));
      expect(e && e.type === 'toolStarted' ? e.kind : null, name).toBe(kind);
    }
  });

  it('names what each call did', () => {
    expect(view('Skill', 'skill', { skill: '/review', args: 'the bridge responses' })).toMatchObject({
      verb: 'tool.skill.done',
      target: 'review',
      detail: 'the bridge responses',
    });
    expect(
      view('Workflow', 'workflow', {
        script: "export const meta = { name: 'audit-routes', description: 'x' };",
      }),
    ).toMatchObject({ verb: 'tool.workflow.done', target: 'audit-routes' });
    expect(
      view(
        'Workflow',
        'workflow',
        { name: 'w' },
        {
          result: {
            text: '',
            truncated: false,
            bytes: 0,
            structured: {
              v: 1,
              kind: 'workflow',
              tool: 'Workflow',
              status: 'async_launched',
              workflowName: 'deep-review',
            },
          },
        },
      ),
    ).toMatchObject({
      verb: 'tool.workflow.started',
      target: 'deep-review',
      note: { key: 'tool.note.inBackground' },
    });
    expect(view('ScheduleWakeup', 'schedule', { delaySeconds: 600, reason: 'the build runs' })).toMatchObject(
      {
        verb: 'tool.wakeup.done',
        note: { key: 'tool.note.inMinutes', count: 10 },
        detail: 'the build runs',
      },
    );
    expect(view('ScheduleWakeup', 'schedule', { stop: true })).toMatchObject({ verb: 'tool.loopEnd.done' });
    expect(
      view('CronCreate', 'schedule', { cron: '*/5 * * * *', prompt: 'check', recurring: false }),
    ).toMatchObject({
      verb: 'tool.cron.done',
      target: '*/5 * * * *',
      note: { key: 'tool.note.once' },
    });
    expect(view('CronDelete', 'schedule', { id: 'job-1' })).toMatchObject({
      verb: 'tool.cronDelete.done',
      target: 'job-1',
    });
    expect(view('EnterWorktree', 'worktree', { name: 'fix-login' })).toMatchObject({
      verb: 'tool.worktreeEnter.done',
      target: 'fix-login',
    });
    expect(view('ExitWorktree', 'worktree', { action: 'remove' })).toMatchObject({
      verb: 'tool.worktreeExit.done',
      note: { key: 'tool.note.worktreeRemoved' },
    });
    expect(
      view('SendMessage', 'message', { to: 'reviewer', message: 'Look at the diff\nplease' }),
    ).toMatchObject({
      verb: 'tool.message.done',
      target: 'reviewer',
      detail: 'Look at the diff',
    });
    expect(view('ListAgents', 'agents', {})).toMatchObject({ verb: 'tool.agents.done', target: '' });
    expect(view('PushNotification', 'notify', { message: 'Build done', status: 'proactive' })).toMatchObject({
      verb: 'tool.notify.done',
      detail: 'Build done',
    });
    expect(view('ReportFindings', 'findings', { findings: [{}, {}] })).toMatchObject({
      verb: 'tool.findings.done',
      note: { key: 'tool.note.findings', count: 2 },
    });
    expect(view('TaskCreate', 'checklist', { subject: 'Fix the test', description: 'd' })).toMatchObject({
      verb: 'tool.taskCreate.done',
      detail: 'Fix the test',
    });
    expect(view('TaskUpdate', 'checklist', { taskId: '3', status: 'completed' })).toMatchObject({
      verb: 'tool.taskUpdate.done',
      target: '#3',
      note: { key: 'tool.note.task.completed' },
    });
    expect(view('TaskStop', 'bash', { task_id: 'bash_1' })).toMatchObject({
      verb: 'tool.taskStop.done',
      target: 'bash_1',
    });
    // Running verbs.
    expect(view('Skill', 'skill', { skill: 'x' }, { phase: 'running' }).verb).toBe('tool.skill.running');
  });
});

describe('children of a call that is not a subagent (G19)', () => {
  it('attach to the Skill row without replacing it, and the row finishes', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'review' }),
        started('s1', 'Skill', 'skill', { skill: 'review' }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Reviewing', parentToolUseId: 's1' }),
        started('r1', 'Read', 'read', { file_path: 'a' }, 's1'),
        finished('r1'),
        finished('s1', 'Launching skill: review'),
      ),
    );
    const skill = tool(t, 's1');
    expect(skill).toBeInstanceOf(ToolItem);
    expect(t.items.filter((i) => i.kind === 'subagent')).toEqual([]);
    expect(t.items.filter((i) => i.kind === 'tool').map((i) => i.key)).toEqual(['s1']);
    expect(skill.children.map((c) => c.kind)).toEqual(['text', 'tool']);
    expect(skill.toolCount).toBe(1);
    expect(skill.phase).toBe('done');
    // Keys stay unique in the list.
    const keys = chatRows(t.items).map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('denials without a card (W2-05)', () => {
  const denied = (id: string | null, reasonType: string, reason: string, kind = 'permissionDenied') =>
    ev(kind, {
      toolUseId: id,
      toolName: 'Bash',
      reasonType,
      reason,
      message: 'Permission to use Bash has been denied.',
    });

  it('a permission_denied frame from auto mode turns the call into one denial row', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'clean' }),
        started('d1', 'Bash', 'bash', { command: 'rm -rf ../build' }),
        denied('d1', 'classifier', 'Deletes files outside the project'),
        ev('toolCallFailed', { toolUseId: 'd1', error: 'Permission to use Bash has been denied.' }),
      ),
    );
    const row = tool(t, 'd1');
    expect(row.denial).toEqual({
      by: 'autoMode',
      reason: 'Deletes files outside the project',
      message: 'Permission to use Bash has been denied.',
      hiddenCharacters: false,
    });
    expect(toolStatus(row)).toBe('denied');
    const rows = chatRows(t.items);
    expect(
      rows.filter((r) => r.kind === 'item' && (r.item.kind === 'tool' || r.item.kind === 'denial')),
    ).toHaveLength(1);
  });

  it('a rule denial without a row stands alone; the earlier `other` shape still reads', () => {
    const t = timeline();
    t.apply(events(denied('x9', 'rule', 'Read(./.env) is in the deny rules')));
    const item = t.items[0] as DenialItem;
    expect(item).toBeInstanceOf(DenialItem);
    expect(item.denial.by).toBe('rule');
    const legacy = chatEvent(
      ev(
        'permissionDenied',
        { toolUseId: 'y', toolName: 'Read', message: 'no', reason: 'classifier' },
        {
          kind: { type: 'other', value: 'permissionDenied' },
        },
      ),
    );
    expect(legacy).toMatchObject({ type: 'denied', denial: { by: 'autoMode', reason: '', message: 'no' } });
  });
});

describe('warning notes (BT-05)', () => {
  const warning = (code: string, message: string | null = `${code} happened`) =>
    ev('warning', { code, message });

  it('one note per code and process, repeats counted, and none for inputNotSent', () => {
    const t = timeline();
    t.apply(
      events(
        warning('runtimeFilesChanged', 'Runtime files changed; stop the chat to be safe.'),
        warning('runtimeFilesChanged'),
        warning('assistantError', 'Claude Code reported an error: billing_error'),
        warning('inputNotSent'),
      ),
    );
    const notes = t.items.filter((i): i is NoticeItem => i instanceof NoticeItem);
    expect(notes.map((n) => [n.code, n.count, n.level])).toEqual([
      ['runtimeFilesChanged', 2, 'warning'],
      ['assistantError', 1, 'warning'],
    ]);
    expect(notes[0]?.text).toBe('Runtime files changed; stop the chat to be safe.');
    // A new process may warn again.
    t.apply(events(ev('processStarted', {}), warning('runtimeFilesChanged')));
    expect(t.items.filter((i) => i instanceof NoticeItem && i.code === 'runtimeFilesChanged')).toHaveLength(
      2,
    );
    // An unknown frame is a quiet note.
    t.apply(events(warning('unknownMessage')));
    expect((t.items.at(-1) as NoticeItem).level).toBe('info');
  });
});

describe('the auto-mode classifier notice (ux-patterns 3 item 1)', () => {
  it('shows once per chat, across its processes', () => {
    const t = timeline();
    const notice = () =>
      ev('notification', {
        message: "We're changing auto mode to no longer charge for classifier requests…",
        level: 'warning',
        source: 'informational',
        code: 'classifierCharges',
      });
    t.apply(events(notice(), ev('processStarted', {}), notice(), notice()));
    const shown = t.items.filter((i) => i instanceof NoticeItem && i.notice === 'classifier');
    expect(shown).toHaveLength(1);
  });
});

describe('a reply the CLI withdrew (P13)', () => {
  it('is marked, and Copy leaves it out', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'q' }),
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: "I can't help" }),
        ev('messagesRetracted', { itemIds: ['m1:0'], reason: 'refusalFallback' }),
        ev('agentText', { messageId: 'm2', blockIndex: 0, text: 'Here it is' }),
        ev('turnCompleted', { durationMs: 1, usage: {} }),
      ),
    );
    expect((t.get('t:m1:0') as TextItem).retracted).toBe('refusalFallback');
    expect((t.items.at(-1) as TurnItem).answer).toBe('Here it is');
  });
});

describe('thinking times (CU-09)', () => {
  it('uses the block’s own start and length, also in a replay without deltas', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'why' }, { ts: 1000 }),
        ev(
          'agentThinking',
          { messageId: 'm1', blockIndex: 0, text: '', redacted: false, startedAt: 2000, durationMs: 8400 },
          { ts: 12_000 },
        ),
      ),
    );
    const item = t.get('th:m1:0') as ThinkingItem;
    expect(item.startedAt).toBe(2000);
    expect((item.endedAt ?? 0) - item.startedAt).toBe(8400);
  });
});

describe('rows and groups', () => {
  const todo = (id: string, status: string) =>
    started(id, 'TodoWrite', 'todo', { todos: [{ content: 'A', activeForm: 'Doing A', status }] });

  it('shows a todo row only when the list changes (ux-audit P2-2)', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'a' }),
        todo('x1', 'pending'),
        ev('userPrompt', { text: 'b' }),
        todo('x2', 'pending'),
        ev('userPrompt', { text: 'c' }),
        todo('x3', 'completed'),
      ),
    );
    expect(
      chatRows(t.items)
        .filter((r) => r.kind === 'item' && r.item.kind === 'tool')
        .map((r) => r.key),
    ).toEqual(['x1', 'x3']);
  });

  it('folds consecutive edits into "Edited 3 files +n −m" (ux-audit P1-7)', () => {
    const t = timeline();
    t.apply(
      events(
        started('e1', 'Edit', 'edit', { file_path: 'C:\\p\\a.rs', old_string: 'a', new_string: 'b\nc' }),
        finished('e1'),
        started('e2', 'Write', 'write', { file_path: 'C:\\p\\b.rs', content: 'x\ny' }),
        finished('e2'),
        started('e3', 'Edit', 'edit', { file_path: 'C:\\p\\A.rs', old_string: 'q', new_string: 'r' }),
        finished('e3'),
        started('r1', 'Read', 'read', { file_path: 'C:\\p\\c.rs' }),
        finished('r1'),
      ),
    );
    const rows = chatRows(t.items);
    expect(rows.map((r) => (r.kind === 'group' ? `group:${r.group}` : r.key))).toEqual(['group:edit', 'r1']);
    const group = rows[0];
    if (group?.kind !== 'group') throw new Error('no group');
    const summary = editSummary(group.tools);
    expect(summary.files).toBe(2);
    expect(summary.added).toBeGreaterThan(0);
    expect(summary.removed).toBeGreaterThan(0);
    expect(groupKind('read')).toBe('explore');
    expect(groupKind('bash')).toBeNull();
  });
});

describe('web rows (cli-features D6, orchestration G18)', () => {
  it('reads a search’s result links and count', () => {
    const text =
      'Web search results for query: "svelte runes"\n\nLinks: [{"title":"Runes [docs]","url":"https://svelte.dev/docs/runes"},{"title":"x","url":"javascript:alert(1)"},{"url":"https://example.com/a"}]\n\nSummary…';
    expect(webLinks(text)).toEqual([
      { title: 'Runes [docs]', url: 'https://svelte.dev/docs/runes' },
      { title: 'example.com', url: 'https://example.com/a' },
    ]);
    expect(webLinks('no links')).toEqual([]);
    expect(
      view(
        'WebSearch',
        'web',
        { query: 'svelte runes' },
        { result: { text, truncated: false, bytes: text.length } },
      ),
    ).toMatchObject({ target: 'svelte runes', note: { key: 'tool.note.results', count: 2 } });
    expect(view('WebFetch', 'web', { url: 'https://svelte.dev/docs', prompt: 'x' })).toMatchObject({
      verb: 'tool.fetch.done',
      target: 'svelte.dev',
      title: 'https://svelte.dev/docs',
    });
  });

  it('names the host a web-fetch agent fetches', () => {
    expect(
      fetchTarget({
        prompt: 'Read https://docs.rs/tokio/latest/tokio/, then summarise.',
        description: 'Fetch',
      }),
    ).toEqual({ host: 'docs.rs', url: 'https://docs.rs/tokio/latest/tokio/' });
    expect(fetchTarget({ prompt: 'no address' })).toBeNull();
    const t = timeline();
    t.apply(
      events(
        started('f1', 'Agent', 'task', {
          subagent_type: 'web-fetch',
          description: 'Fetch docs',
          prompt: 'https://a.io/x',
        }),
      ),
    );
    expect((t.get('f1') as SubagentItem).agentType).toBe('web-fetch');
  });
});

describe('a chat whose events could not be read (CU-20)', () => {
  it('ends in an attach-failed tail with Reload, not "Send a message to start"', () => {
    const facts = {
      state: null,
      running: false,
      refused: false,
      turnOpen: false,
      last: undefined,
      empty: true,
    };
    expect(tailRow(facts)).toMatchObject({ tail: 'empty' });
    expect(tailRow({ ...facts, attachFailed: true })).toMatchObject({ tail: 'attachFailed' });
  });
});
