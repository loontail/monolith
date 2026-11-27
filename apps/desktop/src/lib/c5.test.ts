// Hard constraint 5 (accounts are identities, not capacity; roadmap 2.1 "C5 in every
// note"): no refusal, limit, credits, error or denial note offers another account or an
// account action, and none names another account. W2-05 adds this render test and the
// source scan; each work package that adds such a note extends NOTES or SCANNED below.
// W3-04 extends it in accounts/c5.test.ts: every refusal code rendered, the plan limits,
// and where "Continue in another account…" and the global default may live.
//
// Rendered on the server: what the markup holds, without a browser.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from '$lib/chat/events';
import { ChatTimeline, type ChatItem, type ToolItem } from '$lib/chat/timeline.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';
import DenialRow from '$lib/components/chat/rows/DenialRow.svelte';
import NoteRow from '$lib/components/chat/rows/NoteRow.svelte';
import TailRow from '$lib/components/chat/rows/TailRow.svelte';
import ToolRow from '$lib/components/chat/rows/ToolRow.svelte';

/** Words that would offer another account or an account action. */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|switch to|move to|continue in|use account|add an account|sign in with|log in|fork/iu;
/** Accounts a test world could hold; a note never names one. */
const OTHER_ACCOUNTS = ['Personal', 'Work', 'other@example.com'];

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: ['permissionDenied', 'warning', 'notification'].includes(kind)
      ? ({ type: kind } as SessionEvent['kind'])
      : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

/** Every warning code the runtime sends, with its runtime words (chat-structured.md 2). */
const WARNINGS: [string, string][] = [
  ['unknownMessage', 'Claude Code sent a message type Monolith does not know (x); it is ignored.'],
  ['apiKeySource', 'This account reports an API key; the chat stopped.'],
  ['assistantError', 'Claude Code reported an error: billing_error'],
  ['creditsRequired', "The plan's included usage is used up."],
  ['lineTooLong', 'A line from Claude Code was too long and was dropped.'],
  ['runtimeFilesChanged', 'Monolith runtime files changed; stop the chat to be safe.'],
  ['decisionDenied', 'The answer was denied.'],
  ['internalError', 'Something went wrong; stop it and start a new one.'],
  ['sessionWritesLost', 'Claude Code could not save part of this conversation.'],
  ['settingsNotInEffect', 'The chat was stopped: its settings were not applied.'],
  ['eventsDropped', 'Some events were dropped.'],
];

function notes(): ChatItem[] {
  const t = new ChatTimeline((run) => run());
  t.apply(
    events(
      ...WARNINGS.map(([code, message]) => ev('warning', { code, message })),
      ev('warning', { code: 'mystery', message: null }),
      ev('modelRefusal', {
        fallback: true,
        originalModel: 'a',
        fallbackModel: 'b',
        message: 'a declined; b answers.',
      }),
      ev('modelRefusal', { fallback: false, originalModel: 'a', message: '' }),
      ev('notification', {
        message: "We're changing auto mode to no longer charge for classifier requests…",
        level: 'warning',
        source: 'informational',
        code: 'classifierCharges',
      }),
      ev('notification', {
        message: 'Usage limit reached; resets at 14:00.',
        level: 'warning',
        source: 'notification',
      }),
      ev('permissionDenied', { toolUseId: 'x', toolName: 'Bash', reasonType: 'classifier', reason: 'Risky' }),
      ev('permissionDenied', { toolUseId: 'y', toolName: 'Read', reasonType: 'rule', reason: 'Deny rule' }),
      ev('turnFailed', { subtype: 'error_max_budget_usd', message: 'Budget reached' }),
      // W2-10: a chat held open by background work, and one closed to make room.
      ev('idleCeilingHeld', { reasons: ['schedule'], until: 5 }),
      ev('chatEvicted', { forSessionId: 's2', forTitle: 'Fix the build' }),
    ),
  );
  return t.items;
}

function markup(item: ChatItem): string {
  if (item.kind === 'denial') return render(DenialRow, { props: { item } }).body;
  if (item.kind === 'notice' || item.kind === 'failed') return render(NoteRow, { props: { item } }).body;
  throw new Error(`not a note: ${item.kind}`);
}
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map((m) =>
    (m[1] ?? '')
      .replace(/<[^>]+>/gu, '')
      .replace(/\s+/gu, ' ')
      .trim(),
  );

describe('C5: notes offer no account', () => {
  it('every warning, refusal, credits, limit, classifier and denial note renders no account action', () => {
    const items = notes();
    expect(items.length).toBe(WARNINGS.length + 1 + 2 + 2 + 2 + 1 + 2);
    for (const item of items) {
      const html = markup(item);
      expect(html, item.kind).not.toMatch(ACCOUNT_ACTIONS);
      for (const name of OTHER_ACCOUNTS) expect(html, item.kind).not.toContain(name);
      expect(buttons(html), item.kind).toEqual([]);
    }
  });

  it('the tails and a denied tool row offer only Retry and Reload, never an account', () => {
    const session = new LiveSession('s1', (run) => run());
    session.stateReason = 'exit 1: the plan limit was reached';
    session.attachError = { kind: 'storage', code: 'storage', message: 'database is locked' };
    const noop = () => {};
    for (const tail of ['error', 'exited', 'attachFailed', 'starting']) {
      const html = render(TailRow, {
        props: {
          tail: tail as never,
          session,
          onRetry: noop,
          onResend: noop,
          onSignIn: noop,
          onOpenCli: noop,
          onReload: noop,
        },
      }).body;
      expect(html, tail).not.toMatch(ACCOUNT_ACTIONS);
      for (const b of buttons(html)) expect(['Retry', 'Reload'], tail).toContain(b);
    }
    const t = new ChatTimeline((run) => run());
    t.apply(
      events(
        ev('toolCallStarted', { toolUseId: 'd', name: 'Bash', kind: 'bash', input: { command: 'rm x' } }),
        ev('permissionDenied', {
          toolUseId: 'd',
          toolName: 'Bash',
          reasonType: 'classifier',
          reason: 'Risky',
        }),
      ),
    );
    const row = render(ToolRow, { props: { tool: t.get('d') as ToolItem, cwd: null } }).body;
    expect(row).not.toMatch(ACCOUNT_ACTIONS);
  });
});

/**
 * The limit, error, refusal, denial and note components (roadmap 2.1). A WP that adds one
 * lists it here.
 */
const SCANNED =
  /\/(session\/[^/]*Refusal|chat\/rows\/(NoteRow|DenialRow|TailRow|ToolRow|ToolDetails)|context\/(UsageTab|LoadedTab|LogTab|ServerDetail|SignInInline)|usage\/UsageAnswer|chat\/StopConfirm|activity\/(ActivityLine|ActivityTab|KeptNote|TaskRow|TaskOutput|ScheduledSection|ChecklistSection)|inbox\/InboxView|shell\/(AppShell|ChatRow|FilePicker|FirstSteps|HeaderBar|Notices|PanelButtons|PlusMenu|ProblemStrip|ProjectRow|RightPanel|SearchDialog|SearchList|SideBar|SideList|Tab|TabStrip|TitleBar))\.svelte$/u;
/** What would offer an account: a picker, the account menu or sign-in flows, a fork entry. */
const ACCOUNT_IMPORTS =
  /import[^;]*(AccountMenu|AccountPicker|AccountChip|AccountSelect|ProfilePicker|components\/accounts\/|[Ff]ork)[^;]*;/u;

describe('C5: the note components import no account picker or fork entry', () => {
  const sources = import.meta.glob('./components/**/*.svelte', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;

  it('scans each of them', () => {
    const scanned = Object.keys(sources).filter((f) => SCANNED.test(f));
    // W3-05 adds the /context and /usage tables, CT-1 the Context panel's tabs and its server
    // detail with the sign-in;
    // W3-01a the activity line, tab, rows, output tail and note; W3-01c the Scheduled
    // and Checklist sections (the checklist's hint names no other account); SH-2 the window's
    // own parts and the Inbox; SH-3 Search, the notices, the problems and the first steps.
    expect(scanned.length).toBeGreaterThanOrEqual(39);
    for (const file of scanned) {
      expect(sources[file], file).not.toMatch(ACCOUNT_IMPORTS);
      expect(sources[file], file).not.toMatch(/\bfork\b/iu);
    }
  });
});
