// The steps of opened work over the timeline: calls that wait
// for approval, provisional calls of a streaming input, the words of every kind,
// children of a non-Task call, denials without a card, withdrawn replies, exact
// thinking times, groups of reads and searches and of edits, web calls,
// web-fetch agents, marks, answers, facts, a call's own time (without the wait for its card) and the
// file a step opens.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { i18n } from '$lib/i18n/index.svelte';
import type { CardEntry } from '$lib/stores/cards.svelte';
import {
  stepAnswer,
  stepCounts,
  stepFacts,
  stepFile,
  stepKeys,
  stepMark,
  stepOpens,
  stepSince,
  stepsOf,
  stepStart,
  stepTook,
  stepWords,
  type Step,
  type WorkItem,
} from './steps';
import { ChatTimeline, DenialItem, SubagentItem, TextItem, ThinkingItem, ToolItem } from './timeline.svelte';
import { fetchTarget, groupKind, toolView, webLinks, type ToolLike } from './tools';
import { splitTurns, turnRows } from './turns';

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
const call = (item: ToolItem): Step => ({ kind: 'call', key: item.key, item });
const mark = (item: ToolItem, entry?: CardEntry) => stepMark(call(item), entry);
const work = (t: ChatTimeline): WorkItem[] =>
  t.items.filter(
    (i): i is WorkItem =>
      i.kind === 'tool' || i.kind === 'thinking' || i.kind === 'subagent' || i.kind === 'denial',
  );
const words = (step: Step, cwd: string | null = null) => stepWords(step, i18n.t, cwd);
const facts = {
  open: { has: () => false },
  held: () => false,
  card: () => undefined,
  confirmed: () => false,
  live: () => null,
  waiting: () => false,
};
const view = (name: string, kind: string, input: Record<string, Value>, extra: Partial<ToolLike> = {}) =>
  toolView(
    { name, kind: kind as ToolLike['kind'], input, phase: 'done', result: null, mcpServer: null, ...extra },
    null,
  );

describe('a call a card asks about', () => {
  it('waits for you while the card is open, then runs', () => {
    const t = timeline();
    t.apply(
      events(
        ev('userPrompt', { text: 'test it' }),
        started('t1', 'Bash', 'bash', { command: 'cargo test' }),
        ev('interactionOpened', { request: card('c1', 't1') }),
      ),
    );
    expect(tool(t, 't1').waiting).toBe(true);
    expect(mark(tool(t, 't1'))).toBe('waits');
    t.apply(events(ev('interactionAnswered', { requestId: 'c1', optionId: 'allow-once' })));
    expect(tool(t, 't1').waiting).toBe(false);
    expect(mark(tool(t, 't1'))).toBe('working');
    t.apply(events(finished('t1')));
    expect(mark(tool(t, 't1'))).toBeNull();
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

  it('keeps a waiting read out of an Explored group, so its step says it waits', () => {
    const t = timeline();
    t.apply(
      events(
        started('r1', 'Read', 'read', { file_path: 'a' }),
        finished('r1'),
        started('r2', 'Read', 'read', { file_path: 'b' }),
        ev('interactionOpened', { request: card('c4', 'r2') }),
      ),
    );
    const steps = stepsOf(work(t));
    expect(steps.map((x) => `${x.kind}:${x.key}`)).toEqual(['call:r1', 'call:r2']);
    expect(mark(tool(t, 'r2'))).toBe('waits');
  });
});

describe('a call whose input still streams', () => {
  const input = (extra: Record<string, Value>) => ev('toolInputProgress', extra, { seq: 0 });

  it('shows a provisional step while its input streams, upgraded by its call', () => {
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
    expect(mark(row)).toBe('working');
    // What it will act on is not known yet, and it opens nothing.
    expect(words(call(row))).toEqual({ word: 'Writing', target: '', title: 'Write' });
    expect(stepOpens(call(row))).toBeNull();
    t.apply(events(input({ toolUseId: 'w1', bytes: 12_288 })));
    expect(row.inputBytes).toBe(12_288);
    t.apply(events(started('w1', 'Write', 'write', { file_path: 'C:\\p\\a.md', content: 'x' })));
    expect(tool(t, 'w1')).toBe(row);
    expect(row.provisional).toBe(false);
    expect(row.input).toEqual({ file_path: 'C:\\p\\a.md', content: 'x' });
    expect(mark(row)).toBe('working');
    expect(words(call(row)).target).toBe('a.md');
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
    expect(mark(tool(t, 'e1'))).toBe('stopped');
  });
});

describe('the 2.1.330 tools have rows of their own', () => {
  it('reads every kind the adapter sends', () => {
    for (const kind of [
      'workflow',
      'skill',
      'message',
      'schedule',
      'worktree',
      'agents',
      'notify',
      'findings',
      'checklist',
    ]) {
      const e = chatEvent(ev('toolCallStarted', { toolUseId: kind, name: kind, kind, input: {} }));
      expect(e && e.type === 'toolStarted' ? e.kind : null).toBe(kind);
    }
  });

  it('names what each call did, in one table of verbs', () => {
    expect(view('Skill', 'skill', { skill: '/review', args: 'the bridge responses' })).toMatchObject({
      verb: 'tool.use.done',
      target: 'review',
      title: 'review the bridge responses',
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
    ).toMatchObject({ verb: 'tool.workflow.done', target: 'deep-review' });
    expect(view('ScheduleWakeup', 'schedule', { delaySeconds: 600, reason: 'the build runs' })).toMatchObject(
      { verb: 'tool.schedule.done', target: 'the build runs' },
    );
    expect(view('ScheduleWakeup', 'schedule', { stop: true })).toMatchObject({ verb: 'tool.loopEnd.done' });
    expect(
      view('CronCreate', 'schedule', { cron: '*/5 * * * *', prompt: 'check', recurring: false }),
    ).toMatchObject({ verb: 'tool.schedule.done', target: 'check', title: 'check */5 * * * *' });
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
    ).toMatchObject({ verb: 'tool.message.done', target: 'reviewer' });
    expect(view('ListAgents', 'agents', {})).toMatchObject({ verb: 'tool.agents.done', target: '' });
    expect(view('PushNotification', 'notify', { message: 'Build done', status: 'proactive' })).toMatchObject({
      verb: 'tool.notify.done',
      target: 'Build done',
    });
    expect(view('ReportFindings', 'findings', { findings: [{}, {}] })).toMatchObject({
      verb: 'tool.findings.done',
      note: { key: 'tool.note.findings', count: 2 },
    });
    expect(view('TaskCreate', 'checklist', { subject: 'Fix the test' })).toMatchObject({
      verb: 'tool.plan.done',
      target: '',
    });
    expect(view('TaskStop', 'bash', { task_id: 'bash_1' })).toMatchObject({
      verb: 'tool.taskStop.done',
      target: 'bash_1',
    });
    // Running verbs, and every verb has its words.
    expect(view('Skill', 'skill', { skill: 'x' }, { phase: 'running' }).verb).toBe('tool.use.running');
    for (const kind of ['read', 'edit', 'write', 'bash', 'search', 'web', 'mcp', 'todo'] as const)
      for (const phase of ['running', 'done'] as const) {
        const { verb } = view('X', kind, {}, { phase });
        expect(i18n.t(verb), verb).not.toBe(verb);
      }
  });
});

describe('children of a call that is not a subagent', () => {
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
    // Keys stay unique in the list, and its steps open under it.
    const keys = splitTurns(t.items)
      .flatMap((turn) => turnRows(turn, { ...facts, last: true, running: false }))
      .map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(words(call(skill))).toMatchObject({ word: 'Used', target: 'review' });
  });
});

describe('denials without a card', () => {
  const denied = (id: string | null, reasonType: string, reason: string, kind = 'permissionDenied') =>
    ev(kind, {
      toolUseId: id,
      toolName: 'Bash',
      reasonType,
      reason,
      message: 'Permission to use Bash has been denied.',
    });

  it('a permission_denied frame from auto mode turns the call into one denied step', () => {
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
    expect(mark(row)).toBe('denied');
    expect(stepsOf(work(t)).map((x) => `${x.kind}:${x.key}`)).toEqual(['call:d1']);
  });

  it('a rule denial without a row stands alone', () => {
    const t = timeline();
    t.apply(events(denied('x9', 'rule', 'Read(./.env) is in the deny rules')));
    const item = t.items[0] as DenialItem;
    expect(item).toBeInstanceOf(DenialItem);
    expect(item.denial.by).toBe('rule');
    const [step] = stepsOf([item]);
    expect(step?.kind).toBe('denial');
    if (!step) throw new Error('no step');
    expect(stepMark(step)).toBe('denied');
    expect(words(step)).toMatchObject({ word: 'Used', target: 'Bash' });
    expect(stepOpens(step)).toBe('details');
  });
});

describe('a reply the CLI withdrew', () => {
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
    const rows = splitTurns(t.items).flatMap((turn) =>
      turnRows(turn, { ...facts, last: true, running: false }),
    );
    expect(rows.map((r) => r.kind)).toEqual(['user', 'withdrawn', 'text', 'foot']);
    const foot = rows.at(-1);
    expect(foot?.kind === 'foot' && foot.answer.map((a) => a.text)).toEqual(['Here it is']);
  });
});

describe('thinking times', () => {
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
    // Thinking nobody can read is a step when it took its time, with that time.
    const [step] = stepsOf([item]);
    if (!step) throw new Error('no step');
    expect(words(step).word).toBe('Thought for 8s');
    expect(stepTook(step)).toBe(8400);
    expect(stepFacts(step, i18n.t, null)).toEqual([]);
    expect(stepOpens(step)).toBeNull();
  });
});

describe('groups (ux-audit P1-7)', () => {
  it('folds reads and searches in a row into "Explored 2 files, 1 search", which opens to its calls', () => {
    const t = timeline();
    t.apply(
      events(
        started('r1', 'Read', 'read', { file_path: 'C:\\p\\a.rs' }),
        finished('r1'),
        ev('agentThinking', { messageId: 'm', blockIndex: 0, text: '', startedAt: 1, durationMs: 10 }),
        started('g1', 'Grep', 'search', { pattern: 'x' }),
        finished('g1', 'a.rs'),
        started('r2', 'Read', 'read', { file_path: 'C:\\p\\b.rs' }),
        finished('r2'),
        started('b1', 'Bash', 'bash', { command: 'ls' }),
      ),
    );
    const steps = stepsOf(work(t));
    expect(steps.map((x) => x.kind)).toEqual(['group', 'call']);
    const group = steps[0];
    if (group?.kind !== 'group') throw new Error('no group');
    expect(words(group)).toMatchObject({ word: 'Explored', target: '2 files, 1 search' });
    expect(stepKeys(group)).toEqual(['r1', 'g1', 'r2']);
    expect(stepOpens(group)).toBe('calls');
    expect(groupKind('read')).toBe('explore');
    expect(groupKind('bash')).toBeNull();
  });

  it('folds consecutive edits into "Edited 2 files +n −m"', () => {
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
    const steps = stepsOf(work(t));
    expect(steps.map((x) => (x.kind === 'group' ? `group:${x.group}` : x.key))).toEqual(['group:edit', 'r1']);
    const group = steps[0];
    if (!group) throw new Error('no group');
    expect(words(group)).toMatchObject({ word: 'Edited', target: '2 files' });
    const counts = stepCounts(group);
    expect(counts?.added).toBeGreaterThan(0);
    expect(counts?.removed).toBeGreaterThan(0);
  });
});

describe('a step’s facts, answer and file', () => {
  it('says the lines a read showed, a failed command’s exit code, and a search’s files', () => {
    const t = timeline();
    t.apply(
      events(
        started('r1', 'Read', 'read', { file_path: 'C:\\p\\a.rs', offset: 12, limit: 29 }),
        finished('r1', 'x', {
          kind: 'read',
          tool: 'Read',
          type: 'text',
          startLine: 12,
          numLines: 29,
          totalLines: 400,
        }),
        started('b1', 'Bash', 'bash', { command: 'cargo test' }),
        ev('toolCallFailed', { toolUseId: 'b1', error: 'Exit code 101\nfailed' }),
        started('g1', 'Grep', 'search', { pattern: 'x' }),
        finished('g1', 'a.rs\nb.rs\nc.rs'),
      ),
    );
    const say = (key: string) => stepFacts(call(tool(t, key)), i18n.t, null);
    expect(say('r1')).toEqual(['12-40']);
    expect(say('b1')).toEqual(['exit 101']);
    expect(mark(tool(t, 'b1'))).toBe('failed');
    expect(say('g1')).toEqual(['in 3 files']);
    expect(stepFile(call(tool(t, 'r1')))).toEqual({ path: 'C:\\p\\a.rs', line: 12, find: null });
    expect(stepFile(call(tool(t, 'b1')))).toBeNull();
  });

  it('says how long a call took, and when one that still runs began', () => {
    const t = timeline();
    t.apply(
      events(
        started('b1', 'Bash', 'bash', { command: 'cargo test' }),
        ev('toolCallFinished', {
          toolUseId: 'b1',
          result: { text: 'ok', truncated: false, bytes: 2 },
          durationMs: 42_000,
        }),
        started('b2', 'Bash', 'bash', { command: 'cargo build' }),
      ),
    );
    const done = call(tool(t, 'b1'));
    expect(stepTook(done)).toBe(42_000);
    expect(stepSince(done)).toBeNull();
    const running = call(tool(t, 'b2'));
    expect(stepTook(running)).toBeNull();
    expect(stepSince(running)).toBe(tool(t, 'b2').startedAt);
  });

  it('counts a call that waited for the user’s answer from the answer on', () => {
    const t = timeline();
    const command = { toolUseId: 'w1', name: 'Bash', kind: 'bash', input: { command: 'cargo test' } };
    t.apply(
      events(
        ev('toolCallStarted', command, { ts: 10_000 }),
        ev('interactionOpened', { request: card('cw', 'w1') }, { ts: 10_500 }),
      ),
    );
    const step = call(tool(t, 'w1'));
    expect(stepSince(step)).toBeNull();
    expect(stepStart(step)).toBe(10_000);
    // The card stays open two minutes; the command runs 3 s.
    t.apply(events(ev('interactionAnswered', { requestId: 'cw', optionId: 'allow-once' }, { ts: 130_000 })));
    expect(stepSince(step)).toBe(130_000);
    expect(stepStart(step)).toBe(130_000);
    t.apply(
      events(
        ev(
          'toolCallFinished',
          { toolUseId: 'w1', result: { text: 'ok', truncated: false, bytes: 2 }, durationMs: 123_000 },
          { ts: 133_000 },
        ),
      ),
    );
    expect(stepTook(step)).toBe(3000);
    expect(stepSince(step)).toBeNull();
  });

  it('stands an answered card’s answer before the mark: once, always, or denied', () => {
    const t = timeline();
    t.apply(events(started('t1', 'Bash', 'bash', { command: 'cargo test' })));
    const request = (card('c1', 't1') as unknown as CardEntry['request']) ?? null;
    const entry = (answeredWith: string, kind: string): CardEntry => ({
      request: { ...request, options: [{ ...request.options[0], id: answeredWith, kind } as never] },
      status: 'answered',
      answeredWith,
      error: null,
    });
    expect(stepAnswer(entry('allow-once', 'allowOnce'))).toBe('allowOnce');
    expect(stepAnswer(entry('always-0', 'allowAlways'))).toBe('always');
    expect(stepAnswer(entry('deny', 'deny'))).toBe('deny');
    expect(mark(tool(t, 't1'), entry('deny', 'deny'))).toBe('denied');
    expect(stepAnswer({ ...entry('allow-once', 'allowOnce'), status: 'expired' })).toBeNull();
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
