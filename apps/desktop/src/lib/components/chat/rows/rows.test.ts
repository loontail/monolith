// W2-05's rows as markup (rendered on the server, no browser): the Working timer (on the
// activity line since W3-01a) survives a re-mount (E7), a waiting row (E8), a provisional "Writing …" row (E3), a
// denial row, warning notes with their repeats (BT-05), an edit group (P1-7), the
// attach-failed tail with Reload (CU-20).

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { ChatTimeline, chatRows, NoticeItem, type ToolItem } from '$lib/chat/timeline.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';
import ActivityLine from '../../activity/ActivityLine.svelte';
import DenialRow from './DenialRow.svelte';
import NoteRow from './NoteRow.svelte';
import TailRow from './TailRow.svelte';
import ToolGroup from './ToolGroup.svelte';
import ToolRow from './ToolRow.svelte';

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
    // The variants W2-05 reads; anything else as `other` (both are read the same, except
    // permissionDenied's earlier `other` shape).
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
const tail = (session: LiveSession, kind: string) =>
  render(TailRow, {
    props: {
      tail: kind as never,
      session,
      onRetry: noop,
      onResend: noop,
      onSignIn: noop,
      onOpenCli: noop,
      onReload: noop,
    },
  }).body;

describe('the Working timer (E7)', () => {
  it('counts from the turn start, also when the activity line mounts again', () => {
    const session = new LiveSession('s1', (run) => run());
    session.running = true;
    session.state = 'working';
    session.timeline.apply(events(ev('userPrompt', { text: 'go' }, { ts: Date.now() - 14_000 })));
    const line = () => textOf(render(ActivityLine, { props: { session, cwd: null } }).body);
    expect(line()).toContain('Working · 14s');
    expect(line()).toContain('Working · 14s');
  });
});

describe('a chat whose events could not be read (CU-20)', () => {
  it('says so and offers Reload', () => {
    const session = new LiveSession('s1', (run) => run());
    session.attachError = { kind: 'storage', code: 'storage', message: 'database is locked' };
    const html = tail(session, 'attachFailed');
    expect(textOf(html)).toContain('This chat could not be loaded');
    expect(textOf(html)).toContain('database is locked');
    expect(html).toMatch(/<button[^>]*>[\s\S]*Reload[\s\S]*<\/button>/u);
    expect(textOf(html)).not.toContain('Send a message to start');
  });
});

describe('tool rows', () => {
  const timeline = (...list: SessionEvent[]) => {
    const t = new ChatTimeline((run) => run());
    t.apply(events(...list));
    return t;
  };
  const row = (tool: ToolItem) => textOf(render(ToolRow, { props: { tool, cwd: 'C:\\p' } }).body);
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

  it('a waiting call says so instead of "Running" (E8)', () => {
    const t = timeline(
      ev('toolCallStarted', {
        toolUseId: 't1',
        name: 'Bash',
        kind: 'bash',
        input: { command: 'cargo test' },
      }),
      ev('interactionOpened', { request: request('t1') }),
    );
    const text = row(t.get('t1') as ToolItem);
    expect(text).toContain('Waiting for approval cargo test');
    expect(text).not.toContain('Running');
  });

  it('a streaming input reads "Writing <name>… 12 KB" (E3)', () => {
    const t = timeline(
      ev(
        'toolInputProgress',
        { toolUseId: 'w1', name: 'Write', kind: 'write', bytes: 0, started: true },
        { seq: 0 },
      ),
      ev('toolInputProgress', { toolUseId: 'w1', bytes: 12_288 }, { seq: 0 }),
    );
    expect(row(t.get('w1') as ToolItem)).toContain('Writing Write … 12 KB');
  });

  it('a denial reads "Denied by auto mode: <tool> <target> · <reason>", hidden characters shown', () => {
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
        reason: 'Deletes files outside the project ⟨U+202E⟩',
        message: 'Permission to use Bash has been denied.',
        hiddenCharacters: true,
      }),
      ev('toolCallFailed', { toolUseId: 'd1', error: 'Permission to use Bash has been denied.' }),
    );
    const text = row(t.get('d1') as ToolItem);
    expect(text).toContain(
      'Denied by auto mode: Bash rm -rf ../build · Deletes files outside the project ⟨U+202E⟩',
    );
    expect(text).not.toContain('Failed');
    const alone = timeline(
      ev('permissionDenied', {
        toolUseId: 'x',
        toolName: 'Read',
        reasonType: 'rule',
        reason: 'Read(./.env) is denied',
      }),
    ).items[0];
    if (alone?.kind !== 'denial') throw new Error('no denial row');
    expect(textOf(render(DenialRow, { props: { item: alone } }).body)).toBe(
      'Denied by a rule: Read · Read(./.env) is denied',
    );
  });

  it('consecutive edits read "Edited 2 files +n −m" (P1-7)', () => {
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
    const [group] = chatRows(t.items);
    if (group?.kind !== 'group') throw new Error('no group');
    const text = textOf(
      render(ToolGroup, { props: { tools: group.tools, cwd: null, group: group.group } }).body,
    );
    expect(text).toMatch(/^Edited 2 files \+3 −1/u);
  });
});

describe('notes', () => {
  it('a warning note shows its text and how often it came (BT-05)', () => {
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('warning', {
          code: 'lineTooLong',
          message: 'A line from Claude Code was too long and was dropped.',
        }),
        ev('warning', { code: 'lineTooLong', message: 'again' }),
      ),
    );
    const note = t.items[0] as NoticeItem;
    expect(textOf(render(NoteRow, { props: { item: note } }).body)).toBe(
      'A line from Claude Code was too long and was dropped. ×2',
    );
  });
});

describe('a chat switch (CU-11)', () => {
  const source = import.meta.glob(['../../shell/views/ChatTab.svelte', '../../composer/PromptBox.svelte'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;

  it('mounts a fresh chat view per chat, so scroll, row heights and the composer start over', () => {
    const view = source['../../shell/views/ChatTab.svelte'] ?? '';
    const own = /\{#key chat\.session\.id\}([\s\S]*?)\{\/key\}/u.exec(view)?.[1] ?? '';
    expect(own).toContain('<ChatView {chat} {visible} />');
    // Its header too: a title that is being renamed is this chat's.
    expect(own).toContain('<ChatHeader {chat}');
    // The attachment error and a pending paste are the prompt box's own state: a remount
    // clears them.
    expect(source['../../composer/PromptBox.svelte']).toMatch(/let problem = \$state/u);
  });
});
