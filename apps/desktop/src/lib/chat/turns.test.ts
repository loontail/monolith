// The transcript's rows: a message per event, in order (a window per call, an answer per text,
// a thought of its own), nothing folded; a turn's end under its last answer; the live line only
// where no message says what runs; reveal finds the row of an item.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { chatEvent, type ChatEvent } from './events';
import type { LiveState } from './live';
import { OpenKeys } from './openKeys.svelte';
import { ChatTimeline } from './timeline.svelte';
import { rowOf, shownKey, splitTurns, topKey, viewRows, type ViewInput, type ViewRow } from './turns';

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
    card: () => undefined,
    confirmed: () => false,
    live: () => null,
    ...over,
  });
}
/** "tool:call", "text", "thought", "divider:compacted": what the rows are, in order. */
const shape = (list: readonly ViewRow[]): string[] =>
  list.map((r) => {
    if (r.kind === 'tool') return `tool:${r.step.kind}`;
    if (r.kind === 'origin') return `origin:${r.origin.kind}`;
    if (r.kind === 'divider') return `divider:${r.divider.kind}`;
    if (r.kind === 'line') return `line:${r.line.kind}`;
    if (r.kind === 'record') return `record:${r.record.kind}`;
    return r.kind;
  });
const SPENT = {
  durationMs: 72_000,
  usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, thinking: 0 },
};

describe('a finished turn', () => {
  it('is a message per event, in order: a window per call, an answer per text, its end under the last', () => {
    const t = timeline(
      user('fix it'),
      read('r1'),
      text('m1', 'Looking.'),
      bash('b1'),
      text('m2', 'Fixed.'),
      done(),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'tool:call', 'text', 'tool:call', 'text']);
    // Under the user's message a little apart, then air between messages.
    expect(list.map((r) => r.space)).toEqual(['none', 'reply', 'block', 'block', 'block']);
    // Only the last answer says what the turn took, and shows its actions without the pointer.
    const texts = list.filter((r) => r.kind === 'text');
    expect(texts.map((r) => r.kind === 'text' && [r.spent, r.last])).toEqual([
      [null, false],
      [SPENT, true],
    ]);
    // Each text is the last of its reply: each says its reply's tokens.
    expect(texts.map((r) => r.kind === 'text' && r.reply)).toEqual([true, true]);
  });

  it('says a reply’s tokens under its last text only', () => {
    const t = timeline(
      user('go'),
      ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'One.' }),
      ev('agentText', { messageId: 'm1', blockIndex: 2, text: 'Two.' }),
      done(),
    );
    expect(rows(t).flatMap((r) => (r.kind === 'text' ? [r.reply] : []))).toEqual([false, true]);
  });

  it('never folds: a long text, a divider and every call stand in order', () => {
    const t = timeline(
      user('go'),
      read('r1'),
      text('m1', 'x'.repeat(2000)),
      bash('b1'),
      ev('compactionStarted', { trigger: 'auto' }),
      ev('compactionFinished', { trigger: 'auto' }),
      read('r2'),
      text('m2', 'Done.'),
      done(),
    );
    expect(shape(rows(t))).toEqual([
      'user',
      'tool:call',
      'text',
      'tool:call',
      'divider:compacted',
      'tool:call',
      'text',
    ]);
  });

  it('keeps a record of an answered question in place', () => {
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
      'tool:call',
      'record:answered',
      'tool:call',
      'text',
    ]);
    // An open card is the dock's: no row.
    expect(
      shape(rows(t, { card: (id) => (id === 'q1' ? { ...entry, status: 'open' } : undefined) })),
    ).toEqual(['user', 'tool:call', 'tool:call', 'text']);
  });

  it('shows an agent as its window, running or done', () => {
    const busy = timeline(user('go'), background('a1'), text('m1', 'They run.'), done());
    expect(shape(rows(busy))).toEqual(['user', 'tool:agent', 'text']);
    const quiet = timeline(user('go'), agent('a1', false), text('m1', 'They ran.'), done());
    expect(shape(rows(quiet))).toEqual(['user', 'tool:agent', 'text']);
  });

  it('shows a thought as a message of its own, and nothing for thinking nobody can read or counted', () => {
    const thought = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: 'Because.', redacted: false }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(thought))).toEqual(['user', 'thought', 'text']);
    // A moment's thinking nobody can read says nothing; one that took its time says that it thought.
    const blink = timeline(
      user('why'),
      ev('agentThinking', {
        messageId: 'm0',
        blockIndex: 0,
        text: '',
        redacted: true,
        startedAt: 5_000,
        durationMs: 200,
      }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(blink))).toEqual(['user', 'text']);
    const hidden = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: '', redacted: true }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(hidden))).toEqual(['user', 'thought', 'text']);
    // Without words but with the CLI's estimate it is a message: it says it thought, and how much.
    const counted = timeline(
      user('why'),
      ev('agentThinking', {
        messageId: 'm0',
        blockIndex: 0,
        text: '',
        redacted: false,
        estimatedTokens: 640,
      }),
      text('m1', 'So.'),
      done(),
    );
    const list = rows(counted);
    expect(shape(list)).toEqual(['user', 'thought', 'text']);
    expect(list[1]?.kind === 'thought' && list[1].item.estimate).toBe(640);
  });

  it('shows every checklist call as its window, between the texts of an answer', () => {
    const t = timeline(
      user('plan'),
      read('r1'),
      text('m1', 'First,'),
      todo('td1'),
      text('m2', 'then.'),
      done(),
    );
    expect(shape(rows(t))).toEqual(['user', 'tool:call', 'text', 'tool:call', 'text']);
  });

  it('ends a stopped turn with "Stopped", the call it cut in its window above', () => {
    const t = timeline(
      user('go'),
      text('m1', 'Starting.'),
      bash('b1', false),
      ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'text', 'tool:call', 'line:stopped']);
    // Nothing says what a stopped turn took; its answer is still the chat's last message.
    expect(list[1]).toMatchObject({ spent: null, last: false });
  });

  it('ends a turn without an answer with a line of what it took', () => {
    const t = timeline(user('go'), read('r1'), done());
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'tool:call', 'spent']);
    expect(list.at(-1)).toMatchObject({ spent: SPENT });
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
    // One the turn got over is a line too, never an answer.
    const over = timeline(
      user('go'),
      ev('agentText', { messageId: 'e1', blockIndex: 0, text: 'API Error: 500', apiError: 'api_error' }),
      text('m1', 'Done.'),
      done(),
    );
    expect(shape(rows(over))).toEqual(['user', 'line:error', 'text']);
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

  it('says why a turn the CLI began by itself began, where the user’s message would stand', () => {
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
      'origin:task-notification',
      'tool:call',
      'text',
      'origin:cron',
      'text',
    ]);
    // Each turn stands as far from the one before as a turn the user began does.
    expect(rows(t).map((r) => r.space)).toEqual(['none', 'reply', 'turn', 'block', 'block', 'turn', 'block']);
  });

  it('starts a view turn at a message sent mid-turn; the CLI turn’s end is the last answer’s', () => {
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
    expect(shape(rows(t))).toEqual(['user', 'tool:call', 'user', 'tool:call', 'text']);
  });
});

describe('a running turn', () => {
  const live: LiveState = { kind: 'working' };

  it('shows every message as it comes, and a live line where no message says what runs', () => {
    const t = timeline(user('go'), read('r1'), text('m1', 'Now the tests.'));
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'tool:call', 'text', 'live']);
    // The last message is no turn's end yet: its actions wait for the pointer.
    expect(list[2]).toMatchObject({ last: false, spent: null });
    // A call that runs, a page and a thought that streams say it themselves.
    const calling = timeline(user('go'), bash('b1', false));
    for (const state of [{ kind: 'call', item: calling.get('b1') }, { kind: 'thinking' }] as LiveState[])
      expect(shape(rows(calling, { running: true, live: () => state }))).toEqual(['user', 'tool:call']);
  });

  it('keeps a window shown whole while its key is open', () => {
    const t = timeline(user('go'), bash('b1'), text('m2', 'Done.'), done());
    const open = new OpenKeys();
    open.toggle([shownKey('b1')]);
    expect(rows(t, { open }).find((r) => r.kind === 'tool')).toMatchObject({ open: true });
    expect(rows(t).find((r) => r.kind === 'tool')).toMatchObject({ open: false });
  });

  it('shows the live line of a turn the CLI goes on with by itself', () => {
    const t = timeline(user('go'), text('m1', 'Done.'), done());
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'text', 'live']);
    expect(list.at(-1)?.space).toBe('turn');
  });
});

describe('many steps', () => {
  it('a turn of 300 calls is a window each, with keys of their own', () => {
    const list: SessionEvent[] = [user('go')];
    for (let i = 0; i < 300; i++) list.push(...(i % 2 ? read(`r${i}`) : bash(`b${i}`)));
    list.push(text('m1', 'Done.'), done());
    const all = rows(timeline(list));
    expect(all.filter((r) => r.kind === 'tool')).toHaveLength(300);
    expect(new Set(all.map((r) => r.key)).size).toBe(all.length);
  });
});

describe('reveal (shell 6.1)', () => {
  it('finds the window of a call, a message and an end', () => {
    const t = timeline(user('go', 'u1'), read('r1'), bash('b1'), text('m1', 'Done.'), done());
    const list = rows(t);
    expect(rowOf(list, 'b1')).toMatchObject({ kind: 'tool', key: 'b1' });
    expect(rowOf(list, 'user:u1')?.kind).toBe('user');
    const end = t.items.find((i) => i.kind === 'turn')?.key ?? '';
    expect(rowOf(list, end)?.kind).toBe('text');
    expect(rowOf(list, 'nothing')).toBeNull();
    // A turn that ended without an answer: its line of what it took.
    const bare = timeline(user('go'), read('r1'), done());
    const last = bare.items.find((i) => i.kind === 'turn')?.key ?? '';
    expect(rowOf(rows(bare), last)?.kind).toBe('spent');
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
    expect(shape(rows(t))).toEqual(['user', 'tool:call', 'line:failed', 'user', 'text']);
  });
});
