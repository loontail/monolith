import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, chatStateOf, kindName, storedStatus, type ChatEvent } from './events';
import { MarkdownStream } from './markdownStream';
import { ChatTimeline, SubagentItem, TextItem, ThinkingItem, ToolItem } from './timeline.svelte';
import { outputText, relativePath, resultFileCount, toolView } from './tools';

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

/** A timeline whose frame callbacks run only when the test says so. */
function manual(): { timeline: ChatTimeline; frame: () => void; queued: () => number } {
  const queue: (() => void)[] = [];
  const timeline = new ChatTimeline((run) => queue.push(run));
  return {
    timeline,
    frame: () => {
      const runs = queue.splice(0);
      for (const run of runs) run();
    },
    queued: () => queue.length,
  };
}

describe('turns of edits', () => {
  it('numbers the turns and gives each edit the turn it was called in', () => {
    const { timeline } = manual();
    const call = (id: string) => [
      ev('toolCallStarted', { toolUseId: id, name: 'Edit', kind: 'edit', input: { file_path: 'C:\\p\\a' } }),
      ev('toolCallFinished', { toolUseId: id, result: { text: 'ok', truncated: false, bytes: 2 } }),
    ];
    const done = () => ev('turnCompleted', { durationMs: 1, usage: { input: 1, output: 1 } });
    timeline.apply(
      events(
        ev('userPrompt', { prompt: 'one', text: 'one' }),
        ...call('a'),
        done(),
        ev('userPrompt', { prompt: 'two', text: 'two' }),
        ...call('b'),
        ...call('c'),
        ev('turnFailed', { subtype: 'error', message: 'x' }),
        // A turn the CLI started itself has no user message.
        ...call('d'),
        done(),
      ),
    );
    expect(timeline.edits.map((x) => [x.key, x.turn])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 1],
      ['d', 2],
    ]);
    const ends = timeline.items.filter((i) => i.kind === 'turn' || i.kind === 'failed');
    expect(ends.map((x) => [x.turn, x.edits.map((e) => e.key)])).toEqual([
      [0, ['a']],
      [1, ['b', 'c']],
      [2, ['d']],
    ]);
  });
});

describe('event adapter', () => {
  it('reads kinds as variants or as `other` names', () => {
    expect(kindName({ kind: { type: 'agentText' } })).toBe('agentText');
    expect(kindName({ kind: { type: 'other', value: 'agentTextDelta' } })).toBe('agentTextDelta');
    const e = chatEvent({
      ...ev('x'),
      kind: { type: 'agentText' },
      payload: { messageId: 'm', blockIndex: 1, text: 'hi' },
    });
    expect(e).toMatchObject({ type: 'text', messageId: 'm', blockIndex: 1, text: 'hi', parent: null });
  });

  it('reads both status shapes and maps stored states', () => {
    expect(chatEvent(ev('statusChanged', { state: 'needsYou', reason: 'card' }))).toMatchObject({
      type: 'status',
      state: 'needsYou',
      reason: 'card',
    });
    expect(
      chatEvent(ev('statusChanged', { status: { state: 'blocked', kind: 'permission' } })),
    ).toMatchObject({
      state: 'needsYou',
    });
    expect(chatStateOf('failed')).toBe('error');
    expect(chatStateOf('nonsense')).toBeNull();
    expect(storedStatus('needsYou')).toEqual({ state: 'blocked', kind: 'permission' });
    expect(storedStatus('error')).toEqual({ state: 'failed' });
  });

  it('reads the init event and drops unknown kinds', () => {
    const init = chatEvent(
      ev('vendorSessionStarted', {
        vendorSessionId: 'v1',
        model: 'opus',
        permissionMode: 'default',
        cwd: 'C:\\src\\x',
        tools: ['Read', 'Bash'],
        slashCommands: ['compact', { name: 'review' }],
        mcpServers: [{ name: 'tracker', status: 'connected' }],
        apiKeySource: 'none',
      }),
    );
    expect(init).toMatchObject({
      type: 'init',
      slashCommands: ['compact', 'review'],
      mcpServers: [{ name: 'tracker', status: 'connected' }],
      apiKeySource: 'none',
    });
    expect(chatEvent(ev('somethingNew', { a: 1 }))).toBeNull();
    // A tool call without its id cannot be placed.
    expect(chatEvent(ev('toolCallStarted', { name: 'Read' }))).toBeNull();
  });

  it('reads the kind the adapter sent; one it does not know is another tool', () => {
    const kind = (p: Record<string, Value>) =>
      (chatEvent(ev('toolCallStarted', { toolUseId: 't', name: 'Read', ...p })) as { kind: string }).kind;
    expect(kind({ kind: 'read' })).toBe('read');
    expect(kind({ kind: 'search' })).toBe('search');
    expect(kind({ kind: 'somethingNew' })).toBe('other');
    expect(kind({})).toBe('other');
  });

  it('reads tool results, todos and turn usage', () => {
    expect(
      chatEvent(
        ev('toolCallFinished', { toolUseId: 't', result: { text: 'ok', truncated: true, bytes: 70000 } }),
      ),
    ).toMatchObject({ type: 'toolFinished', result: { text: 'ok', truncated: true, bytes: 70000 } });
    expect(
      chatEvent(
        ev('taskListChanged', {
          todos: [
            { content: 'A', activeForm: 'Doing A', status: 'in_progress' },
            { content: '', status: 'pending' },
            { content: 'B', status: 'weird' },
          ],
        }),
      ),
    ).toMatchObject({
      todos: [
        { content: 'A', activeForm: 'Doing A', status: 'in_progress' },
        { content: 'B', activeForm: 'B', status: 'pending' },
      ],
    });
    expect(
      chatEvent(ev('turnCompleted', { durationMs: 1200, costUsd: 0.02, usage: { input: 10, output: 5 } })),
    ).toMatchObject({ usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.02 });
  });
});

describe('markdown while it streams', () => {
  it('keeps complete blocks as the same objects and marks an open fence partial', () => {
    const md = new MarkdownStream();
    const a = md.update('Intro paragraph.\n\n```rust\nfn main() {');
    expect(a.map((b) => b.t)).toEqual(['p', 'code']);
    expect(a[1]).toMatchObject({ t: 'code', lang: 'rust', partial: true });
    const b = md.update('Intro paragraph.\n\n```rust\nfn main() {}\n```\n\nAfter');
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toMatchObject({ t: 'code', lang: 'rust' });
    expect((b[1] as { partial?: boolean }).partial).toBeFalsy();
    expect(b.map((x) => x.t)).toEqual(['p', 'code', 'p']);
    // Completing with the same text parses nothing again.
    const done = md.finish('Intro paragraph.\n\n```rust\nfn main() {}\n```\n\nAfter');
    expect(done[0]).toBe(a[0]);
    expect(done[1]).toBe(b[1]);
  });

  it('parses a final text that differs, and a table', () => {
    const md = new MarkdownStream();
    md.update('Hello');
    const done = md.finish('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(done.map((x) => x.t)).toEqual(['table']);
  });
});

describe('ChatTimeline', () => {
  it('appends streamed text once per frame and lets the final text win', () => {
    const { timeline, frame, queued } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'Explain' })));
    timeline.apply(
      events(
        ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'Hel' }),
        ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: 'lo' }),
      ),
    );
    const text = timeline.items[1] as TextItem;
    expect(text).toBeInstanceOf(TextItem);
    expect(text.text).toBe('');
    expect(queued()).toBe(1);
    frame();
    expect(text.text).toBe('Hello');
    expect(text.streaming).toBe(true);
    timeline.apply(events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: ' wor' })));
    timeline.apply(events(ev('agentText', { messageId: 'm1', blockIndex: 0, text: 'Hello world.' })));
    frame();
    expect(text.text).toBe('Hello world.');
    expect(text.streaming).toBe(false);
    // Late deltas of a finished block are ignored.
    timeline.apply(events(ev('agentTextDelta', { messageId: 'm1', blockIndex: 0, delta: '!!' })));
    frame();
    expect(text.text).toBe('Hello world.');
    expect(text.blocks.map((b) => b.t)).toEqual(['p']);
  });

  it('publishes the item list once per batch, not per event', () => {
    const { timeline } = manual();
    const before = timeline.items;
    timeline.apply(
      events(
        ev('agentText', { messageId: 'a', blockIndex: 0, text: 'one' }),
        ev('agentText', { messageId: 'b', blockIndex: 0, text: 'two' }),
      ),
    );
    expect(timeline.items).not.toBe(before);
    expect(timeline.items).toHaveLength(2);
    const same = timeline.items;
    timeline.apply(events(ev('agentText', { messageId: 'a', blockIndex: 0, text: 'one, again' })));
    expect(timeline.items).toBe(same);
  });

  it('confirms an optimistic message instead of adding it twice', () => {
    const { timeline } = manual();
    const local = timeline.addLocal('Run the tests', []);
    expect(local.pending).toBe(true);
    timeline.apply(events(ev('userPrompt', { text: 'Run the tests' }, { itemId: 'i1' })));
    expect(timeline.items).toHaveLength(1);
    expect(local.pending).toBe(false);
    expect(local.itemId).toBe('i1');
    // A failed send takes it out again.
    const other = timeline.addLocal('nope', []);
    timeline.removeLocal(other);
    expect(timeline.items).toEqual([local]);
  });

  it('times thinking from the event before it to its final block', () => {
    const { timeline } = manual();
    timeline.apply(events(ev('userPrompt', { text: 'q' })));
    const start = seq * 1000;
    timeline.apply(
      events(ev('agentThinking', { messageId: 'm', blockIndex: 0, text: 'hmm', redacted: false })),
    );
    const thinking = timeline.items[1] as ThinkingItem;
    expect(thinking).toBeInstanceOf(ThinkingItem);
    expect(thinking.startedAt).toBe(start);
    expect(thinking.endedAt).toBe(start + 1000);
  });

  it('gives a subagent’s thinking, which comes whole and untimed, no time of its own', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('toolCallStarted', { toolUseId: 'call', name: 'Agent', kind: 'task', input: {} }),
        ev('subagentStarted', { toolUseId: 'call', agentType: 'Explore', description: 'Look' }),
        ev('toolCallStarted', {
          toolUseId: 'r1',
          name: 'Read',
          kind: 'read',
          input: {},
          parentToolUseId: 'call',
        }),
        ev('agentThinking', {
          messageId: 'sub',
          blockIndex: 0,
          text: '',
          redacted: false,
          parentToolUseId: 'call',
        }),
      ),
    );
    const agent = timeline.items[0] as SubagentItem;
    const thinking = agent.children[1] as ThinkingItem;
    expect(thinking).toBeInstanceOf(ThinkingItem);
    expect(thinking.endedAt).toBe(thinking.startedAt);
  });

  it('nests subagent output under its Task call and counts its tools', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'task1',
          name: 'Task',
          kind: 'task',
          input: { subagent_type: 'Explore', description: 'Find the PTY code' },
        }),
        ev('subagentStarted', { toolUseId: 'task1', agentType: 'Explore', description: 'Find the PTY code' }),
        ev('toolCallStarted', {
          toolUseId: 'r1',
          name: 'Read',
          kind: 'read',
          input: {},
          parentToolUseId: 'task1',
        }),
        ev('toolCallStarted', {
          toolUseId: 'g1',
          name: 'Grep',
          kind: 'search',
          input: {},
          parentToolUseId: 'task1',
        }),
        ev('agentText', { messageId: 'sub', blockIndex: 0, text: 'Found it', parentToolUseId: 'task1' }),
        // A nested subagent inside the first one.
        ev('toolCallStarted', {
          toolUseId: 'task2',
          name: 'Task',
          kind: 'task',
          input: {},
          parentToolUseId: 'task1',
        }),
        ev('toolCallStarted', {
          toolUseId: 'r2',
          name: 'Read',
          kind: 'read',
          input: {},
          parentToolUseId: 'task2',
        }),
      ),
    );
    expect(timeline.items).toHaveLength(1);
    const sub = timeline.items[0] as SubagentItem;
    expect(sub).toBeInstanceOf(SubagentItem);
    expect(sub.agentType).toBe('Explore');
    expect(sub.description).toBe('Find the PTY code');
    expect(sub.children.map((c) => c.key)).toEqual(['r1', 'g1', 't:sub:0', 'task2']);
    expect(sub.toolCount).toBe(4);
    const inner = sub.children[3] as SubagentItem;
    expect(inner.children.map((c) => c.key)).toEqual(['r2']);
    timeline.apply(
      events(
        ev('toolCallFinished', {
          toolUseId: 'task1',
          result: { text: 'Report', truncated: false, bytes: 6 },
        }),
        ev('subagentStopped', { toolUseId: 'task1', agentType: 'Explore', description: '' }),
      ),
    );
    expect(sub.phase).toBe('done');
    expect(sub.result?.text).toBe('Report');
  });

  it('starts a subagent block for children that arrive before their Task call', () => {
    const { timeline } = manual();
    timeline.apply(
      events(ev('toolCallStarted', { toolUseId: 'r', name: 'Read', input: {}, parentToolUseId: 'tx' })),
    );
    expect(timeline.items[0]).toBeInstanceOf(SubagentItem);
    expect((timeline.items[0] as SubagentItem).children[0]?.key).toBe('r');
  });

  it('settles tools, keeps edits, totals usage and ends the turn', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('userPrompt', { text: 'go' }),
        ev('toolCallStarted', {
          toolUseId: 'e1',
          name: 'Edit',
          kind: 'edit',
          input: { file_path: 'C:\\src\\x\\a.rs', old_string: 'a\n', new_string: 'b\nc\n' },
        }),
        ev('toolCallFinished', { toolUseId: 'e1', result: { text: 'ok', truncated: false, bytes: 2 } }),
        ev('toolCallStarted', { toolUseId: 'b1', name: 'Bash', kind: 'bash', input: { command: 'sleep 9' } }),
        ev('agentText', { messageId: 'm', blockIndex: 1, text: 'Done.' }),
        ev('turnCompleted', {
          durationMs: 4000,
          numTurns: 2,
          costUsd: 0.5,
          usage: { input: 100, output: 20, cacheRead: 1000, cacheWrite: 10 },
          contextTokens: 12000,
        }),
      ),
    );
    const edit = timeline.get('e1') as ToolItem;
    expect(edit.phase).toBe('done');
    expect(timeline.edits).toEqual([edit]);
    expect(edit.diffs?.[0]?.lines.map((l) => l.kind)).toEqual(['del', 'add', 'add']);
    expect((timeline.get('b1') as ToolItem).phase).toBe('done');
    const footer = timeline.items.at(-1);
    expect(footer).toMatchObject({ kind: 'turn', durationMs: 4000, edits: [edit] });
    expect(timeline.usage).toMatchObject({ input: 100, output: 20, cacheRead: 1000, turns: 1, costUsd: 0.5 });
    expect(timeline.turnOpen).toBe(false);
  });

  it('marks failures and interrupts', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('toolCallStarted', { toolUseId: 'b', name: 'Bash', input: { command: 'cargo test' } }),
        ev('toolCallFailed', { toolUseId: 'b', error: 'exit code 101' }),
        ev('toolCallStarted', { toolUseId: 'c', name: 'Bash', input: { command: 'sleep' } }),
        ev('turnFailed', { subtype: 'error_during_execution', interrupted: true, message: '' }),
      ),
    );
    expect(timeline.get('b')).toMatchObject({ phase: 'failed', error: 'exit code 101' });
    expect(timeline.get('c')).toMatchObject({ phase: 'failed' });
    expect(timeline.items.at(-1)).toMatchObject({ kind: 'stopped' });
    timeline.apply(
      events(
        ev('turnFailed', {
          subtype: 'error_max_turns',
          cause: 'maxTurns',
          message: 'Reached the turn limit',
        }),
      ),
    );
    expect(timeline.items.at(-1)).toMatchObject({
      kind: 'failed',
      failure: { cause: 'maxTurns', subtype: 'error_max_turns', message: 'Reached the turn limit' },
    });
  });

  it('takes todos from the task list and from TodoWrite input', () => {
    const { timeline } = manual();
    timeline.apply(
      events(
        ev('toolCallStarted', {
          toolUseId: 'td',
          name: 'TodoWrite',
          kind: 'todo',
          input: { todos: [{ content: 'A', activeForm: 'Doing A', status: 'in_progress' }] },
        }),
      ),
    );
    expect(timeline.todos).toHaveLength(1);
    timeline.apply(events(ev('taskListChanged', { todos: [{ content: 'B', status: 'completed' }] })));
    expect(timeline.todos).toEqual([{ id: null, content: 'B', activeForm: 'B', status: 'completed' }]);
  });

  it('places cards where they opened, once', () => {
    const { timeline } = manual();
    const request = { id: 'r1', sessionId: 's1', options: [], kind: { type: 'permission' } };
    timeline.apply(
      events(
        ev('toolCallStarted', { toolUseId: 'b', name: 'Bash', input: { command: 'ls' } }),
        ev('interactionOpened', { request }),
        ev('interactionOpened', { request }),
      ),
    );
    expect(timeline.items.map((i) => i.key)).toEqual(['b', 'card:r1']);
  });
});

describe('tool rows', () => {
  const tool = (
    name: string,
    kind: ToolItem['toolKind'],
    input: Value,
    phase: 'running' | 'done' = 'done',
  ) => ({
    name,
    kind,
    input,
    phase,
    result: null,
    mcpServer: null,
  });

  it('words each kind as a verb and a target', () => {
    const cwd = 'C:\\src\\monolith';
    expect(
      toolView(tool('Read', 'read', { file_path: 'C:\\src\\monolith\\src\\lib.rs' }), cwd),
    ).toMatchObject({
      verb: 'tool.read.done',
      target: 'lib.rs',
      title: 'C:\\src\\monolith\\src\\lib.rs',
    });
    expect(toolView(tool('Read', 'read', { file_path: 'C:\\other\\a.rs' }, 'running'), cwd)).toMatchObject({
      verb: 'tool.read.running',
      target: 'a.rs',
    });
    expect(toolView(tool('Bash', 'bash', { command: 'cargo test\n--nocapture' }), cwd)).toMatchObject({
      verb: 'tool.bash.done',
      target: 'cargo test',
      title: 'cargo test\n--nocapture',
    });
    expect(
      toolView(
        {
          ...tool('Grep', 'search', { pattern: 'foo' }),
          result: { text: 'a.rs:1:foo\na.rs:2:foo\nb.rs:3:foo', truncated: false, bytes: 1 },
        },
        cwd,
      ),
    ).toMatchObject({ verb: 'tool.grep.done', target: 'foo', note: { key: 'tool.note.inFiles', count: 2 } });
    expect(toolView(tool('WebFetch', 'web', { url: 'https://example.com/a?b' }), cwd)).toMatchObject({
      target: 'example.com',
      title: 'https://example.com/a?b',
    });
    // The server stands beside it, with its source (StepRow).
    expect(toolView(tool('mcp__tracker__create_issue', 'mcp', {}), cwd)).toMatchObject({
      verb: 'tool.use.done',
      target: 'create_issue',
      note: null,
    });
    expect(toolView(tool('TodoWrite', 'todo', { todos: [] }), cwd)).toMatchObject({
      verb: 'tool.plan.done',
      target: '',
    });
  });

  it('counts result files and shows the whole output', () => {
    expect(resultFileCount('a.rs\nb.rs\n\n')).toBe(2);
    expect(resultFileCount('No files found')).toBe(0);
    const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\r\n');
    expect(outputText(`${long}\r\n\n`).split('\n')).toHaveLength(400);
    expect(outputText('short\n')).toBe('short');
    expect(relativePath('C:/x/y.rs', null)).toBe('C:/x/y.rs');
  });
});

describe('highlighting', () => {
  it('turns code into runs of text with token classes', async () => {
    const { highlight, knownLanguage } = await import('./highlight');
    const runs = highlight('rust', 'fn main() { let x = 1; } // hi');
    expect(runs?.map((r) => r.text).join('')).toBe('fn main() { let x = 1; } // hi');
    expect(runs?.find((r) => r.text === 'fn')?.token).toBe('keyword');
    expect(runs?.find((r) => r.text.includes('// hi'))?.token).toBe('comment');
    expect(knownLanguage('svelte')).toBe(true);
    expect(knownLanguage('TS')).toBe(true);
    expect(highlight('nonsense', 'x')).toBeNull();
    expect(highlight(null, 'x')).toBeNull();
  });

  it('colours keywords, primitive types, strings, numbers and comments, and nothing else', async () => {
    const { highlight } = await import('./highlight');
    const of = (lang: string, code: string) =>
      Object.fromEntries((highlight(lang, code) ?? []).filter((r) => r.token).map((r) => [r.text, r.token]));
    // As drawn in the reference: names of functions and types stay plain.
    expect(of('rust', 'impl Session { pub fn resize(&self, cols: u16) -> Replay { 12 } }')).toEqual({
      impl: 'keyword',
      pub: 'keyword',
      fn: 'keyword',
      self: 'keyword',
      u16: 'keyword',
      '12': 'number',
    });
    const ts = of(
      'ts',
      'class Foo extends Bar { x: string = `a${b.c}d`; m(): void { return this.x; } } // hi',
    );
    expect(ts).toMatchObject({ class: 'keyword', string: 'keyword', void: 'keyword', this: 'keyword' });
    expect(ts).toMatchObject({ '`a': 'string', 'd`': 'string', '// hi': 'comment' });
    for (const plain of ['Foo', 'Bar', 'm', '${b.c}']) expect(ts).not.toHaveProperty([plain]);
    expect(of('csharp', 'int x = 1; string s = "a";')).toMatchObject({ int: 'keyword', string: 'keyword' });
    // Python's `int` is a built-in name there, not a keyword.
    expect(of('python', 'def f(x: int): return len(x)')).toEqual({ def: 'keyword', return: 'keyword' });
    // A tag's name is coloured, its attributes and brackets are not.
    expect(of('html', '<div class="x">y</div>')).toEqual({ div: 'keyword', '"x"': 'string' });
    expect(of('json', '{"a": [true, null, 1]}')).toEqual({ true: 'number', null: 'number', '1': 'number' });
    expect(of('diff', '+a\n-b')).toEqual({ '+a': 'addition', '-b': 'deletion' });
    expect(of('markdown', '# Title')).toEqual({ '# Title': 'heading' });
  });

  it('reads a scope that lowlight writes as two classes (title.class, variable.language)', async () => {
    const { highlight } = await import('./highlight');
    const runs = highlight('typescript', 'class Foo { m() { return this; } }') ?? [];
    expect(runs.find((r) => r.text === 'this')?.token).toBe('keyword');
    expect(runs.find((r) => r.text.includes('Foo'))?.token).toBeNull();
  });
});
