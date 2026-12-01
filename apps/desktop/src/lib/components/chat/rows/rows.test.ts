// The transcript's rows as markup (rendered on the server, no browser): the live line with the
// turn's clock, and a retry's without it; a call's window (waiting, its input still written, denied
// with its reason and hidden characters, a command with its exit code and time, one that runs, its
// long output cut); a thought and an answer with the line under them (one number of tokens, Copy and
// Fork under the pointer, always under the last); the lines that ask approvals again, a withdrawn
// answer, and a fresh view per chat. The clocks read a still time.

import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { windowStep, type WindowStep } from '$lib/chat/turns';
import {
  ChatTimeline,
  FailedItem,
  NoticeItem,
  TextItem,
  ThinkingItem,
  type ChatItem,
} from '$lib/chat/timeline.svelte';
import AnswerMessage from './AnswerMessage.svelte';
import LiveLine from './LiveLine.svelte';
import ThoughtMessage from './ThoughtMessage.svelte';
import ToolWindow from './ToolWindow.svelte';
import TurnLineRow from './TurnLineRow.svelte';
import WithdrawnLine from './WithdrawnLine.svelte';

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
    kind: (['permissionDenied', 'toolInputProgress'].includes(kind)
      ? { type: kind }
      : { type: 'other', value: kind }) as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
    ...extra,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);
/** The visible text of some markup (tags dropped, spaces folded). */
const textOf = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const noop = () => {};
const timeline = (...list: SessionEvent[]) => {
  const t = new ChatTimeline((run) => run());
  t.apply(events(...list));
  return t;
};
/** The window of an item of the chat. */
const stepOf = (item: ChatItem | undefined): WindowStep => {
  const step = item ? windowStep(item) : null;
  if (!step) throw new Error('no window');
  return step;
};
const win = (item: ChatItem | undefined, open = false) =>
  render(ToolWindow, { props: { step: stepOf(item), cwd: 'C:\\p', open, onToggle: noop } }).body;
/** The clocks read a still time: a slow run cannot add a second. */
const NOW = 1_800_000_000_000;
const stillClock = () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());
};

describe('the live line (2.6)', () => {
  stillClock();

  it('says what runs in words, then how long the turn runs; no tokens before the model wrote any', () => {
    const html = render(LiveLine, {
      props: { live: { kind: 'working' }, cwd: null, since: NOW - 14_000 },
    }).body;
    expect(textOf(html)).toBe('Working 0:14');
    expect(html).toContain('data-live-clock');
    expect(html).toContain('data-live="working"');
    // It says no more than it shows: no tooltip.
    expect(html).not.toContain('data-tip');
  });

  it('says what the model wrote in the turn so far, the number and the word: “Working 0:12 · 1.2k tokens”', () => {
    const line = (tokens: number, since: number | null) =>
      render(LiveLine, { props: { live: { kind: 'working' }, cwd: null, since, tokens } }).body;
    const html = line(1_234, NOW - 12_000);
    expect(textOf(html)).toBe('Working 0:12 · 1.2k tokens');
    expect(html).toContain('data-live-tokens');
    expect(textOf(line(246, NOW - 3_000))).toBe('Working 0:03 · 246 tokens');
    // A turn the CLI went on with by itself has no clock: the count alone.
    expect(textOf(line(80, null))).toBe('Working 80 tokens');
    expect(line(0, null)).not.toContain('data-live-tokens');
  });

  it('a retry says its own seconds, without the turn’s clock beside them', () => {
    const html = render(LiveLine, {
      props: { live: { kind: 'retrying', at: NOW + 4_000 }, cwd: null, since: NOW - 52_000 },
    }).body;
    expect(textOf(html)).toBe('Retrying in 4s');
    expect(html).not.toContain('data-live-clock');
  });
});

describe('a call’s window', () => {
  stillClock();
  const request = (toolUseId: string): Value => ({
    id: 'c1',
    sessionId: 's1',
    itemId: null,
    kind: { type: 'permission' },
    title: 'Bash',
    payload: { toolName: 'Bash', toolInput: {}, toolUseId },
    options: [],
    form: null,
    expiresAt: null,
  });
  const bash = (id: string, command: string, at: number) =>
    ev('toolCallStarted', { toolUseId: id, name: 'Bash', kind: 'bash', input: { command } }, { ts: at });

  it('a command is a terminal: its folder in the title bar, the command and its output, its exit code and time', () => {
    const t = timeline(
      bash('b1', 'cargo test -p runtime', 39_000),
      ev(
        'toolCallFinished',
        {
          toolUseId: 'b1',
          result: { text: 'test a ... ok', truncated: false, bytes: 13 },
          durationMs: 42_000,
        },
        { ts: 81_000 },
      ),
    );
    const html = win(t.get('b1'));
    expect(html).toContain('data-tool-window="terminal"');
    expect(textOf(html)).toContain('Terminal ~/p');
    expect(textOf(html)).toContain('$ cargo test -p runtime test a ... ok');
    expect(html).toContain('data-exit="0"');
    expect(textOf(html)).toContain('exit 0 42s');
    expect(html).toContain('aria-label="Copy output"');
  });

  it('a failed command is the window in red with its exit code', () => {
    const t = timeline(
      bash('b1', 'rg -n MAX_COLS', 1_000),
      ev('toolCallFailed', { toolUseId: 'b1', error: 'Exit code 1' }, { ts: 1_300 }),
    );
    const html = win(t.get('b1'));
    expect(html).toContain('data-mark="failed"');
    expect(html).toContain('bg-error-soft');
    expect(html).toContain('data-exit="1"');
    expect(textOf(html)).toContain('exit 1');
  });

  it('a call that runs counts its own time, a spinner for its sign and a bar under its title', () => {
    const t = timeline(bash('b1', 'cargo test', NOW - 14_000));
    const html = win(t.get('b1'));
    expect(html).toMatch(/data-window-time[^>]*>0:14</u);
    expect(html).toContain('window-run');
    expect(html).toContain('shimmer');
  });

  it('a waiting call says it waits for you (E8)', () => {
    const t = timeline(bash('t1', 'cargo test', 1_000), ev('interactionOpened', { request: request('t1') }));
    const html = win(t.get('t1'));
    expect(html).toContain('data-mark="waits"');
    expect(html).toContain('bg-attention-soft');
    expect(textOf(html)).toContain('Waits for you');
  });

  it('a streaming input says how much is written, and nothing else yet (E3)', () => {
    const t = timeline(
      ev(
        'toolInputProgress',
        { toolUseId: 'w1', name: 'Write', kind: 'write', bytes: 0, started: true },
        { seq: 0 },
      ),
      ev('toolInputProgress', { toolUseId: 'w1', bytes: 12_288 }, { seq: 0 }),
    );
    const html = win(t.get('w1'));
    expect(html).toContain('data-tool-window="write"');
    expect(html).not.toContain('data-window-body');
    expect(textOf(html)).toContain('12 KB');
  });

  it('a denial says who denied it and why, with its hidden characters shown as codes', () => {
    const t = timeline(
      bash('d1', 'rm -rf ../build', 1_000),
      ev('permissionDenied', {
        toolUseId: 'd1',
        toolName: 'Bash',
        reasonType: 'classifier',
        reason: 'Deletes files outside the project \u202E',
        message: 'Permission to use Bash has been denied.',
        hiddenCharacters: true,
      }),
      ev('toolCallFailed', { toolUseId: 'd1', error: 'Permission to use Bash has been denied.' }),
    );
    const html = win(t.get('d1'));
    expect(html).toContain('data-mark="denied"');
    expect(textOf(html)).toContain('Denied by Auto mode');
    expect(textOf(html)).toContain('Deletes files outside the project ⟨U+202E⟩');
    expect(textOf(html)).toContain('Holds hidden characters, shown as codes');
    // A denied call ran nothing: no output.
    expect(html).not.toContain('data-tool-output>');
    const alone = timeline(
      ev('permissionDenied', {
        toolUseId: 'x',
        toolName: 'Read',
        reasonType: 'rule',
        reason: 'Read(./.env) is denied',
      }),
    );
    const denial = alone.items.find((i) => i.kind === 'denial');
    expect(textOf(win(denial))).toContain('Read Denied by a rule');
  });

  it('a long output is cut inside the window, and shown whole on its "Show all"', () => {
    const out = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    const t = timeline(
      bash('b1', 'cargo test', 1_000),
      ev('toolCallFinished', { toolUseId: 'b1', result: { text: out, truncated: false, bytes: out.length } }),
    );
    const cut = win(t.get('b1'));
    expect(textOf(cut)).toContain('line 12');
    expect(textOf(cut)).not.toContain('line 13 ');
    expect(textOf(cut)).toContain('18 more lines');
    expect(cut).toContain('aria-expanded="false"');
    const whole = win(t.get('b1'), true);
    expect(textOf(whole)).toContain('line 30');
    expect(textOf(whole)).toContain('Show less');
  });

  it('a read shows the lines it read with the file’s numbers, and where they are in it', () => {
    const text = Array.from({ length: 3 }, (_, i) => `    ${84 + i}\tcode ${i}`).join('\n');
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 'r1',
        name: 'Read',
        kind: 'read',
        input: { file_path: 'C:\\p\\src\\a.rs' },
      }),
      ev('toolCallFinished', {
        toolUseId: 'r1',
        result: { text, truncated: false, bytes: text.length },
        structured: {
          v: 1,
          kind: 'read',
          tool: 'Read',
          type: 'text',
          startLine: 84,
          numLines: 3,
          totalLines: 212,
        },
      }),
    );
    const html = win(t.get('r1'));
    expect(textOf(html)).toContain('Read src/a.rs');
    expect(textOf(html)).toContain('84 code 0');
    expect(textOf(html)).toContain('Lines 84–86 of 212');
  });
});

describe('a thought and an answer', () => {
  stillClock();
  const thought = (text: string, estimate: number | null) => {
    const item = new ThinkingItem('th:m1:0', null, NOW - 9_000);
    item.text = text;
    item.streaming = false;
    item.endedAt = NOW;
    item.estimate = estimate;
    return item;
  };

  it('a thought is plain text under a quiet "Thinking", its time and the CLI’s estimate under it', () => {
    const html = render(ThoughtMessage, { props: { item: thought('Two callers.', 640) } }).body;
    expect(textOf(html)).toBe('Thinking Two callers. 9s · ≈640 tokens');
    // Its Copy is made when the pointer or the keys first come to it, and shows under them.
    expect(html).toContain('data-message-actions="hover"');
    expect(html).not.toContain('data-message-copy');
    const last = render(ThoughtMessage, { props: { item: thought('Two callers.', 640), last: true } }).body;
    expect(last).toContain('aria-label="Copy thought"');
    // Without words it says so, and still what it took.
    expect(textOf(render(ThoughtMessage, { props: { item: thought('', 410) } }).body)).toBe(
      'Thinking · text not shown 9s · ≈410 tokens',
    );
  });

  it('an agent’s thought says an estimate of its words and when it came, from the agent’s start', () => {
    const item = thought('Two callers.', null);
    const html = render(ThoughtMessage, { props: { item, agentStart: NOW - 23_000 } }).body;
    expect(textOf(html)).toBe('Thinking Two callers. 9s · ≈3 tokens · 0:14');
  });

  it('an answer says its reply’s exact tokens and its time, then Copy and Fork; the last one always', () => {
    const at = new Date(NOW);
    at.setHours(14, 2, 0, 0);
    const item = new TextItem('t:m2:0', null, at.getTime());
    item.text = 'Here it is';
    item.streaming = false;
    const html = render(AnswerMessage, { props: { item, tokens: 1104, onFork: noop } }).body;
    expect(textOf(html)).toContain('1,104 tokens · 14:02');
    expect(html).toContain('data-message-actions="hover"');
    expect(html).not.toContain('data-message-copy');
    const last = render(AnswerMessage, {
      props: {
        item,
        tokens: 1104,
        last: true,
        spent: {
          durationMs: 116_000,
          usage: { input: 1, output: 4685, cacheRead: 0, cacheWrite: 0, thinking: 0 },
        },
      },
    }).body;
    expect(last).toContain('data-message-actions="always"');
    expect(last).toContain('aria-label="Copy answer"');
    expect(last).not.toContain('data-message-fork');
    const forks = render(AnswerMessage, { props: { item, tokens: 1104, last: true, onFork: noop } }).body;
    expect(forks).toContain('aria-label="Fork from here"');
    expect(textOf(last)).toContain('Turn 1m 56s · 4,685 tokens');
  });
});

describe('lines', () => {
  it('a line that asks approvals again says only that; a rerouted model its name', () => {
    const line = (item: NoticeItem, kind: 'restart' | 'answeredBy' | 'refusal') =>
      textOf(
        render(TurnLineRow, {
          props: { line: { kind, item }, account: 'Main', model: 'opus', movedTo: null },
        }).body,
      );
    // Why the runtime closed the process is the Context Log's.
    expect(line(new NoticeItem('n1', 'restart'), 'restart')).toBe(
      'Approvals you gave in this chat will be asked again.',
    );
    expect(line(new NoticeItem('n2', 'refusal', 'x', 'claude-sonnet-5-5'), 'answeredBy')).toBe(
      'Answered by claude-sonnet-5-5',
    );
    expect(line(new NoticeItem('n3', 'refusal', ''), 'refusal')).toBe('The model declined to answer');
  });

  it('a failed turn offers Try again only when a message of the user’s began it', () => {
    const item = new FailedItem('turn:1', 1, null, {
      cause: 'overloaded',
      subtype: 'error_during_execution',
      message: 'Overloaded',
      limit: null,
      reason: null,
      details: '',
    });
    const line = (asked: boolean) =>
      render(TurnLineRow, {
        props: {
          line: { kind: 'failed', item },
          account: 'Main',
          model: 'opus',
          movedTo: null,
          act: noop,
          asked,
        },
      }).body;
    expect(line(true)).toContain('data-line-action="retry"');
    // A wakeup, a cron or an agent's end began it: there is nothing of the user's to send again.
    expect(line(false)).not.toContain('data-line-action');
    expect(textOf(line(false))).toContain('Claude is busy');
  });

  it('a withdrawn answer is a line that opens to it', () => {
    const item = new TextItem('t:m1:0', null, 1);
    item.text = "I can't help";
    item.retracted = 'refusalFallback';
    const closed = render(WithdrawnLine, { props: { item, open: false, onToggle: noop } }).body;
    expect(textOf(closed)).toBe('Withdrawn answer');
    expect(closed).toContain('aria-expanded="false"');
  });
});

describe('a chat switch (CU-11)', () => {
  const source = import.meta.glob(
    ['../../shell/views/ChatTab.svelte', '../../composer/PromptBox.svelte', '../dock/ComposerNotice.svelte'],
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  ) as Record<string, string>;

  it('mounts a fresh chat view per chat, so scroll, row heights and the composer start over', () => {
    const view = source['../../shell/views/ChatTab.svelte'] ?? '';
    const own = /\{#key chat\.session\.id\}([\s\S]*?)\{\/key\}/u.exec(view)?.[1] ?? '';
    expect(own).toContain('<ChatView {chat} {visible} />');
    // Its header too: a title that is being renamed is this chat's.
    expect(own).toContain('<ChatHeader {chat}');
    // A drag over the box and a pending paste are the prompt box's own state: a remount clears
    // them. A refused file is the chat's own notice (its view), not the box's.
    expect(source['../../composer/PromptBox.svelte']).toMatch(/let dragging = \$state/u);
    expect(source['../dock/ComposerNotice.svelte']).toContain('session.parts.view.problem');
  });
});
