// The transcript's rows as markup (rendered on the server, no browser): a turn's line of work
// (what it took, in red what failed; while it runs its clock and tokens, a retry's own seconds); a
// step on the line (waiting, its input still written, denied with its reason and hidden characters,
// a command with its exit code and time, one that runs, its body opened in place with a long output
// cut to its end); a thought and a text on the line, an answer with the line under it (one number
// of tokens, Copy and Fork under the pointer, always under the last); the lines that ask approvals
// again, a withdrawn answer, and a fresh view per chat. The clocks read a still time.

import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { stepOf, type Step } from '$lib/chat/steps';
import type { WorkData } from '$lib/chat/turns';
import {
  ChatTimeline,
  FailedItem,
  NoticeItem,
  TextItem,
  ThinkingItem,
  type ChatItem,
} from '$lib/chat/timeline.svelte';
import AnswerMessage from './AnswerMessage.svelte';
import CallStep from './CallStep.svelte';
import TextStep from './TextStep.svelte';
import ThoughtStep from './ThoughtStep.svelte';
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
/** The classes of the first element that carries `attr`. */
const classOf = (html: string, attr: string): string => {
  const tag = new RegExp(`<[a-z][^>]*\\s${attr}(?:[\\s>=/])[^>]*>?`, 'u').exec(html)?.[0] ?? '';
  return /\sclass="([^"]*)"/u.exec(tag)?.[1] ?? '';
};
const timeline = (...list: SessionEvent[]) => {
  const t = new ChatTimeline((run) => run());
  t.apply(events(...list));
  return t;
};
const bash = (id: string, command: string, at: number) =>
  ev('toolCallStarted', { toolUseId: id, name: 'Bash', kind: 'bash', input: { command } }, { ts: at });
/** The step of an item of the chat. */
const asStep = (item: ChatItem | undefined): Step => {
  const step = item ? stepOf(item) : null;
  if (!step) throw new Error('no step');
  return step;
};
/** A step's row on its line; `open`: its body under it, `whole`: shown whole. */
const row = (item: ChatItem | undefined, open = false, whole = false) =>
  render(CallStep, {
    props: {
      step: asStep(item),
      first: true,
      last: true,
      cwd: 'C:\\p',
      open,
      whole,
      onToggle: noop,
      onWhole: noop,
    },
  }).body;
const work = (over: Partial<WorkData> = {}): WorkData => ({
  id: 'work:u1:0',
  members: ['r1'],
  open: false,
  opens: true,
  spent: null,
  live: null,
  failed: 0,
  denied: 0,
  ...over,
});
const line = (data: WorkData, tokens = 0) =>
  render(WorkLine, { props: { work: data, tokens, onToggle: noop } }).body;
/** The clocks read a still time: a slow run cannot add a second. */
const NOW = 1_800_000_000_000;
const stillClock = () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());
};

describe('a turn’s line of work', () => {
  stillClock();
  const spent = {
    durationMs: 94_000,
    usage: { input: 1, output: 6000, cacheRead: 0, cacheWrite: 0, thinking: 0 },
  };

  it('says what a finished turn took and wrote, one plain number of tokens, and opens', () => {
    const html = line(work({ spent }));
    expect(textOf(html)).toBe('Worked 1m 34s · 6k tokens');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-work="done"');
    // Opened, it says so; with nothing to open it is no button.
    expect(line(work({ spent, open: true }))).toContain('aria-expanded="true"');
    expect(line(work({ spent, opens: false }))).not.toContain('aria-expanded');
  });

  it('says in red what failed and what was denied, apart from the rest by the same quiet dot', () => {
    const html = line(work({ spent, failed: 1, denied: 2 }));
    expect(textOf(html)).toBe('Worked 1m 34s · 6k tokens · 1 failed · 2 denied');
    // Only the words are red; the dots stand in the facts' own run, no wider gap before them.
    const red = [...html.matchAll(/<span class="text-error" data-work-failed="">([^<]*)<\/span>/gu)];
    expect(red.map((m) => m[1])).toEqual(['1 failed', '2 denied']);
    expect(html.replace(/<!--.*?-->/gu, '')).toMatch(/data-work-facts="">1m 34s · 6k tokens · <span/u);
    // Nothing else to say: what failed stands alone, without a dot before it.
    expect(textOf(line(work({ failed: 1 })))).toBe('Worked 1 failed');
  });

  it('while the turn runs: "Working", its clock and what the model wrote so far', () => {
    const live = (state: WorkData['live']) => work({ open: true, live: state });
    const html = line(live({ state: { kind: 'working' }, since: NOW - 58_000 }), 2140);
    expect(textOf(html)).toBe('Working 0:58 · 2.1k tokens');
    expect(html).toContain('data-work="live"');
    // No tokens before the model wrote any; a turn the CLI went on with by itself has no clock.
    expect(textOf(line(live({ state: { kind: 'working' }, since: NOW - 3_000 })))).toBe('Working 0:03');
    expect(textOf(line(live({ state: null, since: null }), 80))).toBe('Working 80 tokens');
    // A retry says its own seconds, without the turn's clock.
    expect(textOf(line(live({ state: { kind: 'retrying', at: NOW + 4_000 }, since: NOW - 52_000 })))).toBe(
      'Retrying in 4s',
    );
  });

  it('folded while the turn runs, says Working and nothing of the step that runs: no chevron, no Run in background', () => {
    const t = timeline(bash('b1', 'cargo test', NOW - 5_000));
    const item = t.get('b1');
    if (item?.kind !== 'tool') throw new Error('no call');
    const html = line(work({ live: { state: { kind: 'call', item }, since: NOW - 9_000 } }), 15_000);
    expect(textOf(html)).toBe('Working 0:09 · 15k tokens');
    expect(html).not.toContain('chevron');
    expect(html).not.toContain('data-run-in-background');
    // It still opens the work, where the step and its Run in background stand.
    expect(html).toContain('aria-expanded="false"');
    // Done, the chevron is back.
    expect(line(work({ spent: null }))).toContain('lucide-chevron-right');
  });
});

describe('a step on the line of work', () => {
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

  it('a command says its verb and itself and its time, no exit code; opened, its output', () => {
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
    const html = row(t.get('b1'));
    expect(html).toContain('data-step="bash"');
    expect(textOf(html)).toBe('Ran cargo test -p runtime 42s');
    expect(html).not.toContain('data-exit');
    expect(html).toContain('aria-expanded="false"');
    // The row says the command: its body does not again.
    const open = row(t.get('b1'), true);
    expect(open).toContain('data-step-body="terminal"');
    expect(textOf(open)).toContain('42s test a ... ok');
    expect(open).not.toContain('data-step-command');
    expect(open).not.toContain('data-step-exit');
  });

  it('a failed command has a red sign and no code on its row; opened, its exit code ends its body', () => {
    const t = timeline(
      bash('b1', 'rg -n MAX_COLS', 1_000),
      ev('toolCallFailed', { toolUseId: 'b1', error: 'Exit code 1\nno such file' }, { ts: 1_300 }),
    );
    const html = row(t.get('b1'));
    expect(html).toContain('data-mark="failed"');
    expect(html).toMatch(/text-error[^>]*data-step-sign/u);
    expect(html).not.toContain('bg-error-soft');
    expect(html).not.toContain('data-exit');
    expect(textOf(html)).toBe('Ran rg -n MAX_COLS');
    // Opened: what it printed, then the code it ended with, which no cut of the output hides.
    const open = row(t.get('b1'), true);
    expect(textOf(open)).toContain('no such file Exit code 1');
    expect(open).toMatch(/text-error[^>]*data-step-exit="1"/u);
    // A command that failed with nothing printed still opens on its code.
    const bare = timeline(
      bash('b2', 'false', 1_000),
      ev('toolCallFailed', { toolUseId: 'b2', error: 'Exit code 1' }, { ts: 1_300 }),
    );
    expect(textOf(row(bare.get('b2'), true))).toContain('Exit code 1');
  });

  it('any failed call says it with its red sign alone; opened, why', () => {
    const t = timeline(
      ev(
        'toolCallStarted',
        { toolUseId: 'r1', name: 'Read', kind: 'read', input: { file_path: 'C:\\src\\port.txt' } },
        { ts: 1_000 },
      ),
      ev('toolCallFailed', { toolUseId: 'r1', error: 'File does not exist.' }, { ts: 1_300 }),
    );
    const html = row(t.get('r1'));
    expect(html).toContain('data-mark="failed"');
    expect(html).toMatch(/text-error[^>]*data-step-sign/u);
    // Its sign is named, for a screen reader.
    expect(html).toMatch(/role="img" aria-label="Failed" data-step-sign/u);
    expect(textOf(html)).toBe('Read C:/src/port.txt');
    expect(textOf(row(t.get('r1'), true))).toContain('File does not exist.');
  });

  it('a call that runs counts its own time, with a spinner for its sign', () => {
    const t = timeline(bash('b1', 'cargo test', NOW - 14_000));
    const html = row(t.get('b1'));
    expect(html).toContain('data-step-time');
    expect(html).toContain('shimmer');
    expect(textOf(html)).toBe('Running cargo test 0:14');
  });

  it('a waiting call says it waits for you (E8)', () => {
    const t = timeline(bash('t1', 'cargo test', 1_000), ev('interactionOpened', { request: request('t1') }));
    const html = row(t.get('t1'));
    expect(html).toContain('data-mark="waits"');
    expect(html).toContain('text-attention');
    expect(textOf(html)).toContain('Waits for you');
  });

  it('a streaming input says how much is written, and opens nothing yet (E3)', () => {
    const t = timeline(
      ev(
        'toolInputProgress',
        { toolUseId: 'w1', name: 'Write', kind: 'write', bytes: 0, started: true },
        { seq: 0 },
      ),
      ev('toolInputProgress', { toolUseId: 'w1', bytes: 12_288 }, { seq: 0 }),
    );
    const html = row(t.get('w1'));
    expect(html).toContain('data-step="write"');
    expect(html).not.toContain('data-step-toggle');
    expect(textOf(html)).toBe('Writing 12 KB');
  });

  it('a denial says who denied it, and opened why, with its hidden characters shown as codes', () => {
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
    const html = row(t.get('d1'), true);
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
    expect(textOf(row(denial))).toBe('Used Read Denied by a rule');
  });

  it('a long output is cut to its last lines, the earlier ones shown on its own button', () => {
    const out = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    const t = timeline(
      bash('b1', 'cargo test', 1_000),
      ev('toolCallFinished', { toolUseId: 'b1', result: { text: out, truncated: false, bytes: out.length } }),
    );
    const cut = row(t.get('b1'), true);
    expect(textOf(cut)).toContain('18 earlier lines line 19');
    expect(textOf(cut)).not.toContain('line 18 ');
    expect(textOf(cut)).toContain('line 30');
    expect(cut).toMatch(/aria-expanded="false"[^>]*data-step-more/u);
    const whole = row(t.get('b1'), true, true);
    expect(textOf(whole)).toContain('line 1 ');
    expect(textOf(whole)).toContain('Show less');
  });

  it('a long command is said whole in its body, as its row cuts it', () => {
    const command = `cargo test ${'-p crate '.repeat(12)}`.trim();
    const t = timeline(
      bash('b1', command, 1_000),
      ev('toolCallFinished', { toolUseId: 'b1', result: { text: 'ok', truncated: false, bytes: 2 } }),
    );
    expect(row(t.get('b1'), true)).toContain('data-step-command');
  });

  it('a read says the lines it read; opened, them with the file’s numbers', () => {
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
    expect(textOf(row(t.get('r1')))).toBe('Read src/a.rs Lines 84–86 of 212');
    expect(textOf(row(t.get('r1'), true))).toContain('84 code 0');
  });

  const REVEAL = [
    '[clip-path:inset(50%)]',
    'group-hover/step:[clip-path:none]',
    'keys:group-focus-within/step:[clip-path:none]',
  ];
  /** Not where the words end before the fade (`data-over-clear`): a mask takes their sharpness. */
  const FADE = [
    'not-data-over-clear:group-hover/step:fade-under',
    'not-data-over-clear:keys:group-focus-within/step:fade-under',
  ];

  it('a step’s figures and chevron show under the pointer and the keys over its words’ end, clipped away at rest, and name its toggle', () => {
    const t = timeline(
      bash('b1', 'cargo test -p runtime', 39_000),
      ev(
        'toolCallFinished',
        { toolUseId: 'b1', result: { text: 'ok', truncated: false, bytes: 2 } },
        { ts: 81_000 },
      ),
    );
    const html = row(t.get('b1'));
    // They stand together over the end of the line's words, in a cell of their own: no part of the
    // line, so nothing in it moves or is cut again as they come. At rest they are clipped away whole
    // (never only made clear), still read out, reached by the keys.
    const over = classOf(html, 'data-step-over').split(' ');
    for (const cls of [...REVEAL, 'col-start-2', 'row-start-1']) expect(over).toContain(cls);
    expect(over).not.toContain('opacity-0');
    expect(html).toMatch(/data-step-over[^>]*>[\s\S]*data-step-facts[\s\S]*data-step-chevron/u);
    // The words fade out before them while they show; the words' cell is as wide as the line's room
    // and, as the row opens, takes no click: a click on the words opens the row.
    const words =
      /<span class="([^"]*)"[^>]*>\s*<span class="flex w-\[100cqw\]/u.exec(html)?.[1].split(' ') ?? [];
    for (const cls of [...FADE, 'col-start-1', 'pointer-events-none']) expect(words).toContain(cls);
    expect(words.filter((c) => /^(group-hover|keys):.*fade-under$/u.test(c))).toEqual([]);
    expect(html).toMatch(/<span class="[^"]*"[^>]*data-step-words/u);
    // Its figures are words under the row's press, so a click on them opens the row.
    expect(classOf(html, 'data-step-facts')).not.toMatch(
      /\b(hidden|invisible|tucked|absolute|relative|opacity-0)\b/u,
    );
    expect(classOf(html, 'data-step-chevron')).not.toMatch(/\b(opacity-0|relative)\b|clip-path/u);
    expect(html).toMatch(/data-step-chevron[^>]*>(?:\s|<!--[^>]*-->)*<svg[^>]*lucide-chevron-right/u);
    // The toggle is named by the step's words and its figures.
    const id = /id="([^"]+)-facts"/u.exec(html)?.[1] ?? '';
    expect(html).toContain(`aria-labelledby="${id}-words ${id}-facts ${id}-says"`);
    // A step that went well has nothing to say at rest.
    expect(html).not.toContain('data-step-says');
  });

  it('what needs the eye stays at rest: a denial, a wait, a stop; an agent that went well has no check', () => {
    const denied = timeline(
      ev('permissionDenied', { toolUseId: 'x', toolName: 'Read', reasonType: 'rule', reason: 'no' }),
    );
    const html = row(denied.items.find((i) => i.kind === 'denial'));
    expect(classOf(html, 'data-step-says')).not.toContain('tucked');
    expect(textOf(html)).toContain('Denied by a rule');
    const waits = timeline(
      bash('t1', 'cargo test', 1_000),
      ev('interactionOpened', { request: request('t1') }),
    );
    expect(classOf(row(waits.get('t1')), 'data-step-says')).not.toContain('tucked');
    // An agent's Open shows with its figures; done, it has no check.
    const agent = timeline(
      ev('toolCallStarted', {
        toolUseId: 'a1',
        name: 'Agent',
        kind: 'task',
        input: { subagent_type: 'Explore', description: 'Map the crates' },
      }),
      ev('subagentStarted', { toolUseId: 'a1', agentType: 'Explore', description: 'Map the crates' }),
      ev('toolCallFinished', { toolUseId: 'a1', result: { text: 'Done.' } }),
      ev('subagentStopped', { toolUseId: 'a1', agentType: 'Explore', description: '' }),
    );
    const done = row(agent.get('a1'));
    expect(done).toMatch(/data-step-over[^>]*>[\s\S]*data-step-agent/u);
    expect(classOf(done, 'data-step-agent')).not.toMatch(/\bopacity-0\b|clip-path/u);
    // A button of its own over the row's press.
    expect(classOf(done, 'data-step-agent').split(' ')).toContain('relative');
    expect(done).not.toContain('lucide-circle-check');
    expect(done).not.toContain('text-ok');
  });

  it('stands on the line: a part of it above its sign unless it is the first, below unless the last', () => {
    const t = timeline(bash('b1', 'ls', 1_000));
    const step = asStep(t.get('b1'));
    const at = (first: boolean, last: boolean) =>
      render(CallStep, { props: { step, first, last, cwd: null, onToggle: noop } }).body;
    expect(at(true, true)).not.toContain('data-line=');
    expect(at(true, false)).toContain('data-line="below"');
    expect(at(true, false)).not.toContain('data-line="above"');
    expect(at(false, true)).toContain('data-line="above"');
    expect(at(false, false)).toMatch(/data-line="above"[\s\S]*data-line="below"/u);
  });
});

describe('a thought, a text and an answer', () => {
  stillClock();
  const thought = (text: string, estimate: number | null) => {
    const item = new ThinkingItem('th:m1:0', null, NOW - 9_000);
    item.text = text;
    item.streaming = false;
    item.endedAt = NOW;
    item.estimate = estimate;
    return item;
  };
  const on = { first: false, last: false };

  it('a thought is plain text on the line, its time and the CLI’s estimate under it', () => {
    const html = render(ThoughtStep, { props: { item: thought('Two callers.', 640), ...on } }).body;
    expect(textOf(html)).toBe('Two callers. 9s · ≈640 tokens');
    expect(html).toContain('md-muted');
    // Its Copy is made when the pointer or the keys first come to it, and shows under them.
    expect(html).toContain('data-message-actions="hover"');
    expect(html).not.toContain('data-message-copy');
    // Without words it is one row that says so, and still what it took.
    const bare = render(ThoughtStep, { props: { item: thought('', 410), ...on } }).body;
    expect(textOf(bare)).toBe('Thought text not shown 9s · ≈410 tokens');
    // What it took and Copy show under the pointer and the keys over its last line, at its end, on no
    // line of their own: at rest they take no room and are clipped away (never only made clear, which
    // would draw them in a layer of their own over a layer under them), so the thought never grows
    // and nothing under it moves as the pointer passes. The turn's line says the sum.
    const foot = classOf(html, 'data-message-foot').split(' ');
    for (const cls of [
      'absolute',
      'right-0',
      'bottom-0',
      '[clip-path:inset(50%)]',
      'group-hover/message:[clip-path:none]',
      // The keys show it on the thought itself and on Copy, never on a link in its words: the link
      // and its ring stay whole.
      'keys:group-has-[[data-message]:focus]/message:[clip-path:none]',
      'keys:focus-within:[clip-path:none]',
      // A press on its facts is one on the words under them; Copy takes its own.
      'pointer-events-none',
    ])
      expect(foot).toContain(cls);
    expect(foot).not.toContain('opacity-0');
    expect(foot.some((cls) => cls.includes('group-focus-within/message'))).toBe(false);
    expect(classOf(html, 'data-message-actions').split(' ')).toContain('pointer-events-auto');
    expect(html).toMatch(/<div class="relative h-0">\s*<div[^>]*data-message-foot/u);
    // The words of its last line fade out before them while they show, as far as they reach, unless
    // they end before the fade (`data-over-clear`): a mask takes their sharpness.
    expect(html).toContain('not-data-over-clear:group-hover/message:*:last:fade-under');
    expect(html).toContain(
      'not-data-over-clear:keys:group-has-[[data-message]:focus]/message:*:last:fade-under',
    );
    expect(html).toContain(
      'not-data-over-clear:keys:group-has-[[data-message-foot]:focus-within]/message:*:last:fade-under',
    );
    expect(html).not.toMatch(/[" ](group-hover|keys):[^" ]*fade-under/u);
    expect(html).not.toContain('group-focus-within/message');
    expect(html).toMatch(/data-thought-text[^>]*style="--over: 0px;"/u);
    // Inside what is clipped away nothing hides again.
    expect(classOf(html, 'data-message-meta')).not.toMatch(/\b(tucked|opacity-0)\b|clip-path/u);
    expect(classOf(html, 'data-message-actions')).not.toMatch(/\b(tucked|opacity-0)\b|clip-path/u);
    // Without words its facts stand over the row's end under the pointer, clipped away at rest; the
    // words under them fade out before them.
    const meta = classOf(bare, 'data-message-meta').split(' ');
    for (const cls of ['[clip-path:inset(50%)]', 'group-hover/step:[clip-path:none]', 'col-start-2'])
      expect(meta).toContain(cls);
    expect(meta).not.toContain('opacity-0');
    expect(classOf(bare, 'data-thought-words').split(' ')).toContain(
      'not-data-over-clear:group-hover/step:fade-under',
    );
    expect(bare).not.toMatch(/[" ]group-hover\/step:fade-under/u);
    expect(bare).toContain('w-[100cqw]');
  });

  it('a thought that streams keeps its own sign: the turn’s line has the spinner', () => {
    for (const text of ['Two callers', '']) {
      const item = thought(text, 41);
      item.streaming = true;
      item.endedAt = null;
      const html = render(ThoughtStep, { props: { item, ...on } }).body;
      expect(html).toContain('data-thought="live"');
      expect(html).toMatch(/data-step-sign[^>]*>\s*(<!--[^>]*-->)*<svg[^>]*lucide-brain/u);
      expect(html).not.toContain('spinner');
    }
  });

  it('an agent’s thought says an estimate of its words and when it came, from the agent’s start', () => {
    const item = thought('Two callers.', null);
    const html = render(ThoughtStep, { props: { item, ...on, agentStart: NOW - 23_000 } }).body;
    expect(textOf(html)).toBe('Two callers. 9s · ≈3 tokens · 0:14');
  });

  it('a text between the steps says its reply’s tokens and time, with Copy and Fork under the pointer', () => {
    const at = new Date(NOW);
    at.setHours(14, 2, 0, 0);
    const item = new TextItem('t:m1:0', null, at.getTime());
    item.text = 'Looking.';
    item.streaming = false;
    const html = render(TextStep, { props: { item, ...on, tokens: 412, onFork: noop } }).body;
    expect(textOf(html)).toBe('Looking. 412 tokens · 14:02');
    expect(html).toContain('data-message-actions="hover"');
  });

  it('an answer says its reply’s exact tokens and its time, then Copy and Fork; the last one always', () => {
    const at = new Date(NOW);
    at.setHours(14, 2, 0, 0);
    const item = new TextItem('t:m2:0', null, at.getTime());
    item.text = 'Here it is';
    item.streaming = false;
    const html = render(AnswerMessage, { props: { item, tokens: 1104, onFork: noop } }).body;
    expect(textOf(html)).toContain('1.1k tokens · 14:02');
    expect(html).toContain('data-message-actions="hover"');
    expect(html).not.toContain('data-message-copy');
    const last = render(AnswerMessage, { props: { item, tokens: 1104, last: true } }).body;
    expect(last).toContain('data-message-actions="always"');
    expect(last).toContain('aria-label="Copy answer"');
    expect(last).not.toContain('data-message-fork');
    const forks = render(AnswerMessage, { props: { item, tokens: 1104, last: true, onFork: noop } }).body;
    expect(forks).toContain('aria-label="Fork from here"');
    // What the turn took is its line's, not the answer's.
    expect(textOf(last)).toBe('Here it is 1.1k tokens · 14:02');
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
    expect(own).toMatch(/<ChatView \{chat\} visible=\{visible && [^}]*\} \/>/u);
    // A drag over the box and a pending paste are the prompt box's own state: a remount clears
    // them. A refused file is the chat's own notice (its view), not the box's.
    expect(source['../../composer/PromptBox.svelte']).toMatch(/let dragging = \$state/u);
    expect(source['../dock/ComposerNotice.svelte']).toContain('session.parts.view.problem');
  });
});
