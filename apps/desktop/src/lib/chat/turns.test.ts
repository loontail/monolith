// The transcript's rows: a turn is its message, one line of its work and its answer under it. The
// line folds the work of a turn, also while it runs, and says what the turn took or what runs;
// opened by the user, the work stands in order on its own line (each thought, each call as a step
// that opens in place, the texts between them) and stays open when the turn ends; what never folds
// splits the work; reveal finds the row of an item, the line where its work is folded.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import type { CardEntry } from '$lib/stores/cards.svelte';
import { chatEvent, type ChatEvent } from './events';
import type { LiveState } from './live';
import { ChatTimeline } from './timeline.svelte';
import {
  openKey,
  rowOf,
  shownKey,
  splitTurns,
  topKey,
  viewRows,
  type ViewInput,
  type ViewRow,
  type WorkData,
} from './turns';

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
/** "work", "work+" (open), "step:call", "text", "thought", "divider:compacted": the rows, in order. */
const shape = (list: readonly ViewRow[]): string[] =>
  list.map((r) => {
    if (r.kind === 'work') return r.work.open ? 'work+' : 'work';
    if (r.kind === 'step') return `step:${r.step.kind}`;
    if (r.kind === 'origin') return `origin:${r.origin.kind}`;
    if (r.kind === 'divider') return `divider:${r.divider.kind}`;
    if (r.kind === 'line') return `line:${r.line.kind}`;
    if (r.kind === 'record') return `record:${r.record.kind}`;
    return r.kind;
  });
/** The user opened every line of work, and these keys besides. */
const opened = (...keys: string[]) => ({ has: (k: string) => k.startsWith('work:') || keys.includes(k) });
const works = (list: readonly ViewRow[]): WorkData[] =>
  list.flatMap((r) => (r.kind === 'work' ? [r.work] : []));
const SPENT = {
  durationMs: 72_000,
  usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, thinking: 0 },
};

describe('a finished turn', () => {
  it('is its message, one folded line of its work that says what the turn took, and its answer', () => {
    const t = timeline(
      user('fix it'),
      read('r1'),
      text('m1', 'Looking.'),
      bash('b1'),
      text('m2', 'Fixed.'),
      done(),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work', 'text']);
    // Under the user's message a little apart; the answer close under the line.
    expect(list.map((r) => r.space)).toEqual(['none', 'reply', 'answer']);
    const [work] = works(list);
    expect(work).toMatchObject({
      open: false,
      opens: true,
      spent: SPENT,
      live: null,
      failed: 0,
    });
    // It stands for the calls and the text between them; the answer shows its actions always.
    expect(work?.members).toEqual(['r1', t.items.find((i) => i.kind === 'text')?.key, 'b1']);
    expect(list.at(-1)).toMatchObject({ kind: 'text', last: true, reply: true });
  });

  it('opened, lists the work in order on one line: thoughts, steps, the texts between them', () => {
    const t = timeline(
      user('fix it'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: 'Where?', redacted: false }),
      read('r1'),
      text('m1', 'Looking.'),
      bash('b1'),
      text('m2', 'Fixed.'),
      done(),
    );
    const list = rows(t, { open: opened() });
    expect(shape(list)).toEqual(['user', 'work+', 'thought', 'step:call', 'note', 'step:call', 'text']);
    // The steps joined, the first a little under the line; the answer close under the last.
    expect(list.map((r) => r.space)).toEqual([
      'none',
      'reply',
      'list',
      'joined',
      'joined',
      'joined',
      'answer',
    ]);
    // The line runs from the first to the last.
    const at = list.flatMap((r) => ('at' in r ? [[r.at.first, r.at.last]] : []));
    expect(at).toEqual([
      [true, false],
      [false, false],
      [false, false],
      [false, true],
    ]);
  });

  it('opens a step in place, and shows its body whole on its own key', () => {
    const t = timeline(user('go'), bash('b1'), text('m2', 'Done.'), done());
    const step = (keys: string[]) => rows(t, { open: opened(...keys) }).find((r) => r.kind === 'step');
    expect(step([])).toMatchObject({ open: false, whole: false });
    expect(step([openKey('b1')])).toMatchObject({ open: true, whole: false });
    expect(step([openKey('b1'), shownKey('b1')])).toMatchObject({ open: true, whole: true });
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

  it('splits its work around what never folds: a long text, a divider, a record', () => {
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
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work', 'text', 'work', 'divider:compacted', 'work', 'text']);
    // The turn's time and tokens stand in its last line, the one over the answer.
    expect(works(list).map((w) => w.spent)).toEqual([null, null, SPENT]);
    expect(works(list).map((w) => w.id)).toEqual([0, 1, 2].map((n) => `work:${t.items[0]?.key}:${n}`));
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
      'work',
      'record:answered',
      'work',
      'text',
    ]);
    // An open card is the dock's: no row.
    expect(
      shape(rows(t, { card: (id) => (id === 'q1' ? { ...entry, status: 'open' } : undefined) })),
    ).toEqual(['user', 'work', 'text']);
  });

  it('shows an agent as a step, running or done', () => {
    const busy = timeline(user('go'), background('a1'), text('m1', 'They run.'), done());
    expect(shape(rows(busy, { open: opened() }))).toEqual(['user', 'work+', 'step:agent', 'text']);
    const quiet = timeline(user('go'), agent('a1', false), text('m1', 'They ran.'), done());
    expect(shape(rows(quiet, { open: opened() }))).toEqual(['user', 'work+', 'step:agent', 'text']);
  });

  it('shows a thought on the line, and nothing for thinking nobody can read or counted', () => {
    const thought = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: 'Because.', redacted: false }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(thought, { open: opened() }))).toEqual(['user', 'work+', 'thought', 'text']);
    // A moment's thinking nobody can read says nothing: the line has nothing to open.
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
    const bare = rows(blink, { open: opened() });
    expect(shape(bare)).toEqual(['user', 'work', 'text']);
    expect(works(bare)[0]).toMatchObject({ opens: false, spent: SPENT });
    const hidden = timeline(
      user('why'),
      ev('agentThinking', { messageId: 'm0', blockIndex: 0, text: '', redacted: true }),
      text('m1', 'So.'),
      done(),
    );
    expect(shape(rows(hidden, { open: opened() }))).toEqual(['user', 'work+', 'thought', 'text']);
    // Without words but with the CLI's estimate it stands on the line: it says it thought, and how much.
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
    const list = rows(counted, { open: opened() });
    expect(shape(list)).toEqual(['user', 'work+', 'thought', 'text']);
    expect(list[2]?.kind === 'thought' && list[2].item.estimate).toBe(640);
  });

  it('keeps a checklist between the texts of an answer in the work above it', () => {
    const t = timeline(
      user('plan'),
      read('r1'),
      text('m1', 'First,'),
      todo('td1'),
      text('m2', 'then.'),
      done(),
    );
    const list = rows(t, { open: opened() });
    expect(shape(list)).toEqual(['user', 'work+', 'step:call', 'step:call', 'text', 'text']);
    // Only the last text shows its actions without the pointer.
    expect(list.flatMap((r) => (r.kind === 'text' ? [r.last] : []))).toEqual([false, true]);
  });

  it('counts the steps that failed and were denied in its line', () => {
    const t = timeline(
      user('go'),
      ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: { command: 'rg x' } }),
      ev('toolCallFailed', { toolUseId: 'b1', error: 'Exit code 1' }),
      ev('permissionDenied', { toolName: 'Bash', toolUseId: 'd1', by: 'rule', reason: 'not here' }),
      text('m1', 'Done.'),
      done(),
    );
    expect(works(rows(t))[0]).toMatchObject({ failed: 1, denied: 1 });
  });

  it('counts a call the user denied on its card as denied, as its step says, not as failed', () => {
    const t = timeline(
      user('go'),
      ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: { command: 'rm x' } }),
      ev('toolCallFailed', {
        toolUseId: 'b1',
        error: 'The user doesn’t want to proceed with this tool use.',
      }),
      text('m1', 'Stopped there.'),
      done(),
    );
    const denied = {
      request: {
        id: 'c1',
        kind: { type: 'permission' },
        options: [{ id: 'deny', label: 'Deny', kind: 'deny', scope: null, detail: null, scopes: [] }],
      },
      status: 'answered',
      answeredWith: 'deny',
      error: null,
    } as unknown as CardEntry;
    expect(works(rows(t))[0]).toMatchObject({ failed: 1, denied: 0 });
    expect(works(rows(t, { toolCard: (id) => (id === 'b1' ? denied : undefined) }))[0]).toMatchObject({
      failed: 0,
      denied: 1,
    });
  });

  it('ends a stopped turn with "Stopped", under the work that holds the call it cut', () => {
    const t = timeline(
      user('go'),
      text('m1', 'Starting.'),
      bash('b1', false),
      ev('turnFailed', { subtype: 'error_during_execution', interrupted: true }),
    );
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work', 'line:stopped']);
    // Nothing says what a stopped turn took.
    expect(works(list)[0]?.spent).toBeNull();
  });

  it('says what a turn without an answer took in its line', () => {
    const t = timeline(user('go'), read('r1'), done());
    const list = rows(t);
    expect(shape(list)).toEqual(['user', 'work']);
    expect(works(list)[0]?.spent).toEqual(SPENT);
    // One without work says it in a line with nothing to open.
    const plain = rows(timeline(user('hi'), text('m1', 'Hello.'), done()));
    expect(shape(plain)).toEqual(['user', 'work', 'text']);
    expect(works(plain)[0]).toMatchObject({ opens: false, spent: SPENT, members: [] });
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
    expect(shape(rows(t))).toEqual(['user', 'line:failed']);
    // One the turn got over is a line too, never an answer.
    const over = timeline(
      user('go'),
      ev('agentText', { messageId: 'e1', blockIndex: 0, text: 'API Error: 500', apiError: 'api_error' }),
      text('m1', 'Done.'),
      done(),
    );
    expect(shape(rows(over))).toEqual(['user', 'line:error', 'work', 'text']);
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
      'work',
      'text',
      'origin:task-notification',
      'work',
      'text',
      'origin:cron',
      'work',
      'text',
    ]);
    // Each turn stands as far from the one before as a turn the user began does.
    expect(rows(t).map((r) => r.space)).toEqual([
      'none',
      'reply',
      'answer',
      'turn',
      'reply',
      'answer',
      'turn',
      'reply',
      'answer',
    ]);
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
    expect(shape(rows(t))).toEqual(['user', 'work', 'user', 'work', 'text']);
  });
});

describe('a running turn', () => {
  const live: LiveState = { kind: 'working' };

  it('has its work folded, its last line saying what runs; opened, the work grows on it', () => {
    const t = timeline(user('go'), read('r1'), text('m1', 'Now the tests.'), bash('b1', false));
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'work']);
    const [work] = works(list);
    const asked = t.items[0];
    expect(work).toMatchObject({
      open: false,
      opens: true,
      spent: null,
      live: { state: live, since: asked?.kind === 'user' ? asked.ts : -1 },
    });
    const open = rows(t, { running: true, live: () => live, open: opened() });
    expect(shape(open)).toEqual(['user', 'work+', 'step:call', 'note', 'step:call']);
    expect(open.at(-1)).toMatchObject({ at: { work: work?.id, last: true } });
  });

  it('shows the text that streams at its end as the answer, under the line that says it works', () => {
    const t = timeline(user('go', 'us'), text('m1', 'Here is'));
    const list = rows(t, { running: true, live: () => null });
    expect(shape(list)).toEqual(['user', 'work', 'text']);
    expect(works(list)[0]).toMatchObject({ opens: false, live: { state: null } });
    // The text the work goes on after stands on its line, which keeps its key.
    const on = timeline(user('go', 'us'), text('m1', 'Here is'), read('r1'));
    const id = works(list)[0]?.id;
    expect(works(rows(on, { running: true, live: () => live }))[0]?.id).toBe(id);
  });

  it('opened by the user while it runs, stays open when it ends; nobody opened it, it stays folded', () => {
    const running = timeline(user('go', 'u1'), read('r1'));
    const id = works(rows(running, { running: true, live: () => live }))[0]?.id ?? '';
    const own = { has: (k: string) => k === id };
    expect(shape(rows(running, { running: true, live: () => live, open: own }))).toEqual([
      'user',
      'work+',
      'step:call',
    ]);
    const ended = timeline(user('go', 'u1'), read('r1'), text('m1', 'Done.'), done());
    expect(works(rows(ended))[0]?.id).toBe(id);
    expect(shape(rows(ended))).toEqual(['user', 'work', 'text']);
    expect(shape(rows(ended, { open: own }))).toEqual(['user', 'work+', 'step:call', 'text']);
  });

  it('says what runs in a line of its own where its last work came before a divider', () => {
    const t = timeline(
      user('go'),
      read('r1'),
      ev('compactionStarted', { trigger: 'auto' }),
      ev('compactionFinished', { trigger: 'auto' }),
    );
    const list = rows(t, { running: true, live: () => ({ kind: 'compacting' }) });
    expect(shape(list)).toEqual(['user', 'work', 'divider:compacted', 'work']);
    expect(works(list).map((w) => w.live?.state?.kind ?? null)).toEqual([null, 'compacting']);
  });

  it('shows the live line of a turn the CLI goes on with by itself', () => {
    const t = timeline(user('go'), text('m1', 'Done.'), done());
    const list = rows(t, { running: true, live: () => live });
    expect(shape(list)).toEqual(['user', 'work', 'text', 'work']);
    expect(list.at(-1)).toMatchObject({ space: 'turn', work: { live: { state: live, since: null } } });
  });
});

describe('many steps', () => {
  it('a turn of 300 calls is a row each once opened, with keys of their own', () => {
    const list: SessionEvent[] = [user('go')];
    for (let i = 0; i < 300; i++) list.push(...(i % 2 ? read(`r${i}`) : bash(`b${i}`)));
    list.push(text('m1', 'Done.'), done());
    const all = rows(timeline(list), { open: opened() });
    expect(all.filter((r) => r.kind === 'step')).toHaveLength(300);
    expect(new Set(all.map((r) => r.key)).size).toBe(all.length);
    // Folded, the turn is three rows.
    expect(rows(timeline(list))).toHaveLength(3);
  });
});

describe('reveal (shell 6.1)', () => {
  it('finds the step of a call, a message and an end; the line where its work is folded', () => {
    const t = timeline(user('go', 'u1'), read('r1'), bash('b1'), text('m1', 'Done.'), done());
    const list = rows(t, { open: opened() });
    expect(rowOf(list, 'b1')).toMatchObject({ kind: 'step', key: 'b1' });
    expect(rowOf(list, 'user:u1')?.kind).toBe('user');
    const end = t.items.find((i) => i.kind === 'turn')?.key ?? '';
    expect(rowOf(list, end)?.kind).toBe('text');
    expect(rowOf(list, 'nothing')).toBeNull();
    expect(rowOf(rows(t), 'b1')).toMatchObject({ kind: 'work' });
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
    expect(shape(rows(t))).toEqual(['user', 'work', 'line:failed', 'user', 'text']);
  });
});
