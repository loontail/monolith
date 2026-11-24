// The host commands the editor's LSP client uses (W4-12's channel, docs/design/lsp.md §4):
// the launch preview and the L16 confirmation, start, send, stop and the stderr buffer. The
// desktop IPC implements it; tests swap in a fake that runs a scripted server in memory.

import { Channel } from '@tauri-apps/api/core';
import {
  commands,
  type HostEvent_Deserialize,
  type HostInfo_Serialize,
  type LaunchPreview_Serialize,
} from '$lib/ipc/bindings';
import type { Result } from '$lib/runtime/types';

export type HostEvent = HostEvent_Deserialize;
export type HostInfo = HostInfo_Serialize;
export type LaunchPreview = LaunchPreview_Serialize;

/** Where a server runs: a project's folder, or one of its worktrees (the chat folder). */
export interface LspFolder {
  projectId: string;
  worktreeId: string | null;
}

export interface LspHostPort {
  /** -> `lsp_launch_preview`: what would start, the folder's trust, the confirmation. Local. */
  preview(language: string, folder: LspFolder): Promise<Result<LaunchPreview>>;
  /** -> `lsp_confirm_start`: the user's click on Start (L16), for exactly that launch. */
  confirm(language: string, folder: LspFolder, fingerprint: string): Promise<Result<LaunchPreview>>;
  /** -> `lsp_start`: one LSP body per `ArrayBuffer` on `onMessage`, lifecycle on `onEvent`. */
  start(
    language: string,
    folder: LspFolder,
    onMessage: (body: ArrayBuffer) => void,
    onEvent: (event: HostEvent) => void,
  ): Promise<Result<HostInfo>>;
  /** -> `lsp_send`: one JSON message; Rust adds the Content-Length header. */
  send(hostId: string, message: string): Promise<Result<null>>;
  /** -> `lsp_stop`: closes the server's input, then ends its job. */
  stop(hostId: string): Promise<Result<null>>;
  /** -> `lsp_output`: the server's stderr (in memory only, never logged). */
  output(hostId: string): Promise<Result<string>>;
}

async function run<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch (e) {
    return {
      status: 'error',
      error: { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) },
    };
  }
}

export const ipcHostPort: LspHostPort = {
  preview: (language, f) => run(() => commands.lspLaunchPreview(language, f.projectId, f.worktreeId)),
  confirm: (language, f, fingerprint) =>
    run(() => commands.lspConfirmStart(language, f.projectId, f.worktreeId, fingerprint)),
  start: (language, f, onMessage, onEvent) => {
    const messages = new Channel<ArrayBuffer>();
    messages.onmessage = onMessage;
    const events = new Channel<HostEvent_Deserialize>();
    events.onmessage = onEvent;
    return run(() => commands.lspStart(language, f.projectId, f.worktreeId, messages, events));
  },
  send: (hostId, message) => run(() => commands.lspSend(hostId, message)),
  stop: (hostId) => run(() => commands.lspStop(hostId)),
  output: (hostId) => run(() => commands.lspOutput(hostId)),
};

let current: LspHostPort = ipcHostPort;

export function hostPort(): LspHostPort {
  return current;
}

/** Replaces the port (tests and the dev mocks). */
export function useHostPort(next: LspHostPort): void {
  current = next;
}
