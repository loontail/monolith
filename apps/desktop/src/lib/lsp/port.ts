// The language-server manager as the UI sees it (W4-12; docs/design/lsp.md). The desktop IPC
// implements it; `notConnectedLsp` answers everything with `unavailable` (tests, a page outside
// the app); debug builds can swap in the dev mocks (`useLspPort`, called only from $lib/dev).
//
// C12: `install`, `installUpdate` and `checkUpdates` are the only calls that reach the network.
// The stores call them only from a click (a trusted UI event, lsp/store.svelte.ts), never on
// load, on a timer or when a view opens. Downloads run in Rust; nothing here fetches.

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type {
  Choice,
  Found,
  InstalledView,
  LanguageView_Serialize,
  Overview_Serialize,
  Phase,
  Progress,
  PromptAnswer,
  PromptView_Serialize,
  RuntimeView_Serialize,
  ServerView_Serialize,
  UpdateItem_Serialize,
  UpdateStatus_Serialize,
} from '$lib/ipc/bindings';
import type { CommandError, Result } from '$lib/runtime/types';

export type LspOverview = Overview_Serialize;
export type LspServer = ServerView_Serialize;
export type LspLanguage = LanguageView_Serialize;
export type LspRuntime = RuntimeView_Serialize;
export type LspPrompt = PromptView_Serialize;
export type LspProgress = Progress;
export type LspPhase = Phase;
export type LspUpdate = UpdateItem_Serialize;
export type LspUpdateStatus = UpdateStatus_Serialize;
export type { Choice, Found, InstalledView, PromptAnswer };

export interface LspPort {
  /** False outside the app: the section says so and offers nothing. */
  readonly available: boolean;
  /** -> `lsp_overview()`: local only (opening Settings makes no request). */
  overview(): Promise<Result<LspOverview>>;
  /** -> `lsp_install(serverId, onProgress)`: a click only; downloads, verifies, installs. */
  install(serverId: string, onProgress: (p: LspProgress) => void): Promise<Result<InstalledView>>;
  /** -> `lsp_install_update(serverId, onProgress)`: a click only, after a check found one. */
  installUpdate(serverId: string, onProgress: (p: LspProgress) => void): Promise<Result<InstalledView>>;
  /** -> `lsp_cancel_install(serverId)`. */
  cancel(serverId: string): Promise<Result<boolean>>;
  /** -> `lsp_remove(serverId)`: the bytes freed. */
  remove(serverId: string): Promise<Result<number>>;
  /** -> `lsp_check_updates(serverIds)`: a click only. */
  checkUpdates(serverIds: string[] | null): Promise<Result<LspUpdate[]>>;
  /** -> `lsp_set_check_on_start(enabled)`: the opt-in daily check (off by default). */
  setCheckOnStart(enabled: boolean): Promise<Result<null>>;
  /** -> `lsp_set_choice(language, choice)`. */
  setChoice(language: string, choice: Choice | null): Promise<Result<null>>;
  /** -> `lsp_use_installed_node(path)`: probes that node.exe once; `null` returns to Monolith's. */
  useInstalledNode(path: string | null): Promise<Result<string | null>>;
  /** -> `lsp_prompt(language)`: whether to ask now. Local only. */
  prompt(language: string): Promise<Result<LspPrompt>>;
  /** -> `lsp_prompt_answer(language, answer, installedPath)`. */
  answerPrompt(language: string, answer: PromptAnswer, installedPath: string | null): Promise<Result<null>>;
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

function progressChannel(onProgress: (p: LspProgress) => void): Channel<LspProgress> {
  const channel = new Channel<LspProgress>();
  channel.onmessage = (p) => onProgress(p);
  return channel;
}

export const ipcLspPort: LspPort = {
  available: true,
  overview: () => run(() => commands.lspOverview()),
  install: (id, onProgress) => run(() => commands.lspInstall(id, progressChannel(onProgress))),
  installUpdate: (id, onProgress) => run(() => commands.lspInstallUpdate(id, progressChannel(onProgress))),
  cancel: (id) => run(() => commands.lspCancelInstall(id)),
  remove: (id) => run(() => commands.lspRemove(id)),
  checkUpdates: (ids) => run(() => commands.lspCheckUpdates(ids)),
  setCheckOnStart: (enabled) => run(() => commands.lspSetCheckOnStart(enabled)),
  setChoice: (language, choice) => run(() => commands.lspSetChoice(language, choice)),
  useInstalledNode: (path) => run(() => commands.lspUseInstalledNode(path)),
  prompt: (language) => run(() => commands.lspPrompt(language)),
  answerPrompt: (language, answer, path) => run(() => commands.lspPromptAnswer(language, answer, path)),
};

export const LSP_NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The language-server manager is not part of this build.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: LSP_NOT_CONNECTED });

export const notConnectedLsp: LspPort = {
  available: false,
  overview: refuse,
  install: refuse,
  installUpdate: refuse,
  cancel: refuse,
  remove: refuse,
  checkUpdates: refuse,
  setCheckOnStart: refuse,
  setChoice: refuse,
  useInstalledNode: refuse,
  prompt: refuse,
  answerPrompt: refuse,
};

let current: LspPort = ipcLspPort;

/** The port in use now (the stores read it on every call). */
export function lspPort(): LspPort {
  return current;
}

/** Replaces the port; only the dev mocks call this, before the stores load. */
export function useLspPort(next: LspPort): void {
  current = next;
}
