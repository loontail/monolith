// The transcript's rows as markup (rendered on the server, no browser): the live line has no clock
// (E7 is gone with it), a step that waits (E8), a provisional "Writing" step (E3), a denied step
// with its reason and hidden characters, an edit group (P1-7), the lines that ask approvals again,
// a withdrawn answer, the foot, and a fresh view per chat (CU-11).

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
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

describe('the live line (2.6)', () => {
  it('says what runs in words, without a clock or tokens', () => {
    const session = new LiveSession('s1', (run) => run());
    const t = timeline(
      ev('userPrompt', { text: 'go' }, { ts: Date.now() - 14_000 }),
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
        movable: null,
        onToggle: noop,
      },
    }).body;
    expect(textOf(html)).toBe('Running cargo test');
    expect(html).toContain('data-live="call"');
    expect(html).toContain('aria-expanded="false"');
    // It says no more than it shows: no tooltip.
    expect(html).not.toContain('data-tip');
  });

  it('says all of a command whose first line it shows', () => {
    const session = new LiveSession('s1', (run) => run());
    const t = timeline(
      ev('userPrompt', { text: 'go' }, { ts: Date.now() - 14_000 }),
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

describe('lines and the foot', () => {
  it('a line that asks approvals again shows the runtime’s words; a rerouted model its name', () => {
    const line = (item: NoticeItem, kind: 'restart' | 'answeredBy' | 'refusal') =>
      textOf(
        render(TurnLineRow, {
          props: { line: { kind, item }, account: 'Main', model: 'opus', movedTo: null },
        }).body,
      );
    expect(
      line(new NoticeItem('n1', 'restart', 'Tools changed: approvals are asked again.'), 'restart'),
    ).toBe('Tools changed: approvals are asked again.');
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
    // It stands there, not only under the pointer (H19).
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
