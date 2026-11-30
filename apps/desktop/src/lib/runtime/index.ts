// The runtime the stores use: the desktop IPC ($lib/runtime/ipc). `notConnected` answers
// every call with `unavailable` (tests, and a page opened outside the app). Debug builds
// can swap in the dev mocks (`useRuntime`, called only from $lib/dev).

import { ipcRuntime } from './ipc';
import type { Runtime } from './ports';
import type { CommandError, Result } from './types';

export type * from './ports';
export type * from './types';

export const NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The session runtime is not part of this build yet.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: NOT_CONNECTED });

export const notConnected: Runtime = {
  available: false,
  profiles: {
    list: refuse,
    linkStart: refuse,
    linkRetry: refuse,
    linkCancel: refuse,
    linkStatus: refuse,
    signIn: refuse,
    signInAttach: refuse,
    checkSignIn: refuse,
    rename: refuse,
    setLook: refuse,
    logout: refuse,
    remove: refuse,
    models: refuse,
    checkModels: refuse,
    projectAccounts: refuse,
    continueSet: refuse,
    onChanged: () => () => {},
  },
  sessions: {
    start: refuse,
    send: refuse,
    interrupt: refuse,
    stop: refuse,
    setModel: refuse,
    setPermissionMode: refuse,
    options: refuse,
    setBypassOptIn: refuse,
    applySettings: refuse,
    attachEvents: refuse,
    rename: refuse,
    removeFolder: refuse,
    idleChats: refuse,
    stopIdle: refuse,
    stopTask: refuse,
    background: refuse,
    taskOutput: refuse,
    cancelQueued: refuse,
    sendNow: refuse,
    archive: refuse,
    remove: refuse,
    exportMarkdown: refuse,
    exportShow: refuse,
    thumbnail: refuse,
    saveImage: refuse,
    branch: refuse,
    continuePreview: refuse,
    continueIn: refuse,
    continueUndo: refuse,
    handOffDraft: refuse,
    lineage: refuse,
    lineageEvents: refuse,
  },
  trust: { status: refuse, accept: refuse, revoke: refuse },
  interactions: { open: refuse, answer: refuse },
  cli: { status: refuse, runtime: refuse },
  policy: { view: refuse, onChanged: () => () => {} },
  worktrees: {
    plan: refuse,
    create: refuse,
    list: refuse,
    removalCheck: refuse,
    remove: refuse,
  },
  usage: { view: refuse, limits: refuse, refresh: refuse, check: refuse, onChanged: () => () => {} },
  extensions: {
    view: refuse,
    files: refuse,
    openFile: refuse,
    enable: refuse,
    reconnect: refuse,
    signIn: refuse,
    signInConsole: refuse,
    choose: refuse,
    reload: refuse,
  },
  permissions: { list: refuse, remove: refuse, restore: refuse, showFile: refuse },
  attention: {
    notify: refuse,
    state: refuse,
    status: refuse,
    openSettings: refuse,
    onActivated: () => () => {},
    onLimitReset: () => () => {},
    onOpenInbox: () => () => {},
  },
  lifetime: {
    autostart: refuse,
    setAutostart: refuse,
    onQuitRequested: () => () => {},
    answerQuit: refuse,
    requestQuit: refuse,
  },
};

let current: Runtime = ipcRuntime;

/** The runtime in use now (stores read it on every call). */
export function runtime(): Runtime {
  return current;
}

/** Replaces the runtime; only the dev mocks call this, before the stores load. */
export function useRuntime(next: Runtime): void {
  current = next;
}

/** Runs a runtime call and turns a thrown error into a `platform` error result. */
export async function call<T>(run: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await run();
  } catch (e) {
    return {
      status: 'error',
      error: { kind: 'platform', code: null, message: e instanceof Error ? e.message : String(e) },
    };
  }
}
