// When the Context panel asks the chat's CLI for anything: one
// schedule for its pages, nothing on the Log and Session pages, nothing while the panel is closed or
// the window hidden, and only the panel's reads and its buttons call the runtime.

import { describe, expect, it, vi } from 'vitest';
import type { McpRead } from '$lib/runtime';
import { ContextReads, pageReads, type Clock, type ContextView } from './reads';

/** A clock the test moves by hand. */
function fakeClock() {
  let now = 0;
  let timers: { at: number; run: () => void; id: number }[] = [];
  let id = 0;
  const clock: Clock = {
    set: (run, ms) => {
      timers.push({ at: now + ms, run, id: ++id });
      return id;
    },
    clear: (handle) => (timers = timers.filter((x) => x.id !== handle)),
  };
  return {
    clock,
    pending: () => timers.length,
    async advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const next = timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((x) => x !== next);
        now = next.at;
        next.run();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = until;
    },
  };
}

function setup(answer: McpRead = { asked: true, nextInMs: null }) {
  const time = fakeClock();
  const files = vi.fn<(id: string) => void>();
  const mcp = vi.fn<(id: string, opened: boolean) => Promise<McpRead | null>>(async () => answer);
  const usage = vi.fn<(id: string) => void>();
  const reads = new ContextReads({ files, mcp, usage }, time.clock);
  let view: ContextView = {
    id: 's1',
    profileId: 'a1',
    projectId: 'p1',
    open: true,
    page: 'loaded',
    ready: true,
    process: 1,
    turns: 0,
    focus: 0,
  };
  const show = async (patch: Partial<ContextView> = {}) => {
    view = { ...view, ...patch };
    reads.update(view);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { reads, files, mcp, usage, show, time };
}

describe('the Context panel’s reads (2.4)', () => {
  it('a closed panel or a hidden window asks nothing across five turns', async () => {
    const s = setup();
    for (let turns = 0; turns < 5; turns++) await s.show({ open: false, turns });
    expect([s.files.mock.calls.length, s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([
      0, 0, 0,
    ]);
  });

  it('Loaded: the files, mcp_status and the breakdown once on open; again on focus, a turn’s end, another process or chat', async () => {
    const s = setup();
    await s.show();
    expect(s.files.mock.calls).toEqual([['s1']]);
    expect(s.mcp.mock.calls).toEqual([['s1', true]]);
    // Its skills and instruction files come from the context report, also when it is opened first.
    expect(s.usage.mock.calls).toEqual([['s1']]);
    // Re-rendering with nothing new asks nothing.
    await s.show();
    expect(s.mcp).toHaveBeenCalledTimes(1);
    await s.show({ turns: 1 });
    expect(s.mcp).toHaveBeenCalledTimes(2);
    expect(s.files).toHaveBeenCalledTimes(1);
    await s.show({ focus: 1 });
    expect([s.files.mock.calls.length, s.mcp.mock.calls.length]).toEqual([2, 3]);
    await s.show({ process: 2 });
    expect([s.files.mock.calls.length, s.mcp.mock.calls.length]).toEqual([3, 4]);
    await s.show({ id: 's2' });
    expect(s.files.mock.calls.at(-1)).toEqual(['s2']);
    expect(s.mcp.mock.calls.at(-1)).toEqual(['s2', true]);
    expect(s.usage.mock.calls.at(-1)).toEqual(['s2']);
  });

  it('a change Monolith made to the shown chat’s settings files reads them once, and nothing else', async () => {
    const s = setup();
    await s.show({ ready: false });
    expect(s.files.mock.calls).toEqual([['s1']]);
    // Settings stands over the window, which keeps the focus: the change itself reads the files.
    s.reads.toolsChanged('a1', null);
    expect(s.files.mock.calls).toEqual([['s1'], ['s1']]);
    s.reads.toolsChanged('a1', 'p1');
    expect(s.files).toHaveBeenCalledTimes(3);
    // Another account's, another project's: nothing.
    s.reads.toolsChanged('a2', null);
    s.reads.toolsChanged('a1', 'p2');
    expect(s.files).toHaveBeenCalledTimes(3);
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([0, 0]);
    // A closed panel reads nothing; it reads them as it opens again.
    await s.show({ open: false });
    s.reads.toolsChanged('a1', null);
    expect(s.files).toHaveBeenCalledTimes(3);
    await s.show({ open: true });
    expect(s.files).toHaveBeenCalledTimes(4);
  });

  it('a chat whose process does not run reads the files only, and asks when it is ready', async () => {
    const s = setup();
    await s.show({ ready: false });
    expect([s.files.mock.calls.length, s.mcp.mock.calls.length]).toEqual([1, 0]);
    await s.show({ ready: true });
    expect(s.mcp.mock.calls).toEqual([['s1', true]]);
  });

  it('follows a pending server every 5 s as the answer asks, and stops when the page or the panel goes', async () => {
    const s = setup({ asked: true, nextInMs: 5_000 });
    await s.show();
    await s.time.advance(5_000);
    await s.time.advance(5_000);
    expect(s.mcp.mock.calls).toEqual([
      ['s1', true],
      ['s1', false],
      ['s1', false],
    ]);
    await s.show({ page: 'log' });
    expect(s.time.pending()).toBe(0);
    await s.time.advance(30_000);
    expect(s.mcp).toHaveBeenCalledTimes(3);
    await s.show({ page: 'loaded' });
    expect(s.mcp.mock.calls.at(-1)).toEqual(['s1', true]);
    await s.show({ open: false });
    await s.time.advance(30_000);
    expect(s.mcp).toHaveBeenCalledTimes(4);
  });

  it('a click’s answer schedules the next read of a page that shows the servers only', async () => {
    const s = setup();
    await s.show();
    s.reads.after({ asked: true, nextInMs: 2_000 });
    await s.time.advance(2_000);
    expect(s.mcp.mock.calls.at(-1)).toEqual(['s1', false]);
    await s.show({ page: 'usage' });
    s.reads.after({ asked: true, nextInMs: 2_000 });
    expect(s.time.pending()).toBe(0);
  });

  it('Usage: the breakdown once on open and once per finished turn; the Log page asks nothing', async () => {
    const s = setup();
    await s.show({ page: 'usage' });
    await s.show({ page: 'usage' });
    expect(s.usage.mock.calls).toEqual([['s1']]);
    await s.show({ turns: 1 });
    await s.show({ turns: 1 });
    expect(s.usage).toHaveBeenCalledTimes(2);
    expect(s.mcp).not.toHaveBeenCalled();
    // Opened while nothing runs: the open is used up, the next finished turn asks.
    const stopped = setup();
    await stopped.show({ page: 'usage', ready: false });
    expect(stopped.usage).not.toHaveBeenCalled();
    await stopped.show({ ready: true, turns: 1 });
    expect(stopped.usage).toHaveBeenCalledTimes(1);
    const log = setup();
    await log.show({ page: 'log' });
    for (let turns = 1; turns <= 5; turns++) await log.show({ turns });
    expect([log.mcp.mock.calls.length, log.usage.mock.calls.length]).toEqual([0, 0]);
  });
});

describe('the pages of the Context panel (32a)', () => {
  it('say what they ask for: the home and Loaded both, Everything by size and Skills the breakdown', () => {
    expect(pageReads('home')).toEqual({ mcp: true, usage: true });
    expect(pageReads('loaded')).toEqual({ mcp: true, usage: true });
    expect(pageReads('usage')).toEqual({ mcp: false, usage: true });
    expect(pageReads('usage:skills')).toEqual({ mcp: false, usage: true });
    expect(pageReads('log')).toEqual({ mcp: false, usage: false });
    expect(pageReads('session')).toEqual({ mcp: false, usage: false });
  });

  it('the home asks for both once; a page that shows the same asks nothing again', async () => {
    const s = setup();
    await s.show({ page: 'home' });
    expect([s.mcp.mock.calls, s.usage.mock.calls]).toEqual([[['s1', true]], [['s1']]]);
    // Loaded shows what the home showed; Usage and a consumer's page the breakdown.
    await s.show({ page: 'loaded' });
    await s.show({ page: 'home' });
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([1, 1]);
    await s.show({ page: 'usage' });
    await s.show({ page: 'usage:skills' });
    await s.show({ page: 'usage' });
    expect(s.usage).toHaveBeenCalledTimes(1);
    // Back home from a page without the servers: they are asked for again; a turn's end asks both.
    await s.show({ page: 'home' });
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([2, 1]);
    await s.show({ turns: 1 });
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([3, 2]);
    // Session and Log ask nothing, across turns; Loaded after them asks for both again.
    await s.show({ page: 'session' });
    for (let turns = 2; turns <= 4; turns++) await s.show({ turns });
    await s.show({ page: 'log', turns: 5 });
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([3, 2]);
    await s.show({ page: 'loaded' });
    expect([s.mcp.mock.calls.length, s.usage.mock.calls.length]).toEqual([4, 3]);
  });
});

describe('who calls the runtime (C4)', () => {
  const sources = Object.entries(
    import.meta.glob<string>(['../**/*.{svelte,ts}', '!../**/*.test.ts', '!../dev/**'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  );
  const calls = (needle: string) =>
    sources
      .filter(([, code]) => code.includes(needle))
      .map(([f]) => f)
      .sort();

  it('only the panel’s reads and its "Try again" buttons read; the actions only from their buttons', () => {
    expect(calls('trackContextReads(')).toEqual([
      '../components/context/ContextView.svelte',
      './reads.svelte.ts',
    ]);
    expect(calls('extensions.viewRead(')).toEqual([
      '../components/context/LoadedPage.svelte',
      './reads.svelte.ts',
    ]);
    expect(calls('usage.viewReads(')).toEqual([
      '../components/context/ContextHome.svelte',
      '../components/context/LoadedPage.svelte',
      '../components/context/SizePage.svelte',
      '../components/context/SkillsPage.svelte',
      './reads.svelte.ts',
    ]);
    expect(calls('context.readFiles(')).toEqual([
      '../components/context/LoadedPage.svelte',
      './reads.svelte.ts',
    ]);
    expect(calls('extensions.view(')).toEqual(['../stores/extensions.svelte.ts']);
    expect(calls('extensions.files(')).toEqual(['../stores/context.svelte.ts']);
    // Each of these from a button of the panel only.
    for (const [action, at] of [
      [
        'extensions.choose(',
        [
          '../components/context/PluginDetail.svelte',
          '../components/context/ServerDetail.svelte',
          '../components/context/SkillDetail.svelte',
        ],
      ],
      [
        'extensions.reconnect(',
        ['../components/context/ContextHome.svelte', '../components/context/ServerDetail.svelte'],
      ],
      ['extensions.enable(', ['../components/context/ServerDetail.svelte']],
      [
        'extensions.signIn(',
        [
          '../components/context/ContextHome.svelte',
          '../components/context/ServerDetail.svelte',
          '../components/context/SignInInline.svelte',
        ],
      ],
      ['extensions.reload(', ['../components/context/PluginDetail.svelte']],
    ] as const)
      expect(calls(`sessions.${action}`), action).toEqual(at);
    // Every such call sits in a click handler.
    for (const [file, code] of sources.filter(([f]) => f.startsWith('../components/context/')))
      for (const line of code.split('\n'))
        if (/sessions\.extensions\.(choose|reconnect|enable|signIn|reload)\(/u.test(line))
          expect(line, file).toMatch(/onclick|=>|await sessions|void sessions/u);
  });
});
