// DEV ONLY. The terminal panel without a desktop core: a pretend shell that echoes what the user
// types and answers `dir`, `ls`, `git status`, `cls`, `title <text>` and `exit [code]`. There is no
// process; the mock only answers the user's own keys. With `terminal` the panel opens at load, as
// Ctrl+` would open it. "Open in terminal" starts a pretend CLI on a chat's conversation (`/exit`
// ends it), which locks the chat until it ends; with `chat-terminal` the first chat's is open at load.

import type { InputCause, InputCounts } from '$lib/ipc/bindings';
import { BufferedTerminal } from '$lib/runtime/terminal';
import { layout } from '$lib/stores';
import {
  useShellPort,
  type ShellInfo,
  type ShellKind,
  type ShellPort,
  type ShellsView,
} from '$lib/terminal/shells';
import { fail, later, ok, type MockArea } from './registry';
import type { MockWorld } from './world';

/** A chat's pretend CLI: its tab's name, its chat, and what its end tells the chat. */
interface ChatProgram {
  label: string;
  tag: string;
  ended: () => void;
}

const enc = new TextEncoder();
const bytes = (text: string): ArrayBuffer => enc.encode(text).buffer as ArrayBuffer;
const HOME = 'C:\\Users\\<user>';

const LISTING = [
  '',
  '    Directory: {cwd}',
  '',
  'Mode                 LastWriteTime         Length Name',
  '----                 -------------         ------ ----',
  'd----          24.11.2026    10:12                apps',
  'd----          24.11.2026    10:12                crates',
  'd----          24.11.2026    10:12                docs',
  '-a---          24.11.2026    10:12           1210 Cargo.toml',
  '-a---          24.11.2026    10:12           2854 README.md',
  '',
];

const STATUS = [
  'On branch main',
  "Your branch is up to date with 'origin/main'.",
  '',
  'Changes not staged for commit:',
  '  (use "git add <file>..." to update what will be committed)',
  '\x1b[31m\tmodified:   apps/desktop/src/lib/terminal/panel.svelte.ts\x1b[m',
  '',
  'no changes added to commit (use "git add" and/or "git commit -a")',
];

/** What the shell of the approved picture ran. */
const TESTED = 'cargo test -p runtime';
const TEST = ['\x1b[90mCompiling runtime v0.4.0\x1b[m', '\x1b[32mtest resize::clamps_to_limits ... ok\x1b[m'];

class MockShell {
  readonly info: ShellInfo;
  readonly source: BufferedTerminal;
  #line = '';
  readonly #counts: InputCounts = { key: 0, paste: 0, pointer: 0, reply: 0, refused: 0, resize: 0 };

  #chat: ChatProgram | null;

  /**
   * `ran`: a command the user ran in it before; `gone`: the folder it was asked for is gone. A chat's
   * CLI (`chat`) tells the chat when it ends or is closed.
   */
  constructor(
    id: string,
    kind: ShellKind,
    cwd: string,
    ran: string | null,
    gone: boolean,
    chat: ChatProgram | null = null,
  ) {
    this.#chat = chat;
    this.info = {
      shellId: id,
      kind,
      label: chat?.label ?? null,
      tag: chat?.tag ?? null,
      cwd: gone ? HOME : cwd,
      cwdFallback: gone,
      ended: false,
      exitCode: null,
      input: this.#counts,
    };
    this.source = new BufferedTerminal(
      {
        write: (data, cause) => this.#input(data, cause),
        resize: () => {
          this.#counts.resize += 1;
        },
        close: () => this.#end(),
      },
      id,
    );
    const banner =
      kind === 'cmd'
        ? 'Microsoft Windows [Version 10.0.26200]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n'
        : kind === 'chat'
          ? 'Resumed the conversation.\r\n\r\n'
          : '';
    const before = ran === null ? '' : `${this.#prompt()}${ran}\r\n${this.#run(ran)}`;
    queueMicrotask(() => this.source.push(bytes(banner + before + this.#prompt())));
  }

  /** It ended or was closed: a chat's CLI tells its chat, once. */
  #end(): void {
    this.info.ended = true;
    const chat = this.#chat;
    this.#chat = null;
    chat?.ended();
  }

  /** Ends it from outside (the chat was archived or deleted with "Stop"). */
  close(): void {
    if (this.info.ended) return;
    this.#end();
    queueMicrotask(() => this.source.emit({ type: 'exited', exitCode: null }));
  }

  #prompt(): string {
    const cwd = this.info.cwd;
    if (this.info.kind === 'chat') return '> ';
    if (this.info.kind === 'cmd') return `${cwd}>`;
    if (this.info.kind === 'gitBash') return `\x1b[32m<user>@pc \x1b[35mMINGW64 \x1b[33m~/src\x1b[m\r\n$ `;
    return `PS ${cwd}> `;
  }

  #input(data: string, cause: InputCause | undefined): void {
    if (!cause || this.info.ended) return;
    this.#counts[cause] += 1;
    if (cause === 'reply') return;
    let out = '';
    for (const ch of data) {
      if (ch === '\r') {
        out += '\r\n' + this.#run(this.#line.trim());
        this.#line = '';
        if (this.info.ended) break;
        out += this.#prompt();
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.#line.length > 0) {
          this.#line = this.#line.slice(0, -1);
          out += '\b \b';
        }
      } else if (ch >= ' ') {
        this.#line += ch;
        out += ch;
      }
    }
    if (out) this.source.push(bytes(out));
  }

  #run(command: string): string {
    const lines = (list: string[]) =>
      list.map((l) => l.replace('{cwd}', this.info.cwd)).join('\r\n') + '\r\n';
    if (command === '') return '';
    if (this.info.kind === 'chat') {
      if (command !== '/exit') return 'The conversation goes on here; /exit ends it.\r\n';
      this.info.exitCode = 0;
      this.#end();
      queueMicrotask(() => this.source.emit({ type: 'exited', exitCode: 0 }));
      return '';
    }
    if (command === 'dir' || command === 'ls') return lines(LISTING);
    if (command === 'git status') return lines(STATUS);
    if (command === TESTED) return lines(TEST);
    if (command === 'cls' || command === 'clear') return '\x1b[2J\x1b[H';
    if (command.startsWith('title ')) return `\x1b]0;${command.slice(6)}\x07`;
    if (/^exit( \d+)?$/u.test(command)) {
      const exitCode = Number(command.slice(5));
      this.info.ended = true;
      this.info.exitCode = exitCode;
      queueMicrotask(() => this.source.emit({ type: 'exited', exitCode }));
      return '';
    }
    const name = command.split(/\s+/u)[0] ?? command;
    return `\x1b[31m${name}: The term '${name}' is not recognized as a name of a cmdlet, function, script file, or executable program.\x1b[m\r\n`;
  }
}

const SHELLS: ShellsView = {
  shells: [
    {
      kind: 'windowsPowerShell',
      program: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    },
    { kind: 'cmd', program: 'C:\\Windows\\System32\\cmd.exe' },
    { kind: 'gitBash', program: 'C:\\Program Files\\Git\\bin\\bash.exe' },
  ],
  default: 'windowsPowerShell',
};
const NO_SHELLS: ShellsView = { shells: [], default: null };

function mockShells(world: MockWorld, ran: string | null): ShellPort {
  const has = (flag: string) => world.flags.has(flag);
  const shells = new Map<string, MockShell>();
  let counter = 0;

  /** A chat's pretend CLI: the chat is locked until it ends. */
  const startChat = (chatId: string, label: string): MockShell => {
    const s = world.session(world.chat(chatId));
    counter += 1;
    const cwd = world.project(s.chat.projectId)?.path ?? `${HOME}\\src\\monolith`;
    const shell = new MockShell(`sh-${counter}`, 'chat', cwd, null, false, {
      label,
      tag: chatId,
      ended: () => {
        s.terminal = false;
        s.emit('chatTerminal', { open: false });
      },
    });
    shells.set(shell.info.shellId, shell);
    s.terminal = true;
    s.emit('chatTerminal', { open: true });
    return shell;
  };
  world.endTerminal = (chatId) => {
    for (const shell of shells.values()) if (shell.info.tag === chatId) shell.close();
  };
  // The first chat's CLI runs in a terminal since before the window opened (after its history).
  if (has('chat-terminal'))
    later(0, () => {
      const first = world.chats.find((c) => !c.archived);
      if (first) startChat(first.id, `Claude: ${first.title}`);
    });

  return {
    openChat: async (chatId, stopFirst, label) => {
      const chat = world.chats.find((c) => c.id === chatId);
      if (!chat) return fail('notFound', `no session ${chatId}`, 'notFound');
      const s = world.session(chat);
      if (s.terminal) return fail('conversationOpen', 'this chat is open in the terminal');
      if (!s.events.some((e) => e.kind.type === 'userPrompt'))
        return fail('notStarted', 'the chat has no conversation yet');
      const busy = s.running && (s.state === 'working' || s.state === 'needsYou');
      if (busy && !stopFirst) return fail('chatWorking', 'work runs in this chat: turn');
      if (s.running) s.exit(0, true);
      const shell = startChat(chatId, label);
      return ok({ info: shell.info, source: shell.source });
    },
    available: true,
    detect: async () => ok(has('terminal-none') ? NO_SHELLS : SHELLS),
    open: async (kind, cwd) => {
      if (has('terminal-slow')) return new Promise(() => {});
      if (has('terminal-refused'))
        return {
          status: 'error',
          error: {
            kind: 'refused',
            code: 'devCdpActive',
            message: 'the debug webview accepts CDP; shells start only with the fake-claude override',
          },
        };
      counter += 1;
      const shell = new MockShell(
        `sh-${counter}`,
        kind ?? 'windowsPowerShell',
        cwd ?? `${HOME}\\src\\monolith`,
        counter === 1 ? ran : null,
        has('terminal-gone'),
      );
      shells.set(shell.info.shellId, shell);
      return ok({ info: shell.info, source: shell.source });
    },
    attach: async (shellId) => {
      const shell = shells.get(shellId);
      return shell
        ? ok({ info: shell.info, source: shell.source })
        : { status: 'error', error: { kind: 'notFound', code: null, message: `no shell ${shellId}` } };
    },
    list: async () => ok([...shells.values()].map((s) => s.info)),
  };
}

function install(world: MockWorld): void {
  if (!import.meta.env.DEV) return;
  const ran = world.flags.has('ref') ? TESTED : null;
  useShellPort(mockShells(world, ran));
}

export const terminal: MockArea = {
  flags: {
    terminal:
      'opens the terminal panel at load with a pretend PowerShell (dir, git status, cls, title, exit)',
    'terminal-slow': 'with `terminal`: a shell never starts',
    'terminal-refused': 'with `terminal`: no shell may start',
    'terminal-none': 'with `terminal`: no shell is installed',
    'terminal-gone': 'with `terminal`: the folder a shell is asked for is gone',
    'chat-terminal': 'the first chat runs in its CLI in a terminal tab (the bar, Show terminal, /exit)',
  },
  // After the chats are there: a chat's CLI may run at load.
  seed: (world) => install(world),
  reference: (world) => install(world),
  init: (world) => {
    if (!import.meta.env.DEV) return;
    if (world.flags.has('empty')) install(world);
    // Once the chats are there: the shell starts in the folder of the project in view.
    if (world.flags.has('terminal')) later(0, () => layout.toggleTerminal());
  },
};
