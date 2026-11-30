// Hard constraint 5 (accounts are identities, not capacity): the
// limit line, refusals, notices, toasts and the Inbox name no account but their own and offer no
// account action (R1); nothing outside the account menu and Settings acts on an account (R2); the
// menu's order and what it offers do not follow limits (R3); only a chat that started writes the
// project's memory (R4); nothing picks an account by usage, limits, errors or free slots (R5).
// Renders on the server (the markup), and scans the UI and core sources.
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import { resolveAccount } from '$lib/accounts/resolve';
import { chatEvent } from '$lib/chat/events';
import { ChatTimeline, FailedItem } from '$lib/chat/timeline.svelte';
import TurnLineRow from '$lib/components/chat/rows/TurnLineRow.svelte';
import RefusalNotice from '$lib/components/chat/dock/RefusalNotice.svelte';
import ContextActions from '$lib/components/context/ContextActions.svelte';
import ContextHome from '$lib/components/context/ContextHome.svelte';
import type { LoadedView } from '$lib/components/context/loaded.svelte';
import SizePage from '$lib/components/context/SizePage.svelte';
import { ContextReads } from '$lib/context/reads';
import type { SessionListItem, Value } from '$lib/ipc/client';
import type { CommandError, ProfileView, SessionEvent } from '$lib/runtime/types';
import { REFUSAL_CODES } from '$lib/sessions/state';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { LiveSession } from '$lib/stores/sessions.svelte';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
/** Words that offer another account, a switch or a move (sign-in of the same account is not). */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|move to|continue in|use account|new chats use|link an ai account|link account|add account|default for new chats/iu;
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

/** A chat that loaded nothing it told of yet; the panel's reads, which these tests do not take. */
const NOTHING_LOADED: LoadedView = {
  report: null,
  servers: [],
  calls: new Map(),
  skills: [],
  files: null,
  hooks: [],
  problems: [],
  agents: [],
  plugins: [],
  starting: false,
  initCame: false,
  mcpKnown: false,
  mcpReading: false,
  reportKnown: false,
  reportReading: false,
};
const reads = new ContextReads({ files: () => {}, mcp: async () => null, usage: () => {} });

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

describe('R1: refusals and limit notices offer no account', () => {
  it('every refusal code renders no account action and no other account', () => {
    expect(REFUSAL_CODES.length).toBeGreaterThan(15);
    for (const code of [...REFUSAL_CODES, 'somethingNew']) {
      const error: CommandError = { kind: 'refused', code, message: 'the runtime’s words' };
      for (const onstop of [() => {}, undefined]) {
        const markup = show(RefusalNotice, {
          error,
          account: 'Work',
          idle: async () => ({ status: 'ok', data: [{ sessionId: 's2', title: 'Idle one' }] }),
          onsignin: () => {},
          onretry: () => {},
          onprogram: () => {},
          onstopidle: () => {},
          onstop,
          onnewchat: () => {},
          onclose: () => {},
        });
        expect(markup, code).not.toMatch(ACCOUNT_ACTIONS);
        expect(markup, code).not.toMatch(OTHER_ACCOUNTS);
        // One line, at most one action.
        expect(buttons(markup).length, code).toBeLessThanOrEqual(1);
        for (const b of buttons(markup))
          expect(
            [
              'Sign in',
              'Try again',
              'How to install',
              'How to update',
              // The cap stops idle chats of the same account only.
              'Stop idle chats',
              // A chat held by its background work stops itself, nothing else.
              'Stop it',
              'New chat',
            ],
            `${code}: ${b}`,
          ).toContain(b);
      }
    }
  });

  it('a limit, the Context panel’s pages and a creditsRequired notice in the chat offer no account', () => {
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
    const moves = { onopen: () => {}, onreveal: () => {}, onback: () => {} };
    const home = show(ContextHome, { session, loaded: NOTHING_LOADED, reads, ...moves });
    expect(home).toContain('1.2k');
    const sizes = show(SizePage, { session, loaded: NOTHING_LOADED, ...moves });
    for (const usage of [home, sizes]) {
      expect(usage).not.toMatch(ACCOUNT_ACTIONS);
      expect(usage).not.toMatch(/data-usage-limits|Plan limits|plan usage/iu);
    }
    // Plan limits live at the account: the home's buttons open its pages, the size page's goes back,
    // the header's compacts.
    expect(buttons(home)).toEqual(['See everything by size', 'Loaded', 'Log', 'Session']);
    expect(buttons(sizes)).toEqual(['Context']);
    const header = show(ContextActions, {
      context: { projectId: 'p1', chat: { session: { id: session.id } }, session },
    });
    expect(buttons(header)).toEqual(['Compact now']);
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
      [
        '/src/lib/**/*.{ts,svelte}',
        '!/src/lib/**/*.test.ts',
        '!/src/lib/ipc/bindings.ts',
        '!/src/lib/dev/**',
      ],
      { query: '?raw', import: 'default', eager: true },
    ),
  ).map(([path, text]) => [path.replace('/src/lib/', ''), text]),
);
/** The core's sources, before their tests. */
const CORE = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('/src-tauri/src/**/*.rs', { query: '?raw', import: 'default', eager: true }),
  ).map(([path, text]) => [path.replace('/src-tauri/src/', ''), text.split('#[cfg(test)]')[0] ?? '']),
);
const uses = (pattern: RegExp) =>
  Object.keys(SOURCES)
    .filter((p) => !p.startsWith('i18n/') && pattern.test(SOURCES[p] ?? ''))
    .sort();

describe('R1-R5: where an account can change (source scan)', () => {
  it('scans the sources', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(200);
    expect(SOURCES['components/accounts/AccountMenu.svelte']).toBeDefined();
    expect(Object.keys(CORE).length).toBeGreaterThan(40);
  });

  it('R1: what a limit, a refusal, a notice or a toast shows never names or offers an account', () => {
    const acting =
      /accounts\.(live|list|resolve|openLink|signInAgain|ask)|linkAccount|pickAccount|AccountMenu/u;
    const limitUi = Object.keys(SOURCES).filter(
      (p) =>
        p.startsWith('components/') &&
        /Refusal|Notice|Note|Warning|Banner|Usage|Cap|Alert|TurnLine|Inbox/u.test(p.split('/').pop() ?? '') &&
        p.endsWith('.svelte'),
    );
    expect(limitUi).toEqual(
      expect.arrayContaining([
        'components/chat/dock/RefusalNotice.svelte',
        'components/chat/rows/TurnLineRow.svelte',
        'components/chat/dock/ComposerNotice.svelte',
        'components/inbox/InboxView.svelte',
      ]),
    );
    for (const path of limitUi) expect(SOURCES[path], path).not.toMatch(acting);
    // The toast of a reset names its own account only.
    const notify = CORE['notifications.rs'] ?? '';
    expect(notify).toContain('fn limit_text(');
    expect(
      notify.slice(notify.indexOf('fn limit_text('), notify.indexOf('fn limit_text(') + 600),
    ).not.toMatch(/list_profiles|other/u);
  });

  it('R2: only the account menu and Settings act on accounts', () => {
    // New chat's first steps, the menu, Settings, Search's command, and the store's helper.
    expect(uses(/accounts\.openLink\(|linkAccount\(/u)).toEqual([
      'components/accounts/AccountMenu.svelte',
      'components/settings/accounts/AccountsPage.svelte',
      'components/shell/FirstSteps.svelte',
      'components/shell/commands.ts',
      'stores/index.ts',
    ]);
    expect(uses(/accounts\.ask\(/u)).toEqual([
      'components/accounts/SignInCard.svelte',
      'components/settings/accounts/AccountsPage.svelte',
    ]);
    // The new project's card picks the account its New chat starts with, as New chat's chip does.
    expect(uses(/import AccountMenu\b/u)).toEqual([
      'components/accounts/AccountChip.svelte',
      'components/accounts/DraftAccountChip.svelte',
      'components/projects/AddedProjectDialog.svelte',
    ]);
    expect(uses(/import AccountChip\b/u)).toEqual(['components/chat/header/ChatHeader.svelte']);
    expect(uses(/import DraftAccountChip\b/u)).toEqual(['components/NewChat.svelte']);
    // The chat's menu names no account and continues nowhere else.
    expect(SOURCES['chat/menu.ts']).not.toMatch(/account|continue/iu);
    expect(SOURCES['components/chat/header/ChatMenu.svelte']).not.toMatch(/account/iu);
    // Signing in again is that account's own, from where it says so.
    expect(uses(/accounts\.signInAgain\(/u)).toEqual([
      'components/ChatView.svelte',
      'components/NewChat.svelte',
      'components/accounts/AccountMenu.svelte',
      'components/accounts/ContinueDialog.svelte',
      'components/accounts/HandOffDialog.svelte',
      'components/accounts/SignInCard.svelte',
    ]);
    // A move and a hand-off happen only in their dialogs, on their buttons; the account menu opens
    // the move's, and the summary is offered where the CLI no longer has the conversation (a removed
    // account's chat, the dialog's refusal, the chat's line) or did not take the move.
    // Undo is the divider's.
    expect(uses(/continuing\.confirm\(/u)).toEqual(['components/accounts/ContinueDialog.svelte']);
    expect(uses(/continuing\.startHandOff\(/u)).toEqual(['components/accounts/HandOffDialog.svelte']);
    expect(uses(/continuing\.ask\(/u)).toEqual([
      'components/accounts/AccountMenu.svelte',
      'components/accounts/ContinueDialog.svelte',
    ]);
    expect(uses(/continuing\.openHandOff\(/u)).toEqual([
      'components/accounts/AccountMenu.svelte',
      'components/accounts/ContinueDialog.svelte',
      'components/chat/Transcript.svelte',
    ]);
    expect(uses(/continuing\.undo\(/u)).toEqual(['components/chat/Transcript.svelte']);
    expect(uses(/sessions\.(continueIn|continueUndo|handOffDraft|continuePreview)\(/u)).toEqual([
      'stores/continue.svelte.ts',
    ]);
  });

  it('R3: the menu lists the accounts as they were linked, whatever their limits', () => {
    const menu = (SOURCES['components/accounts/AccountMenu.svelte'] ?? '')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    // One list: every account as linked, a chat's removed account before them; nothing left out.
    expect(menu).toContain(
      "mode === 'chat' && current.removed ? [current, ...accounts.live] : accounts.live",
    );
    expect(menu.match(/\{#each /gu)).toEqual(['{#each ']);
    expect(menu).toContain('{#each rows as view (view.profile.id)}');
    expect(menu).not.toMatch(/\.filter\(|\.sort\(|why=/u);
    // Held back only while the chat answers, and only the rows that would move it; and the switch
    // of a removed account, which cannot be reached any more. Never by a limit.
    expect(menu.match(/disabled=\{[^}]*\}/gu)).toEqual([
      "disabled={(step === 'continue' && answering) || (step === 'switch' && source.removed)}",
    ]);
    expect(menu).not.toMatch(/limits\.(state|of)\(/u);
  });

  it('R3: the card at the head of a chat’s menu shows its own account’s figures alone, and acts on none', () => {
    const card = (SOURCES['components/accounts/AccountCard.svelte'] ?? '')
      .split(/\r?\n/u)
      .filter((line) => !line.trimStart().startsWith('//'))
      .join(' ');
    expect(card.match(/limits\.\w+\([^)]*\)/gu)).toEqual(['limits.of(view.profile.id)']);
    expect(card).not.toMatch(/accounts\.|continuing\.|linkAccount|signInAgain|link\./u);
    // The menu gives it the chat's own account, and no other's figures stand in the menu.
    const menu = SOURCES['components/accounts/AccountMenu.svelte'] ?? '';
    expect(menu.match(/<AccountCard [^>]*\/>/gu)).toEqual(['<AccountCard view={current} />']);
    expect(menu).not.toMatch(/ProgressBar|cardWindows|windowRows/u);
  });

  it('R4: only a chat that started writes the project memory', () => {
    const writers = Object.entries(CORE)
      .filter(([, text]) => /remember_project\(/u.test(text))
      .map(([path]) => path)
      .sort();
    expect(writers).toEqual(['accounts.rs', 'sessions/lifecycle.rs']);
    const start = CORE['sessions/lifecycle.rs'] ?? '';
    const fn = start.slice(
      start.indexOf('pub async fn session_start('),
      start.indexOf('pub(crate) async fn open_or_reopen('),
    );
    expect(fn).toContain('remember_project(');
    expect(start.split('remember_project(').length).toBe(2);
  });

  it('R4: no account is the default of every new chat: nothing reads or writes one', () => {
    expect(uses(/\bdefaultProfile\b|\bsetDefaultProfile\b|\bdefaultView\b/u)).toEqual([]);
    expect(
      Object.keys(CORE).filter((p) => /ui\.defaultProfile|UiDefaultProfile/u.test(CORE[p] ?? '')),
    ).toEqual([]);
  });

  it('R5: nothing picks an account by usage, limits, errors or free slots', () => {
    const chooser = SOURCES['accounts/resolve.ts'] ?? '';
    expect(chooser.length).toBeGreaterThan(400);
    const code = chooser
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/rate|usage|limit|running|openInteractions|status|error|credit|signedOut/iu);
    // The same answer for any figure, sign-in, error or running chat.
    const view = (id: string, over: Partial<ProfileView> = {}) =>
      ({ profile: { id }, removed: false, signIn: 'signedIn', runningSessions: 0, ...over }) as ProfileView;
    const chat = (id: string, project: string, profile: string, at: number) =>
      ({
        session: {
          id,
          projectId: project,
          profileId: profile,
          archived: false,
          createdAt: at,
          status: { state: 'idle' },
        },
        lastEventAt: at,
      }) as unknown as SessionListItem;
    const input = { pick: null, project: 'p1', memory: { p1: 'b' }, chats: [chat('c1', 'p1', 'a', 5)] };
    const plain = [view('a'), view('b')];
    expect(resolveAccount({ ...input, views: plain })?.profile.id).toBe('b');
    for (const over of [
      { signIn: 'signedOut' as const },
      { runningSessions: 4 },
      { message: 'usage limit reached' },
      { signIn: 'mismatch' as const, wrongKind: true },
    ])
      expect(resolveAccount({ ...input, views: [view('a'), view('b', over)] })?.profile.id).toBe('b');
  });
});
