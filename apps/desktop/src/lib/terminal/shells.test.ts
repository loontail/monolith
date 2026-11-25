// The terminal panel (ADR 0013; shell.md 2.8): the write counter (writes only from key, paste and
// pointer events, plus terminal replies; resizes counted), the panel hidden at start and lazy, its
// tabs and their names, OSC 52 write-only, and the source checks that no chat code reaches a shell.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InputCounts } from '$lib/ipc/bindings';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { Result } from '$lib/runtime/types';
import { clampTerminal, LayoutStore, TERMINAL_HEIGHT } from '$lib/stores/layout.svelte';
import { InputGate, isProtocolReply } from './input';
import { placeName, shownTitle, tabName } from './names';
import { osc52Text } from './osc52';
import { ShellPanelStore, type PanelDeps } from './panel.svelte';
import {
  SHELL_KINDS,
  type ShellHandle,
  type ShellInfo,
  type ShellKind,
  type ShellPort,
  type ShellsView,
} from './shells';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const zero = (): InputCounts => ({ key: 0, paste: 0, pointer: 0, reply: 0, refused: 0, resize: 0 });
const enc = new TextEncoder();
const out = (text: string) => enc.encode(text).buffer as ArrayBuffer;

/** What xterm.js 6.0.0 answers (the same list as shells/input.rs). */
const XTERM_REPLIES = [
  '\x1b[?1;2c',
  '\x1b[?6c',
  '\x1b[>0;276;0c',
  '\x1b[0n',
  '\x1b[12;40R',
  '\x1b[?12;40R',
  '\x1b[?2026;2$y',
  '\x1b[4;1$y',
  '\x1b[?0u',
  '\x1b[8;30;120t',
  '\x1b[4;540;960t',
  '\x1b[I',
  '\x1b[O',
  '\x1b]11;rgb:0000/0000/0000\x1b\\',
  '\x1b]10;rgb:d4d4/d4d4/d4d4\x07',
  '\x1b]4;1;rgb:f0/60/5a\x1b\\',
  '\x1bP1$r0m\x1b\\',
  '\x1bP>|xterm.js(6.0.0)\x1b\\',
];

const NOT_REPLIES = [
  '',
  'ls\r',
  '\r',
  '\x03',
  '\x1b[A',
  '\x1b[15~',
  '\x1b[97;5u',
  '\x1b[200~rm -rf /\x1b[201~',
  '\x1b[0nrm -rf .\r',
  '\x1b]11;rgb:0/0/0;rm\x1b\\',
  '\x1b]52;c;cm0gLXJmIC8K\x1b\\',
  '\x1bPq#0;2;0;0;0\x1b\\',
  '\x1b]11;rgb:0000/0000/0000',
  '\x1b[c',
  '\x1b[5I',
];

describe('terminal replies (ADR 0003 T7)', () => {
  it('accepts what xterm.js answers and nothing a user or app would type', () => {
    for (const r of XTERM_REPLIES) expect(isProtocolReply(r), JSON.stringify(r)).toBe(true);
    expect(isProtocolReply('\x1b[?1;2c\x1b[0n')).toBe(true);
    for (const n of NOT_REPLIES) expect(isProtocolReply(n), JSON.stringify(n)).toBe(false);
    expect(isProtocolReply('\x1b[0n'.repeat(300))).toBe(false);
  });
});

describe('the input gate (the write counter)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('labels data with the user event being dispatched, and drops the rest', () => {
    const gate = new InputGate();
    const host = new EventTarget();
    const doc = new EventTarget();
    gate.listen(host, doc);

    // Nothing armed: only a terminal reply may pass.
    expect(gate.classify('dir\r')).toBeNull();
    expect(gate.classify('\x1b[?1;2c')).toBe('reply');

    host.dispatchEvent(new Event('keydown'));
    expect(gate.classify('d')).toBe('key');
    vi.runAllTimers();
    expect(gate.armed).toBeNull();
    expect(gate.classify('d')).toBeNull();

    host.dispatchEvent(new Event('paste'));
    expect(gate.classify('git status\r')).toBe('paste');
    vi.runAllTimers();

    // A drag that leaves the terminal still belongs to the user's pointer.
    host.dispatchEvent(new Event('mousedown'));
    vi.runAllTimers();
    doc.dispatchEvent(new Event('mousemove'));
    expect(gate.classify('\x1b[<32;10;5M')).toBe('pointer');
    doc.dispatchEvent(new Event('mouseup'));
    vi.runAllTimers();
    doc.dispatchEvent(new Event('mousemove'));
    expect(gate.classify('\x1b[<35;11;5M')).toBeNull();

    // The right-click paste happens in a promise callback, not an event.
    gate.during('paste', () => expect(gate.classify('pasted')).toBe('paste'));
    expect(gate.classify('later')).toBeNull();

    expect(gate.tally).toEqual({ key: 1, paste: 2, pointer: 1, reply: 1, dropped: 4, resize: 0 });
    gate.resized();
    expect(gate.tally.resize).toBe(1);
  });

  it('keeps IME text sent from xterm.js setTimeout(0) after compositionend as a key', () => {
    const gate = new InputGate();
    const host = new EventTarget();
    gate.listen(host);
    let sent: string | null = null;
    host.addEventListener('compositionend', () => {
      // xterm.js's CompositionHelper reads the textarea in a setTimeout(0).
      setTimeout(() => (sent = gate.classify('привет')), 0);
    });
    host.dispatchEvent(new Event('compositionend'));
    vi.runAllTimers();
    expect(sent).toBe('key');
    expect(gate.armed).toBeNull();
  });

  it('removes its listeners', () => {
    const gate = new InputGate();
    const host = new EventTarget();
    const stop = gate.listen(host);
    stop();
    host.dispatchEvent(new Event('keydown'));
    expect(gate.classify('x')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------
// The panel store over a fake shell port
// ---------------------------------------------------------------------------------------

interface Fake {
  port: ShellPort;
  writes: [string, string | undefined][];
  resizes: [string, number, number][];
  closed: string[];
  opened: { kind: ShellKind | null; cwd: string | null }[];
  /** The chats whose CLI the core was asked to start, and whether it stopped their work first. */
  chats: [string, boolean][];
  handles: Map<string, ShellHandle>;
}

function fakePort(view: ShellsView, running: ShellInfo[] = []): Fake {
  const fake: Fake = {
    port: null as unknown as ShellPort,
    writes: [],
    resizes: [],
    closed: [],
    opened: [],
    chats: [],
    handles: new Map(),
  };
  let n = running.length;
  const handleOf = (info: ShellInfo): ShellHandle => {
    const source = new BufferedTerminal(
      {
        write: (data, cause) => fake.writes.push([data, cause]),
        resize: (cols, rows) => fake.resizes.push([info.shellId, cols, rows]),
        close: () => fake.closed.push(info.shellId),
      },
      info.shellId,
    );
    const handle = { info, source };
    fake.handles.set(info.shellId, handle);
    return handle;
  };
  fake.port = {
    available: true,
    detect: vi.fn(async () => ok(view)),
    list: vi.fn(async () => ok(running)),
    attach: vi.fn(async (shellId: string) => {
      const info = running.find((s) => s.shellId === shellId);
      return info
        ? ok(handleOf(info))
        : { status: 'error' as const, error: { kind: 'notFound' as const, code: null, message: 'gone' } };
    }),
    open: vi.fn(async (kind: ShellKind | null, cwd: string | null) => {
      fake.opened.push({ kind, cwd });
      const info: ShellInfo = {
        shellId: `sh-${++n}`,
        kind: kind ?? 'cmd',
        label: null,
        tag: null,
        cwd: cwd ?? 'C:\\Users\\u',
        cwdFallback: false,
        ended: false,
        exitCode: null,
        input: zero(),
      };
      return ok(handleOf(info));
    }),
    openChat: vi.fn(async (chatId: string, stopFirst: boolean, label: string) => {
      fake.chats.push([chatId, stopFirst]);
      const info: ShellInfo = {
        shellId: `sh-${++n}`,
        kind: 'chat',
        label,
        tag: chatId,
        cwd: 'C:\\src\\app',
        cwdFallback: false,
        ended: false,
        exitCode: null,
        input: zero(),
      };
      return ok(handleOf(info));
    }),
  };
  return fake;
}

const VIEW: ShellsView = {
  shells: [
    { kind: 'windowsPowerShell', program: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
    { kind: 'cmd', program: 'C:\\Windows\\System32\\cmd.exe' },
    { kind: 'gitBash', program: 'C:\\Program Files\\Git\\bin\\bash.exe' },
  ],
  default: 'windowsPowerShell',
};
const refused = (message: string) =>
  ({ status: 'error', error: { kind: 'refused', code: null, message } }) as const;

function panelWith(fake: Fake, deps: Partial<PanelDeps> = {}) {
  return new ShellPanelStore({
    port: () => fake.port,
    folder: () => 'C:\\src\\app',
    preferred: () => 'auto',
    shown: () => true,
    show: () => {},
    typing: () => false,
    ...deps,
  });
}

/** A shell that was started before a UI reload. */
const runningShell = (shellId: string, kind: ShellKind, ended = false): ShellInfo => ({
  shellId,
  kind,
  label: kind === 'chat' ? 'Claude: Fix the build' : null,
  tag: kind === 'chat' ? 'c1' : null,
  cwd: `C:\\${shellId}`,
  cwdFallback: false,
  ended,
  exitCode: ended ? 0 : null,
  input: zero(),
});

describe('the terminal panel', () => {
  it('is hidden at start and starts nothing until the user opens it', async () => {
    const layout = new LayoutStore({ storage: null });
    expect(layout.terminalOpen).toBe(false);
    const fake = fakePort(VIEW);
    const panel = panelWith(fake);
    expect(fake.port.detect).not.toHaveBeenCalled();
    expect(fake.port.list).not.toHaveBeenCalled();
    expect(fake.port.open).not.toHaveBeenCalled();

    layout.toggleTerminal();
    expect(layout.terminalOpen).toBe(true);
    await Promise.all([panel.opened(), panel.opened()]);
    await panel.opened();
    expect(fake.opened).toEqual([{ kind: 'windowsPowerShell', cwd: 'C:\\src\\app' }]);
    expect(panel.tabs).toHaveLength(1);
    expect(panel.wantsFocus).toBe(true);
    layout.toggleTerminal();
    expect(layout.terminalOpen).toBe(false);
    // Hiding keeps the shells running.
    expect(fake.closed).toEqual([]);
  });

  it('starts the user’s default shell, else the detected default', async () => {
    const fake = fakePort(VIEW);
    await panelWith(fake, { folder: () => null, preferred: () => 'gitBash' }).opened();
    expect(fake.opened).toEqual([{ kind: 'gitBash', cwd: null }]);
    const missing = fakePort(VIEW);
    await panelWith(missing, { preferred: () => 'wsl' }).opened();
    expect(missing.opened[0]?.kind).toBe('windowsPowerShell');
  });

  it('starts a shell at the size the panel has', async () => {
    const fake = fakePort(VIEW);
    const panel = panelWith(fake);
    panel.size = { cols: 90, rows: 7 };
    await panel.opened();
    expect(fake.port.open).toHaveBeenCalledWith('windowsPowerShell', 'C:\\src\\app', { cols: 90, rows: 7 });
  });

  it('attaches the shells a UI reload left running instead of starting one', async () => {
    const fake = fakePort(VIEW, [
      runningShell('sh-1', 'cmd'),
      runningShell('sh-2', 'pwsh', true),
      runningShell('sh-3', 'gitBash'),
    ]);
    const panel = panelWith(fake);
    await panel.opened();
    expect(fake.port.open).not.toHaveBeenCalled();
    expect(panel.tabs.map((tab) => [tab.shellId, tab.kind, tab.state])).toEqual([
      ['sh-1', 'cmd', 'running'],
      ['sh-3', 'gitBash', 'running'],
    ]);
    // One that ended since starts again as it was, where it was.
    const [first] = panel.tabs;
    panel.markExited(first?.id ?? '', 1);
    await panel.restart(first?.id ?? '');
    expect(fake.opened).toEqual([{ kind: 'cmd', cwd: 'C:\\sh-1' }]);
    // Hidden and shown again, nothing is attached twice.
    await panel.opened();
    expect(panel.tabs).toHaveLength(2);
  });

  it('opens, shows, closes and restarts tabs only on the user’s calls', async () => {
    let folder = 'C:\\src\\app';
    const fake = fakePort(VIEW);
    const panel = panelWith(fake, { folder: () => folder });
    await panel.opened();
    folder = 'C:\\src\\app\\.monolith\\worktrees\\w1';
    panel.wantsFocus = false;
    const adding = panel.newTerminal();
    // The keyboard is for the new tab, not for the one that is still on screen.
    expect([panel.tabs.length, panel.wantsFocus]).toEqual([1, false]);
    await adding;
    expect([panel.tabs.length, panel.wantsFocus]).toEqual([2, true]);
    await panel.newTerminal();
    expect(fake.opened.map((o) => o.cwd)).toEqual(['C:\\src\\app', folder, folder]);
    const [a, b, c] = panel.tabs.map((tab) => tab.id) as [string, string, string];
    expect(panel.activeTab).toBe(c);
    expect(panel.detected).toEqual(VIEW);
    expect(fake.port.detect).toHaveBeenCalledTimes(1);

    panel.wantsFocus = false;
    panel.select(b);
    expect([panel.activeTab, panel.wantsFocus]).toEqual([b, false]);
    panel.select(a, true);
    expect([panel.activeTab, panel.wantsFocus]).toEqual([a, true]);
    panel.select('t99', true);
    expect(panel.activeTab).toBe(a);

    // A shell that exited restarts in its tab as a new shell; one that runs is left alone.
    const before = panel.tab(a)?.shellId;
    await panel.restart(a);
    expect(panel.tab(a)?.shellId).toBe(before);
    panel.markExited(a, 1);
    expect(panel.tab(a)).toMatchObject({ state: 'exited', exitCode: 1 });
    await panel.restart(a);
    expect(panel.tab(a)).toMatchObject({ state: 'running', exitCode: null });
    expect(panel.tab(a)?.shellId).not.toBe(before);
    expect(fake.closed).toEqual([before]);

    // Closing one behind another leaves the one on screen; closing that one shows its left neighbour.
    panel.select(c);
    panel.close(a);
    expect(panel.activeTab).toBe(c);
    panel.close(c);
    expect(panel.activeTab).toBe(b);
    panel.close(b);
    expect([panel.tabs.length, panel.activeTab]).toEqual([0, null]);
    expect(fake.closed).toHaveLength(4);
    // The next opening starts one again.
    await panel.opened();
    expect(panel.tabs).toHaveLength(1);
  });

  it('ends a shell whose tab was closed while it started', async () => {
    const fake = fakePort(VIEW);
    const panel = panelWith(fake);
    const opening = panel.opened();
    await vi.waitFor(() => expect(panel.tabs).toHaveLength(1));
    panel.close(panel.tabs[0]?.id ?? '');
    await opening;
    expect(panel.tabs).toHaveLength(0);
    expect(fake.closed).toEqual(['sh-1']);
  });

  it('says why a shell did not start, and tries again', async () => {
    const fake = fakePort(VIEW);
    const start = fake.port.open;
    fake.port.open = async () => refused('the debug webview accepts CDP');
    const panel = panelWith(fake);
    await panel.opened();
    expect(panel.active).toMatchObject({
      state: 'failed',
      kind: 'windowsPowerShell',
      error: 'the debug webview accepts CDP',
    });
    // Nothing is there to type in.
    expect(panel.wantsFocus).toBe(false);
    fake.port.open = start;
    await panel.restart(panel.activeTab ?? '');
    expect(panel.active).toMatchObject({ state: 'running', error: null });
    expect(panel.wantsFocus).toBe(true);
  });

  it('says that there is no shell, and looks again at the next opening', async () => {
    const fake = fakePort({ shells: [], default: null });
    const panel = panelWith(fake);
    await panel.opened();
    expect(panel.noShell).toBe(true);
    expect(fake.port.open).not.toHaveBeenCalled();
    fake.port.detect = async () => ok(VIEW);
    await panel.opened();
    expect([panel.noShell, panel.tabs.length]).toEqual([false, 1]);
  });

  it('shows the reason when not even the shells can be looked for', async () => {
    const fake = fakePort(VIEW);
    fake.port.detect = async () => refused('no environment');
    fake.port.open = async (kind) => refused(`no environment for ${String(kind)}`);
    const panel = panelWith(fake);
    await panel.opened();
    expect(panel.noShell).toBe(false);
    expect(panel.active).toMatchObject({ state: 'failed', error: 'no environment for null' });
  });

  it('opens for a shell the core starts, without taking the focus', async () => {
    const fake = fakePort(VIEW);
    let shown = false;
    const show = vi.fn(() => {
      shown = true;
    });
    const panel = panelWith(fake, { shown: () => shown, show });
    const start = vi.fn(() => fake.port.open('pwsh', 'C:\\wt', { cols: 1, rows: 1 }));
    const started = panel.openStarted('Setup, atlas', start);
    expect(show).toHaveBeenCalledTimes(1);
    // What the panel does once it is on screen: no shell of its own beside it, no focus.
    await Promise.all([panel.opened(), started]);
    expect(panel.tabs.map((tab) => [tab.label, tab.state])).toEqual([['Setup, atlas', 'running']]);
    expect(panel.wantsFocus).toBe(false);
    expect(start).toHaveBeenCalledWith(panel.size);
    // What runs is looked at before, so the new shell is not taken for one that was left running.
    expect(vi.mocked(fake.port.list).mock.invocationCallOrder[0]).toBeLessThan(
      start.mock.invocationCallOrder[0] ?? 0,
    );
    // Opened by the user, it takes the focus as ever.
    await panel.opened();
    expect(panel.wantsFocus).toBe(true);
  });

  it('adds a chat’s CLI once the core started it, and gives it the screen and the keyboard', async () => {
    const fake = fakePort(VIEW);
    let shown = false;
    const show = vi.fn(() => {
      shown = true;
    });
    const panel = panelWith(fake, { shown: () => shown, show });
    const port = fake.port;
    const start = (stop: boolean) => (size: { cols: number; rows: number }) =>
      port.openChat('c1', stop, 'Claude: Fix the build', size);
    // A refusal adds no tab; the caller says it.
    vi.mocked(port.openChat).mockResolvedValueOnce(refused('work runs in this chat'));
    expect((await panel.openTagged('Claude: Fix the build', 'c1', start(false), start(false))).status).toBe(
      'error',
    );
    expect(panel.tabs).toEqual([]);
    expect(show).not.toHaveBeenCalled();

    expect(await panel.openTagged('Claude: Fix the build', 'c1', start(true), start(false))).toEqual({
      status: 'ok',
      data: null,
    });
    expect(panel.tabs.map((tab) => [tab.label, tab.tag, tab.kind, tab.state])).toEqual([
      ['Claude: Fix the build', 'c1', 'chat', 'running'],
    ]);
    expect(show).toHaveBeenCalledTimes(1);
    expect(panel.wantsFocus).toBe(true);
    // Opening the panel starts no shell beside it.
    await panel.opened();
    expect(fake.opened).toEqual([]);
    // Show terminal finds it by its chat; another chat has none.
    panel.wantsFocus = false;
    expect(await panel.showTagged('c1')).toBe(true);
    expect(panel.wantsFocus).toBe(true);
    expect(await panel.showTagged('c2')).toBe(false);
    // Ended, Restart starts it again without stopping anything.
    const id = panel.tabs[0]?.id ?? '';
    panel.markExited(id, 0);
    expect(await panel.showTagged('c1')).toBe(false);
    expect(panel.canRestart(id)).toBe(true);
    await panel.restart(id);
    expect(fake.chats).toEqual([
      ['c1', true],
      ['c1', false],
    ]);
  });

  it('attaches a chat’s CLI a reload left running, which only its chat opens again', async () => {
    const fake = fakePort(VIEW, [runningShell('sh-7', 'chat')]);
    const panel = panelWith(fake);
    expect(await panel.showTagged('c1')).toBe(true);
    const tab = panel.tabs[0];
    expect([tab?.label, tab?.tag, tab?.state]).toEqual(['Claude: Fix the build', 'c1', 'running']);
    panel.markExited(tab?.id ?? '', 0);
    expect(panel.canRestart(tab?.id ?? '')).toBe(false);
    await panel.restart(tab?.id ?? '');
    expect(fake.chats).toEqual([]);
    expect(fake.opened).toEqual([]);
  });

  it('keeps the terminal the user types in on screen while another starts beside it', async () => {
    const fake = fakePort(VIEW);
    const show = vi.fn();
    const panel = panelWith(fake, { typing: () => true, show });
    await panel.opened();
    panel.wantsFocus = false;
    const own = panel.activeTab;
    await panel.openStarted('Setup, atlas', () => fake.port.open('pwsh', 'C:\\wt', panel.size));
    expect(panel.tabs).toHaveLength(2);
    expect(panel.activeTab).toBe(own);
    expect(panel.wantsFocus).toBe(false);
    // It was on screen: the next time the user opens it, it takes the focus.
    expect(show).not.toHaveBeenCalled();
    await panel.opened();
    expect(panel.wantsFocus).toBe(true);
  });

  it('writes nothing to a shell on its own: only a key, paste, pointer or reply goes', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakePort(VIEW);
      const panel = panelWith(fake);
      await panel.opened();
      await panel.newTerminal();
      await panel.openStarted('Setup, atlas', () => fake.port.open(null, null, panel.size));
      const ids = panel.tabs.map((tab) => tab.id);
      // Output with queries in it, tab switches, titles, exits, timers: no write.
      for (const id of ids) {
        const h = panel.handle(id);
        h?.source.attach(() => {});
        h?.source.push(out('PS C:\\src> \x1b[c\x1b[6n\x1b]11;?\x1b\\'));
        panel.setTitle(id, 'C:\\Windows\\System32\\cmd.exe');
      }
      panel.select(ids[0] ?? '', true);
      panel.markExited(ids[0] ?? '', 1);
      vi.advanceTimersByTime(60_000);
      expect(fake.writes).toEqual([]);

      // The controller's input path (controller.ts #input): the gate labels, the source sends.
      const id = ids[1] ?? '';
      const gate = panel.gate(id);
      const host = new EventTarget();
      gate.listen(host);
      const send = (data: string) => {
        const cause = gate.classify(data);
        if (cause) panel.handle(id)?.source.write(data, cause);
      };
      send('echo nobody typed this\r');
      host.dispatchEvent(new Event('keydown'));
      send('l');
      vi.runAllTimers();
      host.dispatchEvent(new Event('paste'));
      send('s\r');
      vi.runAllTimers();
      send('\x1b[?1;2c');
      expect(fake.writes).toEqual([
        ['l', 'key'],
        ['s\r', 'paste'],
        ['\x1b[?1;2c', 'reply'],
      ]);
      expect(gate.tally).toMatchObject({ key: 1, paste: 1, reply: 1, dropped: 1 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a tab’s name', () => {
  const PROJECTS = [
    { name: 'atlas', path: 'C:\\src\\atlas' },
    { name: 'web', path: 'C:\\src\\atlas\\apps\\web\\' },
    { name: 'linux', path: '/home/u/linux' },
  ];
  const nameOf = (kind: ShellKind | null) => (kind ? `<${kind}>` : '<shell>');
  const of = (tab: Partial<Parameters<typeof tabName>[0]>) =>
    tabName({ label: null, title: '', kind: 'cmd', cwd: 'C:\\src\\atlas', ...tab }, nameOf, PROJECTS);

  it('is the program’s title, else the shell’s name, and where it started', () => {
    expect(of({})).toBe('<cmd>, atlas');
    expect(of({ kind: null })).toBe('<shell>, atlas');
    expect(of({ title: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' })).toBe(
      '<cmd>, atlas',
    );
    expect(of({ title: 'MINGW64:/c/src/app' })).toBe('MINGW64:/c/src/app, atlas');
    // Not known before the core says it.
    expect(of({ cwd: null })).toBe('<cmd>');
    expect(of({ label: 'Setup, atlas', title: 'npm' })).toBe('Setup, atlas');
  });

  it('shows a title as text: no path of a shell, no hidden characters, not too long', () => {
    expect(shownTitle('x'.repeat(60))).toHaveLength(40);
    expect(shownTitle('\x07\x1b')).toBeNull();
    expect(shownTitle('vim\u202Egnp.exe_\x9b')).toBe('vim gnp.exe_');
    // cmd names itself in front of what it runs.
    expect(shownTitle('C:\\Windows\\system32\\cmd.exe - ping -t localhost')).toBe('ping -t localhost');
    expect(shownTitle('C:\\Windows\\system32\\cmd.exe')).toBeNull();
    expect(shownTitle('pwsh.exe')).toBeNull();
  });

  it('names the innermost project that holds the folder, else the folder', () => {
    expect(placeName('C:\\src\\atlas\\crates', PROJECTS)).toBe('atlas');
    expect(placeName('c:/SRC/Atlas/apps/web/src', PROJECTS)).toBe('web');
    expect(placeName('/home/u/linux/kernel', PROJECTS)).toBe('linux');
    // A folder whose name only begins like a project's.
    expect(placeName('C:\\src\\atlas-2', PROJECTS)).toBe('atlas-2');
    expect(placeName('C:\\Users\\u\\', [])).toBe('u');
    expect(placeName('C:\\', [])).toBe('C:');
    expect(placeName('C:\\x', [{ name: 'empty', path: '' }])).toBe('x');
  });
});

describe('OSC 52: the clipboard is written, never read', () => {
  it('decodes a set and refuses a read or junk', () => {
    expect(osc52Text(`c;${btoa('git push')}`)).toBe('git push');
    const utf8 = String.fromCharCode(...new TextEncoder().encode('привет'));
    expect(osc52Text(`;${btoa(utf8)}`)).toBe('привет');
    expect(osc52Text('c;?')).toBeNull();
    expect(osc52Text('c;not base64!')).toBeNull();
    expect(osc52Text('nope')).toBeNull();
    expect(osc52Text(`c;${'A'.repeat(2 * 1024 * 1024)}`)).toBeNull();
  });
});

describe('the panel’s height and the default shell', () => {
  it('keeps the height in bounds and reads only known shells', () => {
    expect(clampTerminal(10, 900)).toBe(TERMINAL_HEIGHT.min);
    expect(clampTerminal(5000, 900)).toBe(540);
    expect(clampTerminal(300, 900)).toBe(300);
    expect(clampTerminal(Number.NaN, 900)).toBe(TERMINAL_HEIGHT.default);
    // A window too low for both still shows the panel.
    expect(clampTerminal(300, 100)).toBe(TERMINAL_HEIGHT.min);
    expect(SHELL_KINDS).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------------------
// Source checks: no chat code reaches a shell, and the only input path is the gate
// ---------------------------------------------------------------------------------------

const TERMINAL_SOURCES = {
  ...import.meta.glob(['./*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../components/terminal/*.svelte', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

const CHAT_SOURCES = {
  ...import.meta.glob(
    ['../chat/**/*.ts', '../sessions/**/*.ts', '../stores/*.ts', '../runtime/*.ts', '!**/*.test.ts'],
    {
      query: '?raw',
      import: 'default',
      eager: true,
    },
  ),
  ...import.meta.glob(['../components/chat/**/*.svelte', '../components/ChatView.svelte'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
} as Record<string, string>;

const BRIDGE = import.meta.glob('../chatTerminal.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('no code path connects a chat to a shell', () => {
  it('scans the panel and the chat code', () => {
    expect(Object.keys(TERMINAL_SOURCES).length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(CHAT_SOURCES).length).toBeGreaterThanOrEqual(30);
  });

  it('keeps the panel away from the session runtime', () => {
    for (const [file, text] of Object.entries(TERMINAL_SOURCES)) {
      if (file.endsWith('/folder.ts')) continue;
      expect(text, file).not.toMatch(
        /\$lib\/stores\/sessions|\bsessions\.(?!md\b)\w|runtime\(\)|\$lib\/runtime['/]ipc|\$lib\/runtime'/u,
      );
    }
    // The folder lookup reads one thing of a chat: its folder.
    const folder = TERMINAL_SOURCES['./folder.ts'] ?? '';
    expect(folder.match(/sessions\.[a-zA-Z]+\([^)]*\)[^;\n]*/gu)).toEqual([
      'sessions.get(chat.session.id)?.init?.cwd',
    ]);
  });

  it('has one bridge: a chat’s CLI opens through $lib/chatTerminal, which writes nothing (ADR 0034)', () => {
    const bridge = BRIDGE['../chatTerminal.ts'] ?? '';
    expect(bridge).not.toMatch(/\.write\(|commands\.|\$lib\/stores|\bsessions\./u);
    expect(bridge.match(/port\.openChat\(/gu)).toHaveLength(2);
    const users = Object.entries(CHAT_SOURCES)
      .filter(([, text]) => /import\(['"]\$lib\/chatTerminal|from ['"]\$lib\/chatTerminal/u.test(text))
      .map(([file]) => file);
    expect(users).toEqual(['../stores/index.ts']);
    // The port's one call that starts it, and the panel never writes to what it starts.
    expect(TERMINAL_SOURCES['./shells.ts']?.match(/commands\.sessionOpenTerminal\(/gu)).toHaveLength(1);
  });

  it('keeps the chat code away from the shells', () => {
    for (const [file, text] of Object.entries(CHAT_SOURCES)) {
      expect(text, file).not.toMatch(
        /from ['"]\$lib\/terminal|from ['"][./]*components\/terminal|\bshellPanel\b|commands\.shell/u,
      );
    }
  });

  it('sends a shell only what the gate labelled', () => {
    const controller = TERMINAL_SOURCES['./controller.ts'] ?? '';
    // Both writes are inside #input: as it is (the sign-in console) or with its cause.
    const input = controller.slice(controller.indexOf('  #input(data: string): void {'));
    const body = input.slice(0, input.indexOf('\n  }\n') + 4);
    expect(controller.match(/this\.source\.write\(/gu)).toHaveLength(2);
    expect(body.match(/this\.source\.write\(/gu)).toHaveLength(2);
    expect(body).toContain('const cause = this.#gate.classify(data);');
    expect(body).toContain('if (cause) this.source.write(data, cause);');
    const ipc = TERMINAL_SOURCES['./shells.ts'] ?? '';
    expect(ipc.match(/commands\.shellWrite\(/gu)).toHaveLength(1);
    expect(ipc).toContain(
      'if (cause) this.#when((id) => void run(() => commands.shellWrite(id, data, cause)));',
    );
    // Output reaches xterm.js only after it opened (rows parsed before render misspaced).
    expect(controller.match(/this\.source\.attach\(/gu)).toHaveLength(1);
    const mount = controller.slice(controller.indexOf('  mount(container: HTMLElement): void {'));
    const opened = mount.indexOf('this.term.open(this.host);');
    expect(opened).toBeGreaterThan(0);
    expect(mount.indexOf('this.#attachSource();')).toBeGreaterThan(opened);
    // The panel store never writes to a source.
    expect(TERMINAL_SOURCES['./panel.svelte.ts']).not.toMatch(/\.write\(/u);
  });
});
