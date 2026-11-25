// The user's shells over the desktop IPC (W3-15; src-tauri/src/shells/). A shell's bytes
// arrive as raw ArrayBuffers on one channel and its exit on another; both exist before
// `shell_open` is called, so nothing that arrives early is lost. Writes carry the user
// event behind them (./input.ts); a write without one is never sent.
//
// This is not the session runtime: no chat, profile or sign-in call is reachable from here
// (a source check in shells.test.ts), and no chat reaches a shell. The one exception is the core's
// own bridge, `session_open_terminal` ("Open in terminal", chat_terminal.rs): it starts a chat's CLI
// as a program of the panel, which its view treats as any other.

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type {
  ShellEvent_Deserialize,
  ShellInfo_Serialize,
  ShellKind,
  ShellsView_Serialize,
} from '$lib/ipc/bindings';
import { BufferedTerminal } from '$lib/runtime/terminal';
import type { Result } from '$lib/runtime/types';

export type { ShellKind };
export type ShellInfo = ShellInfo_Serialize;
export type ShellsView = ShellsView_Serialize;

/** Every kind, in the order Settings lists them (as `ShellKind::ALL`). */
export const SHELL_KINDS: readonly ShellKind[] = ['pwsh', 'windowsPowerShell', 'cmd', 'gitBash', 'wsl'];

export interface TerminalSize {
  cols: number;
  rows: number;
}

/** A running shell: what the core reported and the source its view attaches to. */
export interface ShellHandle {
  info: ShellInfo;
  source: BufferedTerminal;
}

export interface ShellPort {
  readonly available: boolean;
  /** -> `shells_detect` (reads only). */
  detect(): Promise<Result<ShellsView>>;
  /** -> `shell_open`: only when the user opened the panel or asked for a new terminal. */
  open(kind: ShellKind | null, cwd: string | null, size: TerminalSize): Promise<Result<ShellHandle>>;
  /**
   * -> `session_open_terminal`: a chat's own CLI on its conversation, named `label`, on the user's
   * click in the chat menu ($lib/chatTerminal); `stopFirst` after "Stop and open".
   */
  openChat(
    chatId: string,
    stopFirst: boolean,
    label: string,
    size: TerminalSize,
  ): Promise<Result<ShellHandle>>;
  /** -> `shell_attach` for a shell still running after a UI reload. */
  attach(shellId: string): Promise<Result<ShellHandle>>;
  /** -> `shells_list`. */
  list(): Promise<Result<ShellInfo[]>>;
}

const fail = (message: string): Result<never> => ({
  status: 'error',
  error: { kind: 'platform', code: null, message },
});

async function run<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** A shell fed by two channels; writes made before the id is known wait for it. */
class ChannelShell {
  readonly output = new Channel<ArrayBuffer>();
  readonly events = new Channel<ShellEvent_Deserialize>();
  readonly source: BufferedTerminal;
  #id: string | null = null;
  #queued: ((id: string) => void)[] = [];

  constructor() {
    this.source = new BufferedTerminal({
      // A write without its user event is never sent (the input gate always names one).
      write: (data, cause) => {
        if (cause) this.#when((id) => void run(() => commands.shellWrite(id, data, cause)));
      },
      resize: (cols, rows) => this.#when((id) => void run(() => commands.shellResize(id, cols, rows))),
      close: () => this.#when((id) => void run(() => commands.shellClose(id))),
      // Not a write: the core sends on what the view can take in.
      ack: (bytes) => this.#when((id) => void run(() => commands.shellAck(id, bytes))),
    });
    this.output.onmessage = (chunk) => {
      if (chunk instanceof ArrayBuffer) this.source.push(chunk, false);
    };
    this.events.onmessage = (event) => {
      if (event.type === 'exited') this.source.emit({ type: 'exited', exitCode: event.exitCode ?? null });
    };
  }

  ready(info: ShellInfo): ShellHandle {
    this.#id = info.shellId;
    this.source.id = info.shellId;
    const queued = this.#queued;
    this.#queued = [];
    for (const op of queued) op(info.shellId);
    return { info, source: this.source };
  }

  #when(op: (id: string) => void): void {
    if (this.#id) op(this.#id);
    else this.#queued.push(op);
  }
}

export const ipcShells: ShellPort = {
  available: true,
  detect: () => run(() => commands.shellsDetect()),
  open: async (kind, cwd, size) => {
    const shell = new ChannelShell();
    const result = await run(() =>
      commands.shellOpen(kind, cwd, size.cols, size.rows, shell.output, shell.events),
    );
    return result.status === 'ok' ? { status: 'ok', data: shell.ready(result.data) } : result;
  },
  openChat: async (chatId, stopFirst, label, size) => {
    const shell = new ChannelShell();
    const result = await run(() =>
      commands.sessionOpenTerminal(
        chatId,
        stopFirst,
        label,
        size.cols,
        size.rows,
        shell.output,
        shell.events,
      ),
    );
    return result.status === 'ok' ? { status: 'ok', data: shell.ready(result.data) } : result;
  },
  attach: async (shellId) => {
    const shell = new ChannelShell();
    const result = await run(() => commands.shellAttach(shellId, shell.output, shell.events));
    return result.status === 'ok' ? { status: 'ok', data: shell.ready(result.data) } : result;
  },
  list: () => run(() => commands.shellsList()),
};

let current: ShellPort = ipcShells;

/** The shell port in use now. */
export function shellPort(): ShellPort {
  return current;
}

/** Replaces the port; only the dev mocks call this, before the panel opens. */
export function useShellPort(next: ShellPort): void {
  current = next;
}
