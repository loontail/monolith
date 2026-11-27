// The Context panel's stores: the chat's choices ("Turn off here"), the sign-in in place, Start,
// opening a file, the own-setup question once per account, the hook runs' cap; and the Usage
// tab's figures.

import { describe, expect, it, vi } from 'vitest';
import { chatEvent, EMPTY_CHOICES, type ContextReport } from '$lib/chat/events';
import type { ContextFiles } from '$lib/ipc/bindings';
import type { Value } from '$lib/ipc/client';
import type { McpRead, McpSignInEvent, SignInHandle } from '$lib/runtime/ports';
import type { Result, SessionEvent } from '$lib/runtime/types';
import { ContextStore, HOOK_RUNS_CAP, SessionContext } from '$lib/stores/context.svelte';
import { ExtensionsStore, SessionExtensions } from '$lib/stores/extensions.svelte';
import { OwnSetupStore } from '$lib/stores/ownSetup.svelte';
import { UsageStore } from '$lib/stores/usage.svelte';
import type { SessionsContext } from '$lib/stores/sessionParts';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import { contextUse, modelRows, useTitle, whereRows } from './usage';

/** The value, or the test fails here. */
const must = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
};

const t = i18n.t;
const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message: code },
});

/** What the settings files said: nothing. */
const FILES: ContextFiles = {
  hooks: [],
  skillsOff: [],
  serversOff: [],
  plugins: [],
  allHooksOff: null,
  problems: [],
};

let seq = 0;
const ev = (kind: string, payload: Record<string, Value> = {}): SessionEvent => ({
  seq: ++seq,
  ts: seq * 1000,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});

function setup(
  extensions: Record<string, unknown>,
  ownSetup = new OwnSetupStore(() => false),
  profile: string | null = 'default',
) {
  const session = {
    id: 's1',
    running: true,
    parts: { extensions: new SessionExtensions(), context: new SessionContext() },
  } as unknown as LiveSession;
  const askTrust = vi.fn();
  const ctx = {
    rt: () => ({ extensions }),
    live: new Map([['s1', session]]),
    hooks: { projectOf: () => 'p1' },
    askTrust,
    ownSetup: (_id: string, run: (confirmed: boolean) => Promise<Result<unknown>>) =>
      ownSetup.run(profile, run),
  } as unknown as SessionsContext;
  return { session, store: new ExtensionsStore(ctx), context: new ContextStore(ctx), askTrust, ownSetup };
}

describe('"Turn off here" and "Turn on here" (6.4)', () => {
  it('records the choice for the chat; the running process lacks it until the next message', async () => {
    const choices = { ...EMPTY_CHOICES, serversOff: { 'issue-tracker': true } };
    const choose = vi.fn(async () => ok({ choices, pending: true }));
    const { session, store } = setup({ choose });
    expect(
      await store.choose(session, 'server:issue-tracker', {
        kind: 'server',
        name: 'issue-tracker',
        off: true,
      }),
    ).toBe(true);
    expect(choose).toHaveBeenCalledWith('s1', { kind: 'server', name: 'issue-tracker', off: true });
    const part = session.parts.extensions;
    expect([part.choices, part.pending, part.launched]).toEqual([choices, true, EMPTY_CHOICES]);
    // The relaunch at the next message writes every choice.
    store.onEvent(session, must(chatEvent(ev('processStarted', {}))));
    expect([part.launched, part.pending]).toEqual([choices, false]);
  });

  it('one click at a time per thing; a failure stays with it', async () => {
    let done: (r: Result<{ choices: typeof EMPTY_CHOICES; pending: boolean }>) => void = () => {};
    const choose = vi.fn(
      () => new Promise<Result<{ choices: typeof EMPTY_CHOICES; pending: boolean }>>((r) => (done = r)),
    );
    const { session, store } = setup({ choose });
    const first = store.choose(session, 'skill:pdf', { kind: 'skill', name: 'pdf', off: true });
    expect(session.parts.extensions.busy.has('skill:pdf')).toBe(true);
    expect(await store.choose(session, 'skill:pdf', { kind: 'skill', name: 'pdf', off: true })).toBe(false);
    done(refused('policyLocked'));
    expect(await first).toBe(false);
    expect(session.parts.extensions.errors.get('skill:pdf')?.code).toBe('policyLocked');
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it('a skill goes to the running process at once (its event says so)', () => {
    const { session, store } = setup({});
    store.onEvent(
      session,
      must(
        chatEvent(
          ev('extensionChoicesChanged', {
            kind: 'skill',
            name: 'pdf',
            off: true,
            pending: false,
            choices: { skillsOff: ['pdf'] },
          }),
        ),
      ),
    );
    expect(session.parts.extensions.launched.skillsOff).toEqual(['pdf']);
    expect(session.parts.extensions.pending).toBe(false);
  });
});

describe('sign-in in place (2.2)', () => {
  function signInSetup(code = 0) {
    let emit: (e: McpSignInEvent) => void = () => {};
    const cancel = vi.fn();
    const signIn = vi.fn(
      async (
        _s: string,
        _server: string,
        _confirmed: boolean,
        onEvent: (e: McpSignInEvent) => void,
      ): Promise<Result<SignInHandle>> => {
        emit = onEvent;
        return ok({ cancel });
      },
    );
    const s = setup({ signIn }, new OwnSetupStore(() => false), null);
    return { ...s, signIn, cancel, emit: (e: McpSignInEvent) => emit(e), code };
  }

  it('opens the browser, waits there, and is over when the chat reconnected the server', async () => {
    const s = signInSetup();
    const followed: [string, McpRead][] = [];
    const stop = s.store.onSignInReconnected((id, read) => followed.push([id, read]));
    const started = s.store.signIn(s.session, 'database');
    expect(s.session.parts.extensions.signIn?.phase).toBe('starting');
    expect(await started).toBe(true);
    expect(s.session.parts.extensions.signIn?.phase).toBe('browser');
    s.emit({ type: 'exited', exitCode: 0 });
    expect(s.session.parts.extensions.signIn?.phase).toBe('ended');
    // Still pending after the reconnect: the open panel follows it, as after Reconnect.
    s.emit({ type: 'reconnected', status: 'pending', nextInMs: 5_000 });
    expect(s.session.parts.extensions.signIn).toBeNull();
    expect(followed).toEqual([['s1', { asked: true, nextInMs: 5_000 }]]);
    // A later sign-in's reconnect goes to no listener that stopped.
    stop();
    await s.store.signIn(s.session, 'database');
    s.emit({ type: 'exited', exitCode: 0 });
    s.emit({ type: 'reconnected', status: 'connected', nextInMs: null });
    expect(s.session.parts.extensions.signIn).toBeNull();
    expect(followed).toHaveLength(1);
  });

  it('Cancel ends it; a failure says how, and offers it again', async () => {
    const s = signInSetup();
    await s.store.signIn(s.session, 'database');
    s.store.cancelSignIn(s.session);
    expect(s.cancel).toHaveBeenCalledTimes(1);
    expect(s.session.parts.extensions.signIn).toBeNull();
    await s.store.signIn(s.session, 'database');
    s.emit({ type: 'exited', exitCode: 1 });
    expect(s.session.parts.extensions.signIn).toMatchObject({ phase: 'failed', exitCode: 1 });
  });

  it('in a console: the same sign-in; the reconnect closes the console', async () => {
    const close = vi.fn();
    const signInConsole = vi.fn(async () => ok({ close } as never));
    const s = setup({ signInConsole }, new OwnSetupStore(() => false), null);
    expect(await s.store.signInConsole(s.session, 'database', { cols: 80, rows: 24 })).toBe(true);
    expect(s.session.parts.extensions.signIn?.phase).toBe('console');
    s.store.onSignInEvent(s.session, 'database', { type: 'exited', exitCode: 0 });
    expect(s.session.parts.extensions.signIn?.phase).toBe('ended');
    s.store.onSignInEvent(s.session, 'database', {
      type: 'reconnected',
      status: 'connected',
      nextInMs: null,
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(s.session.parts.extensions.signIn).toBeNull();
    expect(s.session.parts.extensions.signInConsole).toBeNull();
  });

  it('in a console: Cancel and Close end it while it runs or reconnects; a failure stays', async () => {
    const close = vi.fn();
    const signInConsole = vi.fn(async () => ok({ close } as never));
    const s = setup({ signInConsole }, new OwnSetupStore(() => false), null);
    const part = s.session.parts.extensions;
    await s.store.signInConsole(s.session, 'database', { cols: 80, rows: 24 });
    s.store.closeConsole(s.session);
    expect([part.signIn, part.signInConsole, close.mock.calls.length]).toEqual([null, null, 1]);
    // Closed after a 0: the reconnect's word could only come through the console.
    await s.store.signInConsole(s.session, 'database', { cols: 80, rows: 24 });
    s.store.onSignInEvent(s.session, 'database', { type: 'exited', exitCode: 0 });
    s.store.closeConsole(s.session);
    expect([part.signIn, part.signInConsole, close.mock.calls.length]).toEqual([null, null, 2]);
    await s.store.signInConsole(s.session, 'database', { cols: 80, rows: 24 });
    s.store.onSignInEvent(s.session, 'database', { type: 'exited', exitCode: 1 });
    s.store.closeConsole(s.session);
    expect(part.signIn).toMatchObject({ phase: 'failed', exitCode: 1 });
    expect([part.signInConsole, close.mock.calls.length]).toEqual([null, 3]);
  });

  it('on the adopted default login the question comes first, once per account and run', async () => {
    const ownSetup = new OwnSetupStore(() => false);
    const signIn = vi.fn(
      async (_s: string, _server: string, confirmed: boolean): Promise<Result<SignInHandle>> =>
        confirmed ? ok({ cancel: () => {} }) : refused('ownSetupConfirm'),
    );
    const s = setup({ signIn }, ownSetup, 'default');
    const first = s.store.signIn(s.session, 'database');
    await vi.waitFor(() => expect(ownSetup.asking).toBe('default'));
    ownSetup.answer(false);
    expect(await first).toBe(false);
    expect(s.session.parts.extensions.signIn).toBeNull();
    expect(signIn.mock.calls.map((c) => c[2])).toEqual([false]);
    const second = s.store.signIn(s.session, 'database');
    await vi.waitFor(() => expect(ownSetup.asking).toBe('default'));
    ownSetup.answer(true);
    expect(await second).toBe(true);
    expect(signIn.mock.calls.map((c) => c[2])).toEqual([false, false, true]);
    // Asked once per run: the next call carries the answer.
    await s.store.signIn(s.session, 'database');
    expect(signIn.mock.calls.map((c) => c[2])).toEqual([false, false, true, true]);
    expect(ownSetup.asking).toBeNull();
  });
});

describe('the own-setup question (2.8)', () => {
  it('passes other answers and other refusals as they are; no account, no question', async () => {
    const own = new OwnSetupStore(() => false);
    expect(await own.run('default', async () => ok(1))).toEqual(ok(1));
    expect(await own.run('default', async () => refused('trustRequired'))).toEqual(refused('trustRequired'));
    expect(await own.run(null, async () => refused('ownSetupConfirm'))).toEqual(refused('ownSetupConfirm'));
    expect(own.asking).toBeNull();
  });

  it('one answer per account and run, whichever asked: Settings’ question or a chat’s call', async () => {
    const own = new OwnSetupStore((id) => id === 'default');
    const asked = own.allows('default');
    expect(own.asking).toBe('default');
    own.answer(true);
    expect(await asked).toBe(true);
    // The chat's call goes out confirmed at once: nothing is asked again.
    const call = vi.fn(async (confirmed: boolean) => (confirmed ? ok('done') : refused('ownSetupConfirm')));
    expect(await own.run('default', call)).toEqual(ok('done'));
    expect(call.mock.calls).toEqual([[true]]);
    expect(own.asking).toBeNull();
  });
});

describe('Start, files and hook runs', () => {
  it('Start wakes the chat; a folder that needs trust asks first and continues on its click', async () => {
    const wake = vi.fn(async () => refused('trustRequired'));
    const s = setup({ wake });
    expect(await s.context.wake(s.session)).toBe(false);
    expect(s.askTrust).toHaveBeenCalledWith('p1', 'start', expect.any(Function), 's1');
    const other = setup({ wake: async () => refused('cliMissing') });
    await other.context.wake(other.session);
    expect(other.session.parts.context.wakeError?.code).toBe('cliMissing');
  });

  it('reads the files one at a time; asked for meanwhile, once more after it; keeps why not', async () => {
    let reading = 0;
    let most = 0;
    const files = vi.fn(async () => {
      most = Math.max(most, ++reading);
      await Promise.resolve();
      reading -= 1;
      return files.mock.calls.length === 1 ? refused('slowFiles') : ok(FILES);
    });
    const s = setup({ files });
    const part = s.session.parts.context;
    // A change came twice while the first read ran: one more read, after it, not beside it.
    await Promise.all([s.context.readFiles('s1'), s.context.readFiles('s1'), s.context.readFiles('s1')]);
    expect(files).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    expect([part.files, part.filesError, part.filesBusy]).toEqual([FILES, null, false]);
    // Nothing asked meanwhile: one read.
    files.mockImplementation(async () => refused('slowFiles'));
    await s.context.readFiles('s1');
    expect(files).toHaveBeenCalledTimes(3);
    expect(part.filesError?.code).toBe('slowFiles');
  });

  it('opens a file the chat reported, and says why not', async () => {
    const openFile = vi.fn(async () => refused('notFound'));
    const s = setup({ openFile });
    expect(await s.context.openFile(s.session, 'C:\\src\\atlas\\CLAUDE.md')).toBeNull();
    expect(s.session.parts.context.openError).toMatchObject({
      path: 'C:\\src\\atlas\\CLAUDE.md',
      error: { code: 'notFound' },
    });
  });

  it('keeps the newest 1,000 hook runs, each with its process', () => {
    const s = setup({});
    s.context.onEvent(s.session, must(chatEvent(ev('processStarted', {}))));
    for (let i = 0; i < HOOK_RUNS_CAP + 5; i++)
      s.context.onEvent(
        s.session,
        must(chatEvent(ev('hookRun', { hookId: `h${i}`, event: 'Stop', name: 'Stop', outcome: 'success' }))),
      );
    const runs = s.session.parts.context.hookRuns;
    expect(runs).toHaveLength(1000);
    expect(runs[0]?.id).toBe('h5');
    expect(runs[0]?.process).toBe(1);
  });
});

describe('Usage figures (2.5)', () => {
  const report = (total: number, at: number): { report: ContextReport; at: number } => ({
    at,
    report: {
      model: null,
      totalTokens: total,
      maxTokens: 200_000,
      percentage: null,
      autoCompactThreshold: 167_000,
      autoCompactEnabled: true,
      overLimit: false,
      categories: [
        { id: 'messages', name: 'Messages', tokens: 22_100, kind: 'used' },
        { id: 'system_tools', name: 'System tools', tokens: 12_000, kind: 'used' },
        { id: 'mcp_instructions', name: 'MCP instructions', tokens: 100, kind: 'used' },
        { id: 'new_kind', name: 'Something new', tokens: 50, kind: 'used' },
        { id: 'skills', name: 'Skills', tokens: 0, kind: 'used' },
        { id: 'system_tools_deferred', name: 'Deferred', tokens: 4_000, kind: 'deferred' },
      ],
      memoryFiles: [],
      mcpTools: [],
      mcpInstructions: [],
      agents: [],
      skills: { total: null, included: null, tokens: null, items: [] },
    },
  });

  it('uses the newer of the report and the last turn; attention when the context is nearly full', () => {
    const usage = { contextTokens: 60_000, contextWindow: 200_000, contextAt: 5 };
    expect(contextUse(usage, report(42_000, 9))).toMatchObject({ used: 42_000, percent: 21, low: false });
    expect(contextUse(usage, report(42_000, 1))).toMatchObject({ used: 60_000, percent: 30 });
    expect(
      contextUse({ contextTokens: 140_000, contextWindow: 200_000, contextAt: 5 }, report(1, 1))?.low,
    ).toBe(true);
    expect(contextUse({ contextTokens: null, contextWindow: null, contextAt: null }, null)).toBeNull();
    expect(useTitle(must(contextUse(usage, report(42_000, 9))), t)).toBe('42k of 200k, compacts at 167k');
  });

  it('where it goes: used kinds by tokens, the CLI’s own name for one it does not know', () => {
    expect(whereRows(report(42_000, 1).report, t).map((r) => [r.name, r.value, r.percent])).toEqual([
      ['Messages', '22.1k', 53],
      ['System tools', '12k', 29],
      ['MCP notes', '0.1k', 1],
      ['Something new', '0.1k', 1],
    ]);
  });

  it('tokens by model: each model’s share, with its parts in the title', () => {
    const rows = modelRows(
      [
        {
          model: 'claude-opus-5-5',
          tokens: 125_000,
          usage: { input: 1_000, output: 4_000, cacheRead: 90_000, cacheWrite: 120_000 },
        },
        {
          model: 'claude-haiku-5-5',
          tokens: 10_000,
          usage: { input: 10_000, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      ],
      t,
    );
    expect(rows.map((r) => [r.name, r.value, r.percent])).toEqual([
      ['Opus 5.5', '125k', 93],
      ['Haiku 5.5', '10k', 7],
    ]);
    expect(rows[0]?.title).toBe('input 1k, output 4k, cache read 90k, cache write 120k');
  });
});

describe('the panel’s reads that Claude Code did not answer (2.5)', () => {
  const refusedRead = {
    subtype: 'get_context_usage',
    error: { kind: 'refused' as const, code: 'controlRequestRefused', message: 'not available' },
  };

  it('a breakdown it refused is the Usage tab’s error; Try again asks once more, and clears it', async () => {
    const answers = [
      ok({ asked: ['get_context_usage', 'get_settings'], failed: [refusedRead] }),
      ok({ asked: ['get_context_usage'], failed: [] }),
    ];
    const view = vi.fn(
      async (): Promise<Result<unknown>> => answers.shift() ?? ok({ asked: [], failed: [] }),
    );
    const ctx = { rt: () => ({ usage: { view } }), hooks: {} } as unknown as SessionsContext;
    const usage = new UsageStore(ctx);
    const read = usage.viewReads('s1');
    expect(usage.viewing.has('s1')).toBe(true);
    await read;
    expect(usage.viewing.has('s1')).toBe(false);
    expect(usage.viewErrors.get('s1')?.code).toBe('controlRequestRefused');
    await usage.viewReads('s1', true);
    expect(view.mock.calls).toEqual([
      ['s1', false],
      ['s1', true],
    ]);
    expect(usage.viewErrors.has('s1')).toBe(false);
  });

  it('an MCP read it did not answer is Loaded’s error while nothing else is on its way', async () => {
    let answer: (r: Result<{ asked: boolean; nextInMs: number | null }>) => void = () => {};
    const view = vi.fn(
      () => new Promise<Result<{ asked: boolean; nextInMs: number | null }>>((done) => (answer = done)),
    );
    const { session, store } = setup({ view });
    const read = store.viewRead('s1', true);
    expect(session.parts.extensions.viewing).toBe(true);
    answer(refused('controlFailed'));
    expect(await read).toBeNull();
    expect(session.parts.extensions.viewing).toBe(false);
    expect(session.parts.extensions.viewError?.code).toBe('controlFailed');
  });
});
