// The transcript's rows: a finished turn folds what led to its
// answer into one line, but for what never folds; a running turn shows every block and its live
// line; opening, holding and the cache keep the rows still; reveal finds the row of an item.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { chatEvent, type ChatEvent } from './events';
import type { LiveState } from './live';
import { OpenKeys } from './openKeys.svelte';
import { ChatTimeline } from './timeline.svelte';
import { LONG_TEXT, rowOf, splitTurns, topKey, viewRows, type ViewInput, type ViewRow } from './turns';

let seq = 0;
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
    kind: ['userPrompt', 'agentText', 'turnCompleted', 'permissionDenied'].includes(kind)
      ? ({ type: kind } as SessionEvent['kind'])
      : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

const user = (text: string, id = `u${seq + 1}`) =>
  ev('userPrompt', { text, attachments: [] }, { itemId: id });
const text = (id: string, body: string) => ev('agentText', { messageId: id, blockIndex: 0, text: body });
const read = (id: string, path = `C:\\p\\${id}.rs`) => [
  ev('toolCallStarted', { toolUseId: id, name: 'Read', kind: 'read', input: { file_path: path } }),
  ev('toolCallFinished', { toolUseId: id, result: { text: 'ok', truncated: false, bytes: 2 } }),
];
const bash = (id: string, done = true) => [
  ev('toolCallStarted', { toolUseId: id, name: 'Bash', kind: 'bash', input: { command: `run ${id}` } }),
  ...(done
    ? [ev('toolCallFinished', { toolUseId: id, result: { text: 'ok', truncated: false, bytes: 2 } })]
    : []),
];
const todo = (id: string) =>
  ev('toolCallStarted', {
    toolUseId: id,
    name: 'TodoWrite',
    kind: 'todo',
    input: { todos: [{ content: 'A', activeForm: 'Doing A', status: 'in_progress' }] },
  });
const agent = (id: string, running = true) => [
  ev('toolCallStarted', {
    toolUseId: id,
    name: 'Agent',
    kind: 'task',
    input: { subagent_type: 'Explore', description: `Map ${id}` },
  }),
  ev('subagentStarted', { toolUseId: id, agentType: 'Explore', description: `Map ${id}` }),
  ...(running
    ? []
    : [
        ev('toolCallFinished', { toolUseId: id, result: { text: 'done', truncated: false, bytes: 4 } }),
        ev('subagentStopped', { toolUseId: id, agentType: 'Explore', description: '' }),
      ]),
];
/** An agent that runs on in the background after its call returned. */
const background = (id: string) => [
  ...agent(id),
  ev('toolCallFinished', {
    toolUseId: id,
    result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
    background: { status: 'async_launched', taskId: `task-${id}` },
  }),
  ev('subagentBackgrounded', { toolUseId: id, taskId: `task-${id}`, via: 'launch' }),
];
const done = (extra: Record<string, Value> = {}) =>
  ev('turnCompleted', { durationMs: 72_000, usage: { input: 10, output: 20 }, ...extra });

function timeline(...list: (SessionEvent | SessionEvent[])[]): ChatTimeline {
  const t = new ChatTimeline((run) => run());
  t.apply(events(...list.flat()));
  return t;
}

function rows(t: ChatTimeline, over: Partial<ViewInput> = {}): ViewRow[] {
  return viewRows({
    items: t.items,
    running: false,
    open: { has: () => false },
    held: () => false,
    card: () => undefined,
    confirmed: () => false,
    live: () => null,
    waiting: () => false,
    ...over,
  });
}
/** "work:worked", "text", "step:call", "divider:compacted": what the rows are, in order. */
const shape = (list: readonly ViewRow[]): string[] =>
  list.map((r) => {
    if (r.kind === 'work') return `work:${typeof r.word === 'string' ? r.word : r.word.origin.kind}`;
    if (r.kind === 'step') return `step:${r.step.kind}`;
    if (r.kind === 'divider') return `divider:${r.divider.kind}`;
    if (r.kind === 'line') return `line:${r.line.kind}`;
    if (r.kind === 'record') return `record:${r.record.kind}`;
    return r.kind;
  });

describe('a finished turn', () => {
  it('folds everything before its answer into one line, and the turn’s foot follows', () => {
    const t = timeline(
      user('fix it'),
      read('r1'),
      text('m1', 'Looking.'),
      bash('b1'),
      text('m2', 'Fixed.'),
      done(),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work:worked', 'text', 'foot']);
    const line = list[1];
    // Its members are every item and text it stands for.
    expect(line?.kind === 'work' && line.members).toEqual(['r1', 't:m1:0', 'b1']);
    expect(list[2]?.kind === 'text' && list[2].item.text).toBe('Fixed.');
    const foot = list[3];
    expect(foot?.kind === 'foot' && foot.answer.map((a) => a.text)).toEqual(['Fixed.']);
    // Copy is under the chat's last answer only.
    const later = timeline(
      user('fix it'),
      text('m1', 'Fixed.'),
      done(),
      user('thanks'),
      text('m2', 'Sure.'),
      done(),
    );
    expect(shape(rows(later))).toEqual(['user', 'text', 'user', 'text', 'foot']);
  });

  it('never folds a long text, a record, a divider or a line: they split the fold', () => {
    const long = 'x'.repeat(LONG_TEXT);
    const t = timeline(
      user('go'),
      read('r1'),
      text('m1', long),
      bash('b1'),
      ev('compactionStarted', { trigger: 'auto' }),
      ev('compactionFinished', { trigger: 'auto' }),
      read('r2'),
      text('m2', 'Done.'),
      done(),
    );
    expect(shape(rows(t))).toEqual([
      'user',
      'work:worked',
      'text',
      'work:worked',
      'divider:compacted',
      'work:worked',
      'text',
      'foot',
    ]);
    // A text one short of it folds.
    const short = timeline(
      user('go'),
      read('r1'),
      text('m1', 'x'.repeat(LONG_TEXT - 1)),
      read('r2'),
      text('m2', 'Done.'),
      done(),
    );
    expect(shape(rows(short))).toEqual(['user', 'work:worked', 'text', 'foot']);
  });

  it('keeps a record of an answered question in place, splitting the work around it', () => {
    const request: Value = {
      id: 'q1',
      sessionId: 's1',
      itemId: null,
      kind: { type: 'question' },
      title: 'Which one?',
      payload: { questions: [{ question: 'Which one?', options: [{ label: 'A' }, { label: 'B' }] }] },
      options: [{ id: 'submit', label: 'Submit', kind: 'other', scope: null, detail: null, scopes: [] }],
      form: null,
      expiresAt: null,
    };
    const t = timeline(
      user('go'),
      read('r1'),
      ev('interactionOpened', { request }),
      ev('interactionAnswered', { requestId: 'q1', optionId: 'submit' }),
      read('r2'),
      text('m1', 'Done.'),
      done(),
    );
    const entry: CardEntry = {
      request: request as unknown as CardEntry['request'],
      status: 'answered',
      answeredWith: 'submit',
      error: null,
    };
    expect(shape(rows(t, { card: (id) => (id === 'q1' ? entry : undefined) }))).toEqual([
      'user',
      'work:worked',
      'record:answered',
      'work:worked',
      'text',
      'foot',
    ]);
    // An open card is the dock's: no row.
    expect(
      shape(rows(t, { card: (id) => (id === 'q1' ? { ...entry, status: 'open' } : undefined) })),
    ).toEqual(['user', 'work:worked', 'text', 'foot']);
  });

  it('keeps "Started agents" while one of them works, and drops it when they are done', () => {
    const busy = timeline(user('go'), background('a1'), text('m1', 'They run.'), done());
    expect(shape(rows(busy))).toEqual(['user', 'work:worked', 'agents', 'text', 'foot']);
    const quiet = timeline(user('go'), agent('a1', false), text('m1', 'They ran.'), done());
    expect(shape(rows(quiet))).toEqual(['user', 'work:worked', 'text', 'foot']);
  });

  it('says "Thought" for readable thinking alone, and nothing for thinking nobody can read', () => {
    const thought = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: 'Because.', redacted: false }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(thought))).toEqual(['user', 'work:thought', 'text', 'foot']);
    const hidden = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: '', redacted: true }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(hidden))).toEqual(['user', 'text', 'foot']);
  });

  it('takes the texts before the answer into it when only quiet steps lie between', () => {
    const t = timeline(
      user('plan'),
      read('r1'),
      text('m1', 'First,'),
      todo('td1'),
      text('m2', 'then.'),
      done(),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work:worked', 'text', 'text', 'foot']);
    const foot = list.at(-1);
    expect(foot?.kind === 'foot' && foot.answer.map((a) => a.text)).toEqual(['First,', 'then.']);
    // Only the last checklist call of a turn is a step; it stands in the line above the answer.
    const line = list[1];
    expect(line?.kind === 'work' && line.members).toEqual(['r1', 'td1']);
  });

  it('ends a stopped turn with "Stopped", work after the answer in a line of its own', () => {
    const t = timeline(
      user('go'),
      text('m1', 'Starting.'),
      bash('b1', false),
      ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
    );
    expect(shape(rows(t))).toEqual(['user', 'text', 'work:worked', 'line:stopped', 'foot']);
  });

  it('shows no error sentence as an answer: a failed turn is one line', () => {
    const t = timeline(
      user('go'),
      ev('agentText', {
        messageId: 'e1',
        blockIndex: 0,
        text: 'API Error: 529 overloaded',
        apiError: 'overloaded',
      }),
      ev('turnFailed', { subtype: 'error_during_execution', cause: 'overloaded', message: 'Overloaded' }),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'line:failed']);
    expect(JSON.stringify(list.map((r) => r.kind))).not.toContain('text');
    // One the turn got over is a line too, never an answer.
    const over = timeline(
      user('go'),
      ev('agentText', { messageId: 'e1', blockIndex: 0, text: 'API Error: 500', apiError: 'api_error' }),
      text('m1', 'Done.'),
      done(),
    );
    expect(shape(rows(over))).toEqual(['user', 'line:error', 'text', 'foot']);
  });

  it('knows whether a failed turn has a message of the user’s to send again', () => {
    const failed = { subtype: 'error_during_execution', cause: 'overloaded', message: 'Overloaded' };
    const t = timeline(
      user('go'),
      text('m1', 'Started an agent.'),
      done(),
      ev('turnFailed', { ...failed, origin: { kind: 'task-notification', runId: 'r1' } }),
    );
    const own = timeline(user('go'), ev('turnFailed', failed));
    const line = (x: ChatTimeline) => rows(x).find((r) => r.kind === 'line');
    // "Try again" would send the message of the turn before, which was answered.
    expect(line(t)).toMatchObject({ last: true, asked: false });
    expect(line(own)).toMatchObject({ last: true, asked: true });
  });

  it('says why a turn the CLI began by itself began, also without work', () => {
    const t = timeline(
      user('go'),
      text('m1', 'Started it.'),
      done(),
      read('r9'),
      text('m2', 'It finished.'),
      done({ origin: { kind: 'task-notification', runId: 'r1' } }),
      text('m3', 'Tick.'),
      done({ origin: { kind: 'cron' } }),
    );
    const turns = splitTurns(t.items);
    expect(turns.map((x) => x.messages.length)).toEqual([1, 0, 0]);
    expect(shape(rows(t))).toEqual([
      'user',
      'text',
      'work:task-notification',
      'text',
      'work:cron',
      'text',
      'foot',
    ]);
    // Each turn stands as far from the one before as a turn the user began does.
    expect(rows(t).map((r) => r.space)).toEqual(['none', 'block', 'turn', 'block', 'turn', 'block', 'block']);
  });

  it('starts a view turn at a message sent mid-turn; the CLI turn’s end has the foot', () => {
    const t = timeline(
      user('first', 'u1'),
      read('r1'),
      ev('userPrompt', { text: 'also this', attachments: [], queued: true }, { itemId: 'u2' }),
      ev('messagesStarted', { itemIds: ['u2'] }),
      read('r2'),
      text('m1', 'Both done.'),
      done(),
    );
    const turns = splitTurns(t.items);
    expect(turns.map((x) => [x.messages.map((m) => m.text), x.end?.kind ?? null])).toEqual([
      [['first'], null],
      [['also this'], 'turn'],
    ]);
    expect(shape(rows(t))).toEqual(['user', 'work:worked', 'user', 'work:worked', 'text', 'foot']);
  });
});

describe('a running turn', () => {
  const live: LiveState = { kind: 'working' };

  it('shows every block: "Worked" for a stretch a text follows, the live line for the last', () => {
    const t = timeline(user('go'), read('r1'), text('m1', 'Now the tests.'), bash('b1', false));
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'work:worked', 'text', 'live']);
    expect(list.at(-1)).toMatchObject({ kind: 'live', state: live, members: ['b1'] });
    // While text streams after the last work, no live line.
    const writing = timeline(user('go'), read('r1'), text('m1', 'Now'));
    expect(shape(rows(writing, { running: true, live: () => null }))).toEqual([
      'user',
      'work:worked',
      'text',
    ]);
  });

  it('opens a line into its steps, and a merged line is open when one of its members is', () => {
    const t = timeline(user('go'), read('r1'), text('m1', 'Then:'), bash('b1'), text('m2', 'Done.'));
    const open = new OpenKeys();
    open.toggle(['b1']);
    const running = rows(t, { running: true, open });
    expect(shape(running)).toEqual(['user', 'work:worked', 'text', 'work:worked', 'step:call', 'text']);
    // The turn ends: its two lines merge into one, and it stays open.
    const ended = timeline(
      user('go'),
      read('r1'),
      text('m1', 'Then:'),
      bash('b1'),
      text('m2', 'Done.'),
      done(),
    );
    const merged = rows(ended, { open });
    expect(shape(merged)).toEqual([
      'user',
      'work:worked',
      'step:call',
      'workText',
      'step:call',
      'text',
      'foot',
    ]);
    // The line says what the turn took; its steps stand on one line, which runs past the text.
    expect(merged.find((r) => r.kind === 'work')).toMatchObject({
      spent: {
        durationMs: 72_000,
        usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, thinking: 0 },
      },
    });
    expect(merged.filter((r) => 'first' in r).map((r) => 'first' in r && [r.first, r.last])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
    // Closing it closes every member.
    open.toggle(['r1', 't:m1:0', 'b1']);
    expect(shape(rows(ended, { open }))).toEqual(['user', 'work:worked', 'text', 'foot']);
  });

  it('stays unfolded while it is held (the view is away from the end), then folds', () => {
    const t = timeline(user('go'), read('r1'), text('m1', 'Then:'), bash('b1'), text('m2', 'Done.'), done());
    const key = splitTurns(t.items)[0]?.key ?? '';
    const held = rows(t, { held: (k) => k === key });
    expect(shape(held)).toEqual(['user', 'work:worked', 'text', 'work:worked', 'text', 'foot']);
    // Its last line says what the turn took, as the folded one does.
    const lines = held.filter((r) => r.kind === 'work');
    expect(lines.map((r) => r.kind === 'work' && r.spent)).toEqual([
      null,
      { durationMs: 72_000, usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, thinking: 0 } },
    ]);
    expect(shape(rows(t))).toEqual(['user', 'work:worked', 'text', 'foot']);
  });

  it('shows the live line of a turn the CLI goes on with by itself', () => {
    const t = timeline(user('go'), text('m1', 'Done.'), done());
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'text', 'foot', 'live']);
    expect(list.at(-1)?.space).toBe('turn');
  });
});

describe('many steps', () => {
  const big = (n: number) => {
    const list: SessionEvent[] = [user('go')];
    for (let i = 0; i < n; i++) list.push(...(i % 2 ? read(`r${i}`) : bash(`b${i}`)));
    list.push(text('m1', 'Done.'), done());
    return timeline(list);
  };

  // Its frames are measured where frames are: the scene `chat-long` (scripts/ui/chat.mjs) opens a
  // turn of 2,000 steps in the browser.
  it('a turn of 300 steps is one line, and opens to a row per step', () => {
    const t = big(300);
    expect(shape(rows(t))).toEqual(['user', 'work:worked', 'text', 'foot']);
    const open = new OpenKeys();
    open.toggle(['b0']);
    const opened = rows(t, { open });
    expect(opened.filter((r) => r.kind === 'step')).toHaveLength(300);
    // Keys are unique: each step is a row of the list.
    expect(new Set(opened.map((r) => r.key)).size).toBe(opened.length);
  });
});

describe('reveal (shell 6.1)', () => {
  it('finds the line that holds an item, the step once it is open, a message and an end', () => {
    const t = timeline(user('go', 'u1'), read('r1'), bash('b1'), text('m1', 'Done.'), done());
    const folded = rows(t);
    expect(rowOf(folded, 'b1')?.kind).toBe('work');
    expect(rowOf(folded, 'user:u1')?.kind).toBe('user');
    const end = t.items.find((i) => i.kind === 'turn')?.key ?? '';
    expect(rowOf(folded, end)?.kind).toBe('text');
    const open = new OpenKeys();
    open.toggle(['r1']);
    expect(rowOf(rows(t, { open }), 'b1')).toMatchObject({ kind: 'step', key: 'step:b1' });
    expect(rowOf(folded, 'nothing')).toBeNull();
  });

  it('stands a nested call for the call at the top', () => {
    const t = timeline(
      user('review'),
      ev('toolCallStarted', { toolUseId: 's1', name: 'Skill', kind: 'skill', input: { skill: 'review' } }),
      ev('toolCallStarted', {
        toolUseId: 'r1',
        name: 'Read',
        kind: 'read',
        input: { file_path: 'a' },
        parentToolUseId: 's1',
      }),
    );
    expect(topKey((k) => t.get(k), 'r1')).toBe('s1');
    expect(topKey((k) => t.get(k), 's1')).toBe('s1');
  });
});

describe('old chats', () => {
  it('render from events without records, origins or causes', () => {
    const t = timeline(
      user('go'),
      read('r1'),
      ev('turnFailed', { subtype: 'error_during_execution', message: 'boom' }),
      user('again'),
      text('m1', 'ok'),
      ev('turnCompleted', { usage: {} }),
    );
    expect(shape(rows(t))).toEqual(['user', 'work:worked', 'line:failed', 'user', 'text', 'foot']);
  });
});
