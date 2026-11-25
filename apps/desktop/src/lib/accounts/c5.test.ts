// Hard constraint 5 (accounts are identities, not capacity), W3-04 "Accept": every refusal,
// rate-limit and `creditsRequired` notice renders no account action and names no other
// account; "Continue in another account…" exists only in the composer's account chip and
// the chat menu; nothing a limit, an error or a refusal shows can pick an account or change
// the default. Renders on the server (the markup), and scans the UI sources.
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { chatEvent } from '$lib/chat/events';
import { ChatTimeline, FailedItem } from '$lib/chat/timeline.svelte';
import TurnLineRow from '$lib/components/chat/rows/TurnLineRow.svelte';
import UsageTab from '$lib/components/chat/panel/UsageTab.svelte';
import RefusalCard from '$lib/components/session/RefusalCard.svelte';
import type { Value } from '$lib/ipc/client';
import type { CommandError, SessionEvent } from '$lib/runtime/types';
import { REFUSAL_CODES } from '$lib/sessions/state';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
/** Words that offer another account, a switch or a move (sign-in of the same account is not). */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|move to|continue in|use account|new chats use|add an account|add account|default for new chats/iu;
/** Labels of accounts other than the chat's own ("Work"). */
const OTHER_ACCOUNTS = /Personal|Client project|Old laptop/u;
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<button(?:"[^"]*"|[^>"])*>([\s\S]*?)<\/button>/gu)]
    .map((m) =>
      (m[1] ?? '')
        .replace(/<[^>]+>/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((b) => b !== '');

let seq = 0;
function ev(kind: string, payload: Record<string, Value>): SessionEvent {
  seq += 1;
  return {
    seq,
    ts: seq * 1000,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind } as SessionEvent['kind'],
    payload,
    source: 'stream',
    raw: null,
  };
}

describe('C5: refusals and limit notices offer no account', () => {
  it('every refusal code renders no account action and no other account', () => {
    expect(REFUSAL_CODES.length).toBeGreaterThan(15);
    for (const code of [...REFUSAL_CODES, 'somethingNew']) {
      const error: CommandError = { kind: 'refused', code, message: 'the runtime’s words' };
      for (const props of [
        { error, chat: 's1', account: 'Work', idle: [] },
        { error, chat: null, account: 'Work', idle: [{ sessionId: 's2', title: 'Idle one' }] },
      ]) {
        const markup = show(RefusalCard, {
          ...props,
          onDismiss: () => {},
          onSignIn: () => {},
          onRetry: () => {},
          onOpenCli: () => {},
        });
        expect(markup, code).not.toMatch(ACCOUNT_ACTIONS);
        expect(markup, code).not.toMatch(OTHER_ACCOUNTS);
        for (const b of buttons(markup))
          expect(
            [
              'Sign in',
              'Try again',
              'Open Settings › About',
              'Stop idle chats of Work',
              // W2-10: a chat held by its background work stops itself, nothing else.
              'Stop',
            ],
            `${code}: ${b}`,
          ).toContain(b);
      }
    }
  });

  it('the plan limits and a creditsRequired notice offer no account', () => {
    const session = new LiveSession('s1');
    const events = [
      ev('usageUpdated', { input: 10, output: 20, contextTokens: 1200 }),
      ev('rateLimitUpdated', {
        status: 'rejected',
        rateLimitType: 'five_hour',
        utilization: 1,
        resetsAt: 1_900_000_000,
        errorCode: 'credits_required',
      }),
      ev('warning', { code: 'creditsRequired', message: 'The plan’s included usage is used up.' }),
      ev('turnFailed', { subtype: 'error_during_execution', message: 'usage limit reached' }),
    ];
    session.timeline.apply(events.map(chatEvent).filter((e) => e !== null));
    session.timeline.flush();
    const usage = show(UsageTab, { session });
    expect(usage).toContain('Plan limits');
    expect(usage).not.toMatch(ACCOUNT_ACTIONS);
    // W3-05: its one button checks this account's plan usage (a read on the click).
    expect(buttons(usage)).toEqual(['Check plan usage']);
    const failure = {
      cause: 'limit' as const,
      subtype: 'error_during_execution',
      message: 'usage limit reached',
      limit: { resetsAt: null, window: 'credits' },
      reason: null,
      details: '',
    };
    const notice = show(TurnLineRow, {
      line: { kind: 'failed', item: new FailedItem('turn:9', 1, null, failure) },
      account: 'Work',
      model: 'opus',
      movedTo: 'Personal',
      act: () => {},
    });
    expect(notice).toContain('used up');
    expect(notice).not.toMatch(OTHER_ACCOUNTS);
    expect(notice).not.toMatch(ACCOUNT_ACTIONS);
    expect(buttons(notice)).toEqual([]);
    const timeline = new ChatTimeline((run) => run());
    timeline.apply(events.map(chatEvent).filter((e) => e !== null));
    timeline.flush();
    for (const row of timeline.items) expect(JSON.stringify(row)).not.toMatch(ACCOUNT_ACTIONS);
  });
});

/** The UI's own sources (tests excluded), by path under src/lib. */
const SOURCES = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(
      ['/src/lib/**/*.{ts,svelte}', '!/src/lib/**/*.test.ts', '!/src/lib/ipc/bindings.ts'],
      {
        query: '?raw',
        import: 'default',
        eager: true,
      },
    ),
  ).map(([path, text]) => [path.replace('/src/lib/', ''), text]),
);

describe('C5: where an account can change (source scan)', () => {
  it('scans the sources', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(200);
    expect(SOURCES['components/composer/AccountChip.svelte']).toBeDefined();
  });

  it('"Continue in another account…" exists only in the chip and the chat menu', () => {
    const offering = Object.keys(SOURCES).filter(
      (p) => !p.startsWith('i18n/') && SOURCES[p]?.includes("'account.chat.continueElsewhere'"),
    );
    expect(offering.sort()).toEqual([
      'components/accounts/ContinueAccountItem.svelte',
      'components/composer/AccountChip.svelte',
    ]);
    const registering = Object.keys(SOURCES).filter((p) =>
      /import ContinueAccountItem\b/u.test(SOURCES[p] ?? ''),
    );
    expect(registering).toEqual(['components/chat/header/slots.ts']);
    const chips = Object.keys(SOURCES).filter((p) => /import AccountChip\b/u.test(SOURCES[p] ?? ''));
    expect(chips).toEqual(['components/composer/slots.ts']);
  });

  it('refusal, limit, notice and warning UI never picks an account or the default', () => {
    const switching =
      /ui\.defaultProfile|pickAccount|setProjectDefault|continueElsewhere|ContinueAccountItem|accounts\.live|accounts\.list|HomeAccountChip/u;
    const limitUi = Object.keys(SOURCES).filter(
      (p) =>
        p.startsWith('components/') &&
        /Refusal|Notice|Note|Warning|Banner|Usage|Cap|Alert|TurnLine/u.test(p.split('/').pop() ?? '') &&
        p.endsWith('.svelte'),
    );
    expect(limitUi).toEqual(
      expect.arrayContaining([
        'components/session/RefusalCard.svelte',
        'components/session/CapRefusal.svelte',
        'components/chat/rows/TurnLineRow.svelte',
        'components/chat/dock/ComposerNotice.svelte',
        'components/chat/panel/UsageTab.svelte',
        'components/composer/WarningBanner.svelte',
      ]),
    );
    for (const path of limitUi) expect(SOURCES[path], path).not.toMatch(switching);
    // Every file that reads limits or credits leaves accounts alone.
    for (const [path, text] of Object.entries(SOURCES))
      if (/rateLimit|creditsRequired|credits_required/u.test(text) && !path.startsWith('dev/'))
        expect(text, path).not.toMatch(/ui\.defaultProfile|pickAccount|setProjectDefault/u);
  });

  it('nothing writes the global default', () => {
    const writers = Object.keys(SOURCES).filter((p) => /\.set\('ui\.defaultProfile'/u.test(SOURCES[p] ?? ''));
    expect(writers).toEqual([]);
    for (const path of [
      'components/Composer.svelte',
      'components/composer/HomeAccountChip.svelte',
      'stores/home.svelte.ts',
    ])
      expect(SOURCES[path], path).not.toMatch(/set\('ui\.defaultProfile'|defaultProfile\s*=[^=]/u);
  });

  it('nothing chooses an account by usage, limits or errors', () => {
    const chooser = SOURCES['chats.ts'] ?? '';
    const body = chooser.slice(
      chooser.indexOf('export function resolveAccount'),
      chooser.indexOf('export function accountContradiction'),
    );
    expect(body.length).toBeGreaterThan(200);
    expect(body).not.toMatch(/rate|usage|limit|running|openInteractions|status|error|credit/iu);
  });
});
