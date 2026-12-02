// The live line: what the running turn does, by precedence, in
// the words of the one verb table; "Run in background" after 2 s; the line after an approval;
// live thinking; queued messages; replays.
import { describe, expect, it } from 'vitest';
import { i18n } from '$lib/i18n/index.svelte';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { canMoveToBackground, liveState, liveWords, movable, type LiveFacts } from './live';
import { ChatTimeline, SubagentItem, TextItem, ThinkingItem, ToolItem } from './timeline.svelte';
import { splitTurns, turnRows, viewRows } from './turns';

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
    kind: { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}

const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

function manual(): { timeline: ChatTimeline; frame: () => void } {
  const queue: (() => void)[] = [];
  const timeline = new ChatTimeline((run) => queue.push(run));
  return {
    timeline,
    frame: () => {
      for (const run of queue.splice(0)) run();
    },
  };
}

const permission = (id: string): Value => ({
  id,
  sessionId: 's1',
  itemId: null,
  kind: { type: 'permission' },
  title: 'Read',
  payload: { toolName: 'Read', toolInput: { file_path: 'x' } },
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
  ],
  form: null,
  expiresAt: null,
});

const facts = (timeline: ChatTimeline, over: Partial<LiveFacts> = {}): LiveFacts => ({
  starting: false,
  retrying: null,
  compacting: false,
  waiting: false,
  items: splitTurns(timeline.items).at(-1)?.items ?? [],
  ...over,
});
const say = (timeline: ChatTimeline, over: Partial<LiveFacts> = {}, now = 0) => {
  const state = liveState(facts(timeline, over));
  return state ? liveWords(state, now, i18n.t, 'C:\\src\\app') : null;
};

describe('the live line', () => {
  it('says what runs, highest precedence first, and nothing else', () => {
    const { timeline, frame } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'go' })));
    expect(say(timeline)?.word).toBe('Working');
    expect(say(timeline, { starting: true, retrying: { at: 5 } })?.word).toBe('Starting');
    expect(say(timeline, { retrying: { at: 8_400 }, compacting: true }, 0)?.word).toBe('Retrying in 9s');
    expect(say(timeline, { retrying: { at: null } })?.word).toBe('Retrying');
    expect(say(timeline, { compacting: true })?.word).toBe('Compacting the context');
    // Text that streams says it itself.
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hel' }, { seq: 0 })),
    );
    frame();
    expect(say(timeline)).toBeNull();
    timeline.apply(
      events(
        ev(
          'agentThinkingProgress',
          { messageId: 'm2', blockIndex: 0, estimatedTokens: 2300, started: true },
          { seq: 0 },
        ),
      ),
    );
    expect(say(timeline)).toEqual({ word: 'Thinking', target: '', title: '' });
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'b1',
          name: 'Bash',
          kind: 'bash',
          input: { command: 'cargo test\n--nocapture' },
        }),
      ),
    );
    expect(say(timeline)).toEqual({
      word: 'Running',
      target: 'cargo test',
      title: 'cargo test\n--nocapture',
    });
    // A card that waits: the dock says it, not the line.
    expect(say(timeline, { waiting: true })).toBeNull();
  });

  it('names a task a running TaskUpdate is about by the subject the chat gave it', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', {
          toolUseId: 'c1',
          name: 'TaskCreate',
          kind: 'checklist',
          input: { subject: 'Write the test', description: 'Write it.' },
        }),
        ev('toolCallFinished', {
          toolUseId: 'c1',
          result: { text: 'Task #1 created successfully: Write the test', truncated: false, bytes: 44 },
          structured: { kind: 'task', tool: 'TaskCreate', task: { id: '1', subject: 'Write the test' } },
        }),
        ev('toolCallStarted', {
          toolUseId: 'u1',
          name: 'TaskUpdate',
          kind: 'checklist',
          input: { taskId: '1', status: 'completed' },
        }),
      ),
    );
    const state = liveState(facts(timeline));
    if (!state) throw new Error('nothing runs');
    const tasks = (id: string) => timeline.taskSubject(id);
    expect(liveWords(state, 0, i18n.t, null, tasks)).toMatchObject({
      word: 'Completing',
      target: 'Write the test',
    });
    // Without the chat's subjects: by its id.
    expect(liveWords(state, 0, i18n.t, null)).toMatchObject({ word: 'Completing', target: '#1' });
  });

  it('says what a running read, edit or page acts on; an agent alone says nothing more than its window', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', {
          toolUseId: 'r1',
          name: 'Read',
          kind: 'read',
          input: { file_path: 'C:\\src\\app\\lifecycle.rs' },
        }),
      ),
    );
    expect(say(timeline)).toMatchObject({ word: 'Reading', target: 'lifecycle.rs' });
    timeline.apply(
      events(
        ev('toolCallFinished', { toolUseId: 'r1', result: { text: 'ok', truncated: false, bytes: 2 } }),
        ev('toolCallStarted', {
          toolUseId: 'f1',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'web-fetch', description: 'Fetch', prompt: 'https://docs.rs/tokio' },
        }),
        ev('subagentStarted', { toolUseId: 'f1', agentType: 'web-fetch', description: 'Fetch' }),
      ),
    );
    expect(say(timeline)).toMatchObject({ word: 'Opening', target: 'docs.rs' });
    timeline.apply(
      events(
        ev('toolCallFinished', { toolUseId: 'f1', result: { text: 'ok', truncated: false, bytes: 2 } }),
        ev('toolCallStarted', {
          toolUseId: 'a1',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'Explore', description: 'Map the crates' },
        }),
        ev('subagentStarted', { toolUseId: 'a1', agentType: 'Explore', description: 'Map the crates' }),
      ),
    );
    expect(say(timeline)).toBeNull();
    // While only agents run their steps say it, on the line of the turn's work opened.
    const rows = viewRows({
      items: timeline.items,
      running: true,
      open: { has: (key) => key.startsWith('work:') },
      card: () => undefined,
      confirmed: () => false,
      live: () => null,
    });
    expect(rows.map((r) => r.kind)).toEqual(['user', 'work', 'step', 'step', 'step']);
    // A provisional edit says it is written; another provisional call only that it works.
    timeline.apply(
      events(
        ev(
          'toolInputProgress',
          { toolUseId: 'w1', name: 'Write', kind: 'write', bytes: 0, started: true },
          { seq: 0 },
        ),
      ),
    );
    expect(say(timeline)).toEqual({ word: 'Writing', target: '', title: '' });
  });

  it('stays away while agents run, also after a checklist the main thread wrote beside them', () => {
    const { timeline } = manual();
    const todos = (id: string) =>
      ev('toolCallStarted', {
        toolUseId: id,
        name: 'TodoWrite',
        kind: 'todo',
        input: { todos: [{ content: 'Fix', activeForm: 'Fixing', status: 'in_progress' }] },
      });
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', {
          toolUseId: 'a1',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'Plan', description: 'Draft the fix', run_in_background: true },
        }),
        ev('subagentStarted', { toolUseId: 'a1', agentType: 'Plan', description: 'Draft the fix' }),
        ev('toolCallFinished', {
          toolUseId: 'a1',
          result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
          background: { status: 'async_launched', taskId: 'task-a1' },
        }),
        ev('subagentBackgrounded', { toolUseId: 'a1', taskId: 'task-a1', via: 'launch' }),
        todos('t1'),
      ),
    );
    // Its call is still open: a checklist is no work of its own.
    expect(say(timeline)).toBeNull();
    timeline.apply(
      events(ev('toolCallFinished', { toolUseId: 't1', result: { text: 'ok', truncated: false, bytes: 2 } })),
    );
    expect(timeline.items.at(-1)?.kind).toBe('tool');
    expect(say(timeline)).toBeNull();
    // The main thread reads again: that is said.
    timeline.apply(
      events(
        ev('toolCallStarted', { toolUseId: 'r1', name: 'Read', kind: 'read', input: { file_path: 'a.rs' } }),
      ),
    );
    expect(say(timeline)?.word).toBe('Reading');
    // Without a running agent, a checklist's turn works on.
    const alone = manual().timeline;
    alone.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        todos('t2'),
        ev('toolCallFinished', { toolUseId: 't2', result: { text: 'ok', truncated: false, bytes: 2 } }),
      ),
    );
    expect(say(alone)?.word).toBe('Working');
  });

  it('offers "Run in background" for the main thread’s command or agent, after 2 s', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', { toolUseId: 'r1', name: 'Read', kind: 'read', input: {} }),
      ),
    );
    expect(movable(timeline.items)).toBeNull();
    timeline.apply(events(ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: {} })));
    expect(movable(timeline.items)?.key).toBe('b1');
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'a1',
          name: 'Agent',
          kind: 'task',
          input: { subagent_type: 'Plan' },
        }),
        ev('subagentStarted', { toolUseId: 'a1', agentType: 'Plan', description: 'Plan it' }),
      ),
    );
    expect(movable(timeline.items)).toBeInstanceOf(SubagentItem);
    expect(canMoveToBackground(1000, 2999)).toBe(false);
    expect(canMoveToBackground(1000, 3000)).toBe(true);
  });
});

describe('the line after an approval (BT-18, bugs-reported 7)', () => {
  it('says Working while the answered card is the last item; nothing while one waits', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'read it' }, { itemId: 'u1' }),
        ev('toolCallStarted', { toolUseId: 't1', name: 'Read', kind: 'read', input: { file_path: 'x' } }),
        ev('interactionOpened', { request: permission('c1') }),
        ev('interactionAnswered', { requestId: 'c1', optionId: 'allow-once' }),
        ev('toolCallFinished', { toolUseId: 't1', result: { text: 'ok' } }),
      ),
    );
    expect(timeline.items.at(-1)?.kind).toBe('card');
    expect(liveState(facts(timeline))).toEqual({ kind: 'working' });
    expect(liveState(facts(timeline, { waiting: true }))).toBeNull();
  });
});

describe('live thinking', () => {
  it('opens a thinking item at its start and ends it with its final block', () => {
    const { timeline } = manual();
    const progress = (extra: Record<string, Value>, ts: number) =>
      ev('agentThinkingProgress', { messageId: 'm1', blockIndex: 0, ...extra }, { seq: 0, ts });
    timeline.apply(events(ev('userPrompt', { text: 'why?' }, { ts: 1000 })));
    timeline.apply(events(progress({ estimatedTokens: 0, started: true }, 2000)));
    const item = timeline.get('th:m1:0') as ThinkingItem;
    expect(item).toBeInstanceOf(ThinkingItem);
    expect(item.streaming).toBe(true);
    expect(item.startedAt).toBe(2000);
    // The final block (text omitted, as Opus 5.5 sends it) ends it.
    timeline.apply(
      events(
        ev('agentThinking', { messageId: 'm1', blockIndex: 0, text: '', redacted: false }, { ts: 14_000 }),
      ),
    );
    expect(item.streaming).toBe(false);
    expect(item.readable).toBe(false);
    expect((item.endedAt ?? 0) - item.startedAt).toBe(12_000);
  });

  it('times thinking without deltas from the last visible step (CU-09)', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'read it' }, { ts: 1000 }),
        ev('toolCallStarted', { toolUseId: 't9', name: 'Read', kind: 'read', input: {} }, { ts: 77_800 }),
        ev('interactionOpened', { request: permission('c2') }, { ts: 78_000 }),
        ev('interactionAnswered', { requestId: 'c2', optionId: 'allow-once' }, { ts: 83_300 }),
        ev('toolCallFinished', { toolUseId: 't9', result: { text: 'ok' } }, { ts: 83_400 }),
        // The real chat: usageUpdated and agentThinking share a time 8.4 s later.
        ev('usageUpdated', { contextTokens: 10 }, { ts: 91_800 }),
        ev('agentThinking', { messageId: 'm9', blockIndex: 0, text: '', redacted: false }, { ts: 91_800 }),
      ),
    );
    const item = timeline.get('th:m9:0') as ThinkingItem;
    expect((item.endedAt ?? 0) - item.startedAt).toBe(8400);
  });
});

describe('a message sent while text streams (CU-06)', () => {
  it('waits after the conversation; the streaming block goes on; it joins at the turn end', () => {
    const { timeline, frame } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'first' }, { itemId: 'u1' })));
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hello ' }, { seq: 0 })),
    );
    frame();
    const local = timeline.addLocal('second', [], Date.now(), true);
    timeline.apply(events(ev('userPrompt', { text: 'second', queued: true }, { itemId: 'u2' })));
    timeline.apply(
      events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'world' }, { seq: 0 })),
    );
    frame();
    const text = timeline.get('t:m1:0') as TextItem;
    expect(text.text).toBe('Hello world');
    expect(text.streaming).toBe(true);
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'text']);
    expect(timeline.queued).toEqual([local]);
    expect(local.pending).toBe(false);
    timeline.apply(
      events(
        ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Hello world' }),
        ev('turnCompleted', { durationMs: 1, usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }),
      ),
    );
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'text', 'turn', 'user']);
    // The answer of the first turn is its text; the second message starts a turn of its own.
    const [first, second] = splitTurns(timeline.items);
    expect(first?.end?.kind).toBe('turn');
    expect(second?.messages.map((m) => m.text)).toEqual(['second']);
    const rows = first
      ? turnRows(first, {
          last: false,
          running: false,
          open: { has: () => false },
          card: () => undefined,
          confirmed: () => false,
          live: () => null,
        })
      : [];
    expect(rows.map((r) => r.kind)).toEqual(['user', 'work', 'text']);
    expect(timeline.queued).toEqual([]);
    expect(timeline.turnOpen).toBe(false);
  });

  it('starts a turn when the runtime says the message was not queued', () => {
    const { timeline } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'first' })));
    timeline.addLocal('second', [], Date.now(), true);
    timeline.apply(events(ev('userPrompt', { text: 'second', queued: false }, { itemId: 'u2' })));
    expect(timeline.queued).toEqual([]);
    expect(timeline.items.map((i) => i.kind)).toEqual(['user', 'user']);
  });
});

describe('the end of a replay (CU-04)', () => {
  it('settles a dead run: no streaming, no running tool, no open turn', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', { toolUseId: 't1', name: 'Bash', kind: 'bash', input: { command: 'x' } }),
      ),
    );
    expect(timeline.turnOpen).toBe(true);
    timeline.apply(events(ev('replayDone', { lastSeq: 2, running: false }, { seq: 0 })));
    expect((timeline.get('t1') as ToolItem).phase).toBe('failed');
    expect(timeline.turnOpen).toBe(false);
    // A running chat keeps its turn.
    const other = manual().timeline;
    other.apply(events(ev('userPrompt', { text: 'go' }), ev('replayDone', { running: true }, { seq: 0 })));
    expect(other.turnOpen).toBe(true);
  });
});
