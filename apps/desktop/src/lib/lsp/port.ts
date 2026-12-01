// The language-server manager as the UI sees it. The desktop IPC implements
// it; `notConnectedLsp` answers everything with `unavailable` (tests, a page outside the app); debug
// builds can swap in the dev mocks (`useLspPort`, called only from $lib/dev).
//
// `install` puts a server on this computer, so the store calls it only from a click (a trusted UI
// event, lsp/store.svelte.ts), never on load, on a timer or when a view opens. The servers already
// installed also update themselves in Rust (the setting `lsp.autoUpdate`). Downloads run in Rust;
// nothing here fetches.

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type {
  Found,
  LanguageView_Serialize,
  Need,
  Offer_Serialize,
  Overview_Serialize,
  Phase,
  Progress,
} from '$lib/ipc/bindings';
import type { CommandError, Result } from '$lib/runtime/types';

export type LspOverview = Overview_Serialize;
export type LspLanguage = LanguageView_Serialize;
export type LspNeed = Need;
export type LspOffer = Offer_Serialize;
export type LspProgress = Progress;
export type LspPhase = Phase;
export type { Found };

export interface LspPort {
  /** -> `lsp_overview()`: local only (opening Settings makes no request). */
  overview(): Promise<Result<LspOverview>>;
  /** -> `lsp_language_set(language, on)`: the switch, on a click. */
  set(language: string, on: boolean): Promise<Result<LspOverview>>;
  /** -> `lsp_install(language, onProgress)`: Install, Update or repair, on a click. */
  install(language: string, onProgress: (p: LspProgress) => void): Promise<Result<LspOverview>>;
  /** -> `lsp_cancel_install(language)`: whether one was running. */
  cancel(language: string): Promise<Result<boolean>>;
  /** -> `lsp_remove(language)`, on a click. */
  remove(language: string): Promise<Result<LspOverview>>;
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
  overview: () => run(() => commands.lspOverview()),
  set: (language, on) => run(() => commands.lspLanguageSet(language, on)),
  install: (language, onProgress) => run(() => commands.lspInstall(language, progressChannel(onProgress))),
  cancel: (language) => run(() => commands.lspCancelInstall(language)),
  remove: (language) => run(() => commands.lspRemove(language)),
};

export const LSP_NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The language-server manager is not part of this build.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: LSP_NOT_CONNECTED });

export const notConnectedLsp: LspPort = {
  overview: refuse,
  set: refuse,
  install: refuse,
  cancel: refuse,
  remove: refuse,
};

let current: LspPort = ipcLspPort;

/** The port in use now (the store reads it on every call). */
export function lspPort(): LspPort {
  return current;
}

/** Replaces the port; only the dev mocks call this, before the stores load. */
export function useLspPort(next: LspPort): void {
  current = next;
}
