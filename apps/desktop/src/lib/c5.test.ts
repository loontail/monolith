// Hard constraint 5 (accounts are identities, not capacity):
// no refusal, limit, credits, error or denial line offers another account or an
// account action, and none names another account. Each change that adds such a line
// extends the rendered cases or SCANNED below. accounts/c5.test.ts renders every refusal
// code, the plan limits, and where "Continue in another account…" and the global default
// may live.
//
// Rendered on the server: what the markup holds, without a browser.

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import { chatEvent, FAIL_CAUSES, type ChatEvent } from '$lib/chat/events';
import { lineOf } from '$lib/chat/failure';
import { splitTurns, turnRows, type LineData, type ViewRow } from '$lib/chat/turns';
import { ChatTimeline, type ToolItem } from '$lib/chat/timeline.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import CallStep from '$lib/components/chat/rows/CallStep.svelte';
import TurnLineRow from '$lib/components/chat/rows/TurnLineRow.svelte';

/** Words that would offer another account or an account action. */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|switch to|move to|continue in|use account|add an account|sign in with|log in|fork/iu;
/** Accounts a test world could hold; a line never names one. */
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
    kind: ['permissionDenied', 'warning', 'notification', 'userPrompt'].includes(kind)
      ? ({ type: kind } as SessionEvent['kind'])
      : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}
const events = (...list: SessionEvent[]): ChatEvent[] =>
  list.map(chatEvent).filter((e): e is ChatEvent => e !== null);

const buttons = (html: string): string[] =>
  [...html.matchAll(/<button(?:"[^"]*"|[^>"])*>([\s\S]*?)<\/button>/gu)].map((m) =>
    (m[1] ?? '')
      .replace(/<[^>]+>/gu, '')
      .replace(/\s+/gu, ' ')
      .trim(),
  );

/** The lines of a conversation that ends in each failure, a refusal and a rerouted model. */
function lines(): LineData[] {
  const t = new ChatTimeline((run) => run());
  for (const cause of FAIL_CAUSES)
    t.apply(
      events(
        ev('userPrompt', { text: `ask ${cause}` }),
        ev('agentText', {
          messageId: `m-${cause}`,
          text: 'Claude reported an error: rate_limit',
          apiError: 'x',
        }),
        ev('turnFailed', {
          subtype: 'error_during_execution',
          cause,
          message: `The CLI says ${cause}.`,
          limit: cause === 'limit' ? { resetsAt: 7_200_000, window: 'five_hour' } : null,
        }),
      ),
    );
  t.apply(
    events(
      ev('userPrompt', { text: 'refuse' }),
      ev('modelRefusal', { fallback: true, originalModel: 'a', fallbackModel: 'b', message: 'b answers.' }),
      ev('modelRefusal', { fallback: false, originalModel: 'a', message: '' }),
      ev('turnCompleted', { durationMs: 1, usage: {} }),
    ),
  );
  const facts = {
    open: { has: () => false },
    held: () => false,
    card: () => undefined,
    confirmed: () => false,
    live: () => null,
    waiting: () => false,
  };
  return splitTurns(t.items)
    .flatMap((turn) => turnRows(turn, { ...facts, last: true, running: false }))
    .flatMap((row: ViewRow) => (row.kind === 'line' ? [row.line] : []));
}

const markup = (line: LineData, act = true) =>
  render(TurnLineRow, {
    props: { line, account: 'Main', model: 'opus', movedTo: null, act: act ? () => {} : undefined },
  }).body;

describe('hard constraint 5: lines offer no account', () => {
  it('every failure, refusal and rerouted model renders no account action', () => {
    const all = lines();
    expect(all.filter((l) => l.kind === 'failed')).toHaveLength(FAIL_CAUSES.length);
    expect(all.filter((l) => l.kind !== 'failed').map((l) => l.kind)).toEqual(['answeredBy', 'refusal']);
    for (const line of all) {
      const html = markup(line);
      const what = line.kind === 'failed' ? line.item.failure.cause : line.kind;
      expect(html, what).not.toMatch(ACCOUNT_ACTIONS);
      for (const name of OTHER_ACCOUNTS) expect(html, what).not.toContain(name);
      for (const b of buttons(html))
        expect(['Sign in', 'Try again', 'Compact', 'Choose a model', 'New chat', 'Details'], what).toContain(
          b,
        );
    }
  });

  it('a limit is one line with the CLI’s time and nothing to do', () => {
    const limit = lines().find((l) => l.kind === 'failed' && l.item.failure.cause === 'limit');
    if (limit?.kind !== 'failed') throw new Error('no limit');
    const t = i18n.t;
    const now = new Date(1970, 0, 1, 1, 0).getTime();
    const failure = {
      ...limit.item.failure,
      limit: { resetsAt: new Date(1970, 0, 1, 2, 0).getTime(), window: 'five_hour' },
    };
    expect(lineOf(failure, { t, now, account: 'Main', model: 'opus', movedTo: 'Personal' })).toEqual({
      icon: 'clock',
      text: 'Limit reached until 02:00',
      says: '',
      details: '',
      action: null,
    });
    const html = markup(limit);
    expect(buttons(html)).toEqual([]);
    expect(html.match(/data-turn-line=/gu)).toHaveLength(1);
    // The CLI's error sentence is not shown as an answer (it is the line's only text).
    expect(html).not.toContain('rate_limit');
  });

  it('a denied call’s step, opened, offers no account', () => {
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
    const item = t.get('d') as ToolItem;
    const html = render(CallStep, {
      props: {
        step: { kind: 'call', key: 'd', item },
        first: true,
        last: true,
        cwd: null,
        open: true,
        onToggle: () => {},
      },
    }).body;
    expect(html).toContain('Denied by Auto mode');
    expect(html).not.toMatch(ACCOUNT_ACTIONS);
  });
});

/** The limit, error, refusal, denial and note components. A change that adds one lists it here. */
const SCANNED =
  /\/(chat\/rows\/(TurnLineRow|CallStep|StepBody|WorkLine|RecordRow|ChatDivider)|chat\/dock\/(ChatDock|ComposerBar|ComposerNotice|ContextMeter|GoalLine|QueueList|RefusalNotice|TodoLine)|chat\/(ChatComposer|StopDialog)|composer\/(PromptBox|ModelMenu|PermissionMenu)|ChatView|context\/(ContextHome|SizePage|SkillsPage|LoadedPage|LogPage|ServerDetail|SignInInline)|usage\/UsageAnswer|agents\/[A-Za-z]+|inbox\/InboxView|shell\/(AppShell|ChatRow|FilePicker|FirstSteps|HeaderBar|Notices|PanelButtons|PlusMenu|ProblemStrip|ProjectItems|ProjectSwitch|RightPanel|SearchDialog|SearchList|SideBar|SideList|SwitchList|Tab|TabStrip|TitleBar))\.svelte$/u;
/** What would offer an account: a picker, the account menu or sign-in flows, a fork entry. */
const ACCOUNT_IMPORTS =
  /import[^;]*(AccountMenu|AccountPicker|AccountChip|AccountSelect|ProfilePicker|components\/accounts\/|forkAndFocus)[^;]*;/u;
/**
 * A fork entry: what runs a fork, or the words of the chat menu's and the message menu's. A sign
 * that a chat is a fork, as the side bar's rows and the lineage divider show it, offers nothing.
 */
const FORK_ENTRY = /forkAndFocus|\.branch\(|'(?:lifecycle|user)\.fork'/u;

describe('hard constraint 5: the line components import no account picker or fork entry', () => {
  const sources = import.meta.glob('./components/**/*.svelte', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;

  it('the side bar’s chat menu offers Fork only where its tile does not say why its chat stopped', () => {
    // The side bar's tiles (scanned above) draw their menu with chat/ChatItems.svelte, which has the
    // fork entry: it is behind its `fork` prop, and each of its callers keeps it from a failed tile.
    const items = sources['./components/chat/ChatItems.svelte'] ?? '';
    expect(items).toMatch(FORK_ENTRY);
    expect(items).toMatch(/\(fork \|\| entry\.id !== 'fork'\)/u);
    const callers = Object.entries(sources).filter(([, source]) => /<ChatItems\b/u.test(source));
    expect(callers.map(([file]) => file).sort()).toEqual([
      './components/shell/ChatRow.svelte',
      './components/shell/SideList.svelte',
    ]);
    for (const [file, source] of callers)
      for (const use of source.match(/<ChatItems\b[^>]*>/gu) ?? [])
        expect(use, file).toMatch(/fork=\{[^}]*\.mark !== 'failed'\}/u);
  });

  it('scans each of them', () => {
    const scanned = Object.keys(sources).filter((f) => SCANNED.test(f));
    // The transcript's lines, steps, records, dividers; the dock's parts and the composer; the Agents
    // panel; the Context panel's tabs and its server detail with the sign-in; Search, the notices, the
    // problems and the first steps.
    expect(scanned.length).toBeGreaterThanOrEqual(53);
    for (const file of scanned) {
      expect(sources[file], file).not.toMatch(ACCOUNT_IMPORTS);
      expect(sources[file], file).not.toMatch(FORK_ENTRY);
    }
  });
});
