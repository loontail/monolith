// W3-15 acceptance on the UI side: the write counter (writes only from key, paste and
// pointer events, plus terminal replies; resizes counted), the panel hidden at start and
// lazy, tabs, split, rename and kill, the folder rule, Ctrl+` even while a terminal has
// focus, OSC 52 write-only, and the source checks that no chat code reaches a shell.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '$lib/i18n/en';
import type { InputCounts } from '$lib/ipc/bindings';
import { shortcutFor, SHORTCUT_KEYS, type KeyLike } from '$lib/keys';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { Result } from '$lib/runtime/types';
import { BOTTOM_PANELS, UiStore } from '$lib/stores/ui.svelte';
import { parseShell } from '$lib/stores/settings.svelte';
import {
  BOTTOM_PANEL_VIEWS,
  clampHeight,
  DEFAULT_HEIGHT,
  MIN_HEIGHT,
} from '$lib/components/layout/bottom-panels';
import { InputGate, isProtocolReply } from './input';
import { terminalKeyAction, xtermHandlesKey } from './keys';
import { shownTitle, tabLabel } from './names';
import { osc52Text } from './osc52';
import { MAX_PANES, ShellPanelStore } from './panel.svelte';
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
  handles: Map<string, ShellHandle>;
}

function fakePort(view: ShellsView, running: ShellInfo[] = []): Fake {
  const fake: Fake = {
    port: null as unknown as ShellPort,
    writes: [],
    resizes: [],
    closed: [],
    opened: [],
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
        cwd: cwd ?? 'C:\\Users\\u',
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
const SIZE = { cols: 120, rows: 24 };

function panelWith(
  fake: Fake,
  folder: () => string | null = () => 'C:\\src\\app',
  preferred: () => ShellKind | 'auto' = () => 'auto',
) {
  return new ShellPanelStore({ port: () => fake.port, folder, preferred });
}

describe('the terminal panel', () => {
  it('is hidden at start and starts nothing until the user opens it', async () => {
    const ui = new UiStore();
    expect(ui.bottomOpen).toBe(false);
    const fake = fakePort(VIEW);
    const panel = panelWith(fake);
    expect(panel.started).toBe(false);
    expect(fake.port.detect).not.toHaveBeenCalled();
    expect(fake.port.open).not.toHaveBeenCalled();

    ui.toggleBottom('terminal');
    expect(ui.bottomOpen).toBe(true);
    await panel.opened(SIZE);
    await panel.opened(SIZE);
    expect(fake.opened).toEqual([{ kind: 'windowsPowerShell', cwd: 'C:\\src\\app' }]);
    expect(panel.tabs).toHaveLength(1);
    ui.toggleBottom('terminal');
    expect(ui.bottomOpen).toBe(false);
    // Hiding keeps the shells running.
    expect(fake.closed).toEqual([]);
  });

  it('starts the user’s default shell, else the detected default', async () => {
    const fake = fakePort(VIEW);
    await panelWith(
      fake,
      () => null,
      () => 'gitBash',
    ).opened(SIZE);
    expect(fake.opened).toEqual([{ kind: 'gitBash', cwd: null }]);
    const missing = fakePort(VIEW);
    await panelWith(
      missing,
      () => null,
      () => 'wsl',
    ).opened(SIZE);
    expect(missing.opened[0]?.kind).toBe('windowsPowerShell');
  });

  it('attaches the shells a UI reload left running instead of starting one', async () => {
    const running: ShellInfo[] = [
      {
        shellId: 'sh-1',
        kind: 'cmd',
        cwd: 'C:\\a',
        cwdFallback: false,
        ended: false,
        exitCode: null,
        input: zero(),
      },
      {
        shellId: 'sh-2',
        kind: 'pwsh',
        cwd: 'C:\\b',
        cwdFallback: false,
        ended: true,
        exitCode: 0,
        input: zero(),
      },
    ];
    const fake = fakePort(VIEW, running);
    const panel = panelWith(fake);
    await panel.opened(SIZE);
    expect(fake.port.open).not.toHaveBeenCalled();
    expect(fake.port.attach).toHaveBeenCalledTimes(1);
    expect(panel.tabs[0]?.panes[0]).toMatchObject({ shellId: 'sh-1', kind: 'cmd', state: 'running' });
  });

  it('opens tabs, splits, renames, kills and restarts only on the user’s calls', async () => {
    let folder: string | null = 'C:\\src\\app';
    const fake = fakePort(VIEW);
    const panel = panelWith(fake, () => folder);
    await panel.opened(SIZE);
    folder = 'C:\\src\\app\\.monolith\\worktrees\\w1';
    await panel.newTerminal('cmd', SIZE);
    expect(panel.tabs).toHaveLength(2);
    expect(panel.activeTab).toBe(panel.tabs[1]?.id);
    expect(fake.opened[1]).toEqual({ kind: 'cmd', cwd: folder });

    // Split: the same shell and folder as the active pane, up to MAX_PANES.
    for (let i = 1; i < MAX_PANES + 2; i++) await panel.split(SIZE);
    const tab = panel.active;
    expect(tab?.panes).toHaveLength(MAX_PANES);
    expect(fake.opened.slice(2).every((o) => o.kind === 'cmd' && o.cwd === folder)).toBe(true);

    panel.rename(tab?.id ?? '', '  build  ');
    expect(panel.active?.name).toBe('build');
    panel.rename(tab?.id ?? '', '   ');
    expect(panel.active?.name).toBeNull();

    const last = tab?.panes.at(-1)?.id ?? '';
    const lastShell = tab?.panes.at(-1)?.shellId;
    panel.kill(last);
    expect(fake.closed).toEqual([lastShell]);
    expect(panel.active?.panes).toHaveLength(MAX_PANES - 1);

    // A shell that exited restarts in its pane as a new shell.
    const first = panel.active?.panes[0];
    const before = first?.shellId;
    panel.markExited(first?.id ?? '', 0);
    expect(panel.pane(first?.id ?? '')?.state).toBe('exited');
    await panel.restart(first?.id ?? '', SIZE);
    expect(panel.pane(first?.id ?? '')?.state).toBe('running');
    expect(panel.pane(first?.id ?? '')?.shellId).not.toBe(before);
    expect(fake.closed).toContain(before);

    panel.closeTab(panel.activeTab ?? '');
    expect(panel.tabs).toHaveLength(1);
    expect(panel.activeTab).toBe(panel.tabs[0]?.id);
  });

  it('writes nothing to a shell on its own: only a key, paste, pointer or reply goes', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakePort(VIEW);
      const panel = panelWith(fake);
      await panel.opened(SIZE);
      await panel.newTerminal(null, SIZE);
      await panel.split(SIZE);
      const panes = panel.tabs.flatMap((t) => t.panes);
      // Output with queries in it, tab switches, renames, titles, exits, timers: no write.
      for (const pane of panes) {
        const h = panel.handle(pane.id);
        h?.source.attach(() => {});
        h?.source.push(out('PS C:\\src> \x1b[c\x1b[6n\x1b]11;?\x1b\\'));
        panel.setTitle(pane.id, 'C:\\Windows\\System32\\cmd.exe');
      }
      panel.select(panel.tabs[0]?.id ?? '');
      panel.rename(panel.tabs[0]?.id ?? '', 'x');
      panel.markExited(panes[0]?.id ?? '', 1);
      vi.advanceTimersByTime(60_000);
      expect(fake.writes).toEqual([]);

      // The controller's input path (controller.ts #input): the gate labels, the source sends.
      const pane = panes[1]?.id ?? '';
      const gate = panel.gate(pane);
      const host = new EventTarget();
      gate.listen(host);
      const send = (data: string) => {
        const cause = gate.classify(data);
        if (cause) panel.handle(pane)?.source.write(data, cause);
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

  it('names tabs by the user’s name, the program’s title, then the shell', async () => {
    const fake = fakePort(VIEW);
    const panel = panelWith(fake);
    await panel.opened(SIZE);
    const tab = panel.tabs[0];
    const name = (k: ShellKind | null) => (k ? `<${k}>` : '<shell>');
    expect(tab && tabLabel(tab, name)).toBe('<windowsPowerShell>');
    panel.setTitle(tab?.panes[0]?.id ?? '', 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(tab && tabLabel(tab, name)).toBe('<windowsPowerShell>');
    panel.setTitle(tab?.panes[0]?.id ?? '', 'MINGW64:/c/src/app');
    expect(tab && tabLabel(tab, name)).toBe('MINGW64:/c/src/app');
    expect(shownTitle('x'.repeat(60))).toHaveLength(40);
    expect(shownTitle('\x07\x1b')).toBeNull();
  });

  it('dismisses the first-use tip', () => {
    const panel = panelWith(fakePort(VIEW));
    panel.dismissTip();
    expect(panel.tipSeen).toBe(true);
    expect(en['terminal.tip']).toMatch(/not a Monolith chat/u);
    expect(en['terminal.tip']).toMatch(/never types/u);
  });
});

describe('keys (W3-13 key table: Ctrl+` toggles the panel)', () => {
  const key = (init: Partial<KeyLike & { type: string }>) => ({
    type: 'keydown',
    key: '',
    code: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...init,
  });

  it('toggles even while a terminal has focus, on any layout', () => {
    const backquote = key({ code: 'Backquote', key: '`', ctrlKey: true });
    expect(shortcutFor(backquote, false)).toBe('terminal');
    expect(shortcutFor(backquote, true)).toBe('terminal');
    expect(shortcutFor(key({ code: 'Backquote', key: 'ё', ctrlKey: true }), true)).toBe('terminal');
    expect(terminalKeyAction(backquote, false)).toBe('app');
    expect(xtermHandlesKey(terminalKeyAction(backquote, false))).toBe(false);
    // Without Ctrl the key is the shell's.
    expect(shortcutFor(key({ code: 'Backquote', key: '`' }), true)).toBeNull();
    expect(terminalKeyAction(key({ code: 'Backquote', key: '`' }), false)).toBe('pty');
    // The shell keeps Ctrl+K, Ctrl+B and Ctrl+, while it has focus.
    expect(shortcutFor(key({ code: 'KeyK', ctrlKey: true }), true)).toBeNull();
    expect(SHORTCUT_KEYS.terminal).toEqual(['Ctrl', '`']);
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

describe('the bottom panel region', () => {
  it('registers the terminal with a label and a view, and keeps its height in bounds', () => {
    expect(BOTTOM_PANELS.map((p) => p.id)).toEqual(['terminal', 'problems']);
    for (const panel of BOTTOM_PANELS) {
      expect(en[panel.label]).toBeTypeOf('string');
      expect(BOTTOM_PANEL_VIEWS[panel.id]).toBeTypeOf('function');
    }
    expect(clampHeight(10, 900)).toBe(MIN_HEIGHT);
    expect(clampHeight(5000, 900)).toBe(450);
    expect(clampHeight(Number.NaN, 900)).toBe(DEFAULT_HEIGHT);
    expect(parseShell('gitBash')).toBe('gitBash');
    expect(parseShell('bash')).toBeNull();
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
