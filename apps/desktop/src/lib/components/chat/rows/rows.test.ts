// The transcript's rows as markup (rendered on the server, no browser): the live line with the
// turn's clock, and a retry's without it; a step that waits, a provisional "Writing" step, a denied
// step with its reason and hidden characters, an edit group, the steps on their line (signs, times,
// exit codes, thoughts, the opened command, a skill's words in a card), the lines that ask approvals
// again, a withdrawn answer, the foot, and a fresh view per chat. The clocks read a still time.

import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { stepsOf, type Step, type WorkItem } from '$lib/chat/steps';
import { ChatTimeline, FailedItem, NoticeItem, TextItem, type ToolItem } from '$lib/chat/timeline.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';
import type { CardEntry } from '$lib/stores/cards.svelte';
import LiveLine from './LiveLine.svelte';
import StepDetails from './StepDetails.svelte';
import StepRow from './StepRow.svelte';
import TurnFoot from './TurnFoot.svelte';
import TurnLineRow from './TurnLineRow.svelte';
import WithdrawnLine from './WithdrawnLine.svelte';
import WorkLine from './WorkLine.svelte';
import WorkText from './WorkText.svelte';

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
const work = (t: ChatTimeline): WorkItem[] =>
  t.items.filter(
    (i): i is WorkItem =>
      i.kind === 'tool' || i.kind === 'thinking' || i.kind === 'subagent' || i.kind === 'denial',
  );
const step = (s: Step, open = false) =>
  render(StepRow, { props: { step: s, cwd: 'C:\\p', open, onToggle: noop } }).body;
const call = (item: ToolItem): Step => ({ kind: 'call', key: item.key, item });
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
    const session = new LiveSession('s1', (run) => run());
    const since = NOW - 14_000;
    const t = timeline(
      ev('userPrompt', { text: 'go' }, { ts: since }),
      ev('toolCallStarted', {
        toolUseId: 'b1',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'cargo test' },
      }),
    );
    const item = t.get('b1') as ToolItem;
    const html = render(LiveLine, {
      props: {
        session,
        live: { kind: 'call', item },
        cwd: null,
        open: false,
        opens: true,
        since,
        movable: null,
        onToggle: noop,
      },
    }).body;
    expect(textOf(html)).toBe('Running cargo test 0:14');
    expect(html).toContain('data-live-clock');
    expect(html).toContain('data-live="call"');
    expect(html).toContain('aria-expanded="false"');
    // It says no more than it shows: no tooltip.
    expect(html).not.toContain('data-tip');
  });

  it('says what the model wrote in the turn so far, the number and the word: “Thinking 0:12 · 1.2k tokens”', () => {
    const line = (tokens: number, since: number | null) =>
      render(LiveLine, {
        props: {
          session: undefined,
          live: { kind: 'thinking' },
          cwd: null,
          open: false,
          opens: false,
          since,
          tokens,
          movable: null,
          onToggle: noop,
        },
      }).body;
    const html = line(1_234, NOW - 12_000);
    expect(textOf(html)).toBe('Thinking 0:12 · 1.2k tokens');
    expect(html).toContain('data-live-tokens');
    expect(textOf(line(246, NOW - 3_000))).toBe('Thinking 0:03 · 246 tokens');
    // A turn the CLI went on with by itself has no clock: the count alone.
    expect(textOf(line(80, null))).toBe('Thinking 80 tokens');
    expect(line(0, null)).not.toContain('data-live-tokens');
  });

  it('says all of a command whose first line it shows', () => {
    const session = new LiveSession('s1', (run) => run());
    const t = timeline(
      ev('userPrompt', { text: 'go' }, { ts: NOW - 14_000 }),
      ev('toolCallStarted', {
        toolUseId: 'b2',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'cargo build\ncargo test --workspace' },
      }),
    );
    const item = t.get('b2') as ToolItem;
    const html = render(LiveLine, {
      props: {
        session,
        live: { kind: 'call', item },
        cwd: null,
        open: false,
        opens: true,
        movable: null,
        onToggle: noop,
      },
    }).body;
    expect(textOf(html)).toBe('Running cargo build');
    expect(html).toMatch(/data-tip="cargo build\ncargo test --workspace"/u);
  });

  it('a retry says its own seconds, without the turn’s clock beside them', () => {
    const html = render(LiveLine, {
      props: {
        session: undefined,
        live: { kind: 'retrying', at: NOW + 4_000 },
        cwd: null,
        open: false,
        opens: false,
        since: NOW - 52_000,
        movable: null,
        onToggle: noop,
      },
    }).body;
    expect(textOf(html)).toBe('Retrying in 4s');
    expect(html).not.toContain('data-live-clock');
  });
});

describe('steps', () => {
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

  it('a waiting call says it waits for you (E8)', () => {
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 't1',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'cargo test' },
      }),
      ev('interactionOpened', { request: request('t1') }),
    );
    const html = step(call(t.get('t1') as ToolItem));
    expect(textOf(html)).toContain('Running cargo test');
    expect(html).toContain('data-mark="waits"');
    expect(html).toContain('Waits for you');
  });

  it('a streaming input reads "Writing" and opens nothing (E3)', () => {
    const t = timeline(
      ev(
        'toolInputProgress',
        { toolUseId: 'w1', name: 'Write', kind: 'write', bytes: 0, started: true },
        { seq: 0 },
      ),
      ev('toolInputProgress', { toolUseId: 'w1', bytes: 12_288 }, { seq: 0 }),
    );
    const html = step(call(t.get('w1') as ToolItem));
    expect(textOf(html)).toBe('Writing');
    expect(html).not.toContain('aria-expanded');
  });

  it('a denial says who denied it; opened, the reason with its hidden characters', () => {
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 'd1',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'rm -rf ../build' },
      }),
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
    const closed = textOf(step(call(t.get('d1') as ToolItem)));
    expect(closed).toBe('Ran rm -rf ../build Denied by Auto mode');
    const opened = textOf(step(call(t.get('d1') as ToolItem), true));
    expect(opened).toContain('Deletes files outside the project ⟨U+202E⟩');
    expect(opened).toContain('Holds hidden characters, shown as codes');
    expect(opened).not.toContain('Failed');
    const alone = timeline(
      ev('permissionDenied', {
        toolUseId: 'x',
        toolName: 'Read',
        reasonType: 'rule',
        reason: 'Read(./.env) is denied',
      }),
    );
    const [denial] = stepsOf(work(alone));
    if (!denial) throw new Error('no denial');
    expect(textOf(step(denial))).toBe('Used Read Denied by a rule');
  });

  it('a command denied on its card shows the reason once and no output', () => {
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 'c1',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'echo hi' },
      }),
      ev('toolCallFailed', { toolUseId: 'c1', error: 'use the other script' }),
    );
    const entry = {
      request: { kind: { type: 'permission' }, options: [] },
      status: 'answered',
      answeredWith: 'deny',
      record: { kind: 'permission', outcome: 'deny', rule: null, scope: null, note: 'use the other script' },
      error: null,
    } as unknown as CardEntry;
    const html = render(StepDetails, {
      props: { step: call(t.get('c1') as ToolItem), cwd: 'C:\\p', entry },
    }).body;
    expect(textOf(html).match(/use the other script/gu)).toHaveLength(1);
    expect(html).toContain('echo hi');
    expect(html).not.toContain('data-tool-output');
    expect(textOf(html)).not.toContain('No output');
  });

  it('consecutive edits read "Edited 2 files +3 −1" (P1-7)', () => {
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 'e1',
        name: 'Edit',
        kind: 'edit',
        input: { file_path: 'C:\\p\\a.rs', old_string: 'a', new_string: 'b\nc' },
      }),
      ev('toolCallFinished', { toolUseId: 'e1', result: { text: 'ok' } }),
      ev('toolCallStarted', {
        toolUseId: 'e2',
        name: 'Write',
        kind: 'write',
        input: { file_path: 'C:\\p\\b.rs', content: 'x' },
      }),
      ev('toolCallFinished', { toolUseId: 'e2', result: { text: 'ok' } }),
    );
    const [group] = stepsOf(work(t));
    if (group?.kind !== 'group') throw new Error('no group');
    expect(textOf(step(group))).toBe('Edited 2 files +3 −1');
  });
});

describe('the steps on their line', () => {
  stillClock();
  const bash = (id: string, command: string, at: number) =>
    ev('toolCallStarted', { toolUseId: id, name: 'Bash', kind: 'bash', input: { command } }, { ts: at });
  const sign = (html: string) => /<span[^>]*data-step-sign[^>]*>([\s\S]*?)<\/span>/u.exec(html)?.[0] ?? '';

  it('a command says how long it ran; when it began is in its tooltip', () => {
    const t = timeline(
      bash('b1', 'cargo test -p runtime', 39_000),
      ev(
        'toolCallFinished',
        { toolUseId: 'b1', result: { text: 'ok', truncated: false, bytes: 2 }, durationMs: 42_000 },
        { ts: 81_000 },
      ),
    );
    const html = render(StepRow, {
      props: { step: call(t.get('b1') as ToolItem), at: 38_000, cwd: null, open: false, onToggle: noop },
    }).body;
    expect(textOf(html)).toBe('Ran cargo test -p runtime 42s');
    expect(html).toMatch(/data-step-time[^>]*>42s</u);
    expect(html).toContain('data-tip="Started at 0:38 · ran for 42s"');
    // The sign of its kind stands on the line, quiet.
    expect(sign(html)).toContain('lucide-terminal');
    expect(sign(html)).toContain('text-faint');
  });

  it('a failed command has a red sign and its exit code in place of its time', () => {
    const t = timeline(
      bash('b1', 'rg -n MAX_COLS', 1_000),
      ev('toolCallFailed', { toolUseId: 'b1', error: 'Exit code 1' }, { ts: 1_300 }),
    );
    const html = step(call(t.get('b1') as ToolItem));
    expect(textOf(html)).toBe('Failed Ran rg -n MAX_COLS exit 1');
    // Its button says all of it, the failure last.
    expect(html).toMatch(/aria-labelledby="(\S+)-words \1-facts \1-mark"/u);
    expect(html).toMatch(/text-error[^>]*>exit 1</u);
    expect(sign(html)).toContain('text-error');
    expect(html).not.toContain('data-step-time');
  });

  it('a step that runs counts its own time, its sign a spinner', () => {
    const t = timeline(bash('b1', 'cargo test', NOW - 14_000));
    const html = step(call(t.get('b1') as ToolItem));
    expect(textOf(html)).toBe('Running cargo test 14s');
    expect(html).toContain('shimmer');
    expect(sign(html)).toContain('spinner');
  });

  it('a thought says how long it took in its word, lower and quieter than what was done', () => {
    const t = timeline(
      ev(
        'agentThinking',
        { messageId: 'm1', blockIndex: 0, text: '', redacted: false, startedAt: 2000, durationMs: 6200 },
        { ts: 9_000 },
      ),
    );
    const [thought] = stepsOf(work(t));
    if (!thought) throw new Error('no thought');
    const html = step(thought);
    expect(textOf(html)).toBe('Thought for 6s');
    expect(html).toContain('min-height: 26px');
    expect(sign(html)).toContain('lucide-brain');
    // Nobody can read it: it opens nothing.
    expect(html).not.toContain('aria-expanded');
  });

  it('the line begins at the first step and ends at the last', () => {
    const t = timeline(bash('b1', 'cargo test', 1_000));
    const row = (first: boolean, last: boolean) =>
      render(StepRow, {
        props: { step: call(t.get('b1') as ToolItem), cwd: null, open: false, first, last, onToggle: noop },
      }).body;
    expect(row(true, true)).not.toContain('data-rail');
    expect(row(true, false)).toContain('data-rail="below"');
    expect(row(true, false)).not.toContain('data-rail="above"');
    expect(row(false, true)).toContain('data-rail="above"');
    expect(row(false, true)).not.toContain('data-rail="below"');
  });

  it('a text between the steps stands on their line with a sign of its own, as a step does', () => {
    const item = new TextItem('t:m1:0', null, 1);
    item.text = 'Looking for the sources.';
    item.streaming = false;
    const row = (first: boolean, last: boolean) =>
      render(WorkText, { props: { item, first, last } }).body;
    const html = row(false, false);
    expect(sign(html)).toContain('lucide-message-square-text');
    expect(textOf(html)).toBe('Looking for the sources.');
    expect(html).toContain('data-rail="above"');
    expect(html).toContain('data-rail="below"');
    expect(row(true, true)).not.toContain('data-rail');
    expect(row(true, false)).not.toContain('data-rail="above"');
    expect(row(false, true)).not.toContain('data-rail="below"');
  });

  it('opened on the line, a command is one box: all of it with Copy, then all of its output', () => {
    const t = timeline(
      bash('b1', 'git grep -n resize', 1_000),
      ev('toolCallFinished', {
        toolUseId: 'b1',
        result: { text: 'src/a.rs:1:resize', truncated: false, bytes: 17 },
      }),
    );
    const html = render(StepDetails, {
      props: { step: call(t.get('b1') as ToolItem), cwd: null, rail: true },
    }).body;
    expect(html).toContain('data-copy-command');
    expect(html).toContain('aria-label="Copy command"');
    expect(html).toContain('data-tool-output');
    expect(html.match(/rounded-md border/gu)).toHaveLength(1);
    expect(html).toContain('surface-card');
    expect(html).not.toContain('surface-detail');
  });

  it('in a card, a skill that said something and ran nothing shows only what it said', () => {
    const t = timeline(
      ev('toolCallStarted', { toolUseId: 's1', name: 'Skill', kind: 'skill', input: { skill: 'review' } }),
      ev(
        'agentText',
        { messageId: 'm2', blockIndex: 0, text: 'Reviewing', parentToolUseId: 's1' },
        { kind: { type: 'agentText' } as SessionEvent['kind'] },
      ),
      ev('toolCallFinished', { toolUseId: 's1', result: { text: 'ok', truncated: false, bytes: 2 } }),
    );
    const html = render(StepDetails, { props: { step: call(t.get('s1') as ToolItem), cwd: null } }).body;
    expect(html).toContain('data-inside');
    expect(textOf(html)).toContain('Reviewing');
    // No strip for steps it has not, and no divider under its one part.
    expect(html).not.toContain('data-inside-steps');
    expect(html).not.toContain('border-b');
  });
});

describe('lines and the foot', () => {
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

  it('the foot copies the last answer; without changed files there is no menu', () => {
    const answer = new TextItem('t:m2:0', null, 1);
    answer.text = 'Here it is';
    const html = render(TurnFoot, { props: { files: [], answer: [answer] } }).body;
    expect(html).toContain('data-copy-answer');
    expect(html).toContain('aria-label="Copy answer"');
    expect(html).not.toContain('data-changed-files');
    // It stands there, not only under the pointer.
    expect(html).not.toMatch(/opacity-0|group-hover/u);
  });

  it('a work line opens on a click and says whether it is open', () => {
    const html = render(WorkLine, {
      props: { word: 'worked', open: true, opens: true, onToggle: noop },
    }).body;
    expect(textOf(html)).toBe('Worked');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-work');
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
