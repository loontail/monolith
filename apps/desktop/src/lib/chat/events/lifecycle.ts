// Lifecycle events of a chat's process (chat-structured.md 2, 4): the init event, the
// state, the process starting and exiting, the end of a replay, warnings and API retries.

import type { Value } from '$lib/ipc/client';
import type { ChatMode, ChatOptions, SessionStatus } from '$lib/runtime/types';
import { CHAT_MODES } from '$lib/runtime/types';
import { isEffort } from '../models';
import { initServersOf, loadedOf, type LoadedInit, type McpServer } from './extensions';
import { num, obj, str, strings, text, type Obj } from './read';
import type { EventParsers } from './registry';

/** A chat's state as the UI shows it (chat-structured.md 5). */
export type ChatState = 'starting' | 'idle' | 'working' | 'needsYou' | 'error' | 'exited';

export type LifecycleEvent =
  | {
      type: 'init';
      /** The conversation started over (`/clear`): a new id, and nothing else known yet. */
      reset: boolean;
      vendorSessionId: string | null;
      model: string | null;
      permissionMode: string | null;
      cwd: string | null;
      tools: string[];
      slashCommands: string[];
      mcpServers: McpServer[];
      apiKeySource: string | null;
      effort: string | null;
      /** Plugins, load errors, skills, agents, output style (W3-02a). */
      loaded: LoadedInit;
    }
  | { type: 'status'; state: ChatState; reason: string | null }
  /** `folded`: a row of the log only. */
  | { type: 'warning'; code: string; message: string | null; folded: boolean }
  | {
      type: 'processStarted';
      cliVersion: string | null;
      /** It goes on with a conversation that was there before. */
      resumed: boolean;
      cwd: string | null;
      permissionMode: string | null;
      model: string | null;
      effort: string | null;
      /** The folders it was given besides its own. */
      addDirs: string[];
      /** What the launch did about bypass (W3-03): the opt-in it saw and its flag. */
      bypass?: { optIn: boolean; flag: boolean };
      /**
       * `initialize` declared `perTaskStopAffordance` (L4, W3-01a): an interrupt spares the
       * background tasks. Absent when the event does not say.
       */
      perTaskStop?: boolean;
      /**
       * The process has the agent's task tools: the setting "Checklist" was on at the start.
       * Absent when the event does not say.
       */
      checklist?: boolean;
    }
  | {
      type: 'processExited';
      exitCode: number | null;
      stopRequested: boolean;
      idleExit: boolean;
      /** A cleaned excerpt of what the CLI printed, for an unexpected exit. */
      error: string | null;
      /** Monolith's refusal ended it (`apiKeySource`, `settingsNotInEffect`; BT-12). */
      refused: string | null;
      /** Monolith itself ended while it ran (the startup pass says so). */
      appExit: boolean;
    }
  | {
      type: 'apiRetry';
      attempt: number | null;
      maxRetries: number | null;
      /** How long the CLI waits before the next attempt. */
      retryDelayMs: number | null;
    }
  | {
      type: 'replayDone';
      lastSeq: number;
      running: boolean;
      options: ChatOptions | null;
      /** The chat's bypass opt-in (W3-03; never part of the options), when the runtime said. */
      bypassOptIn?: boolean;
    };

/** The state of a `statusChanged` payload: the spec's `{state}`, or a stored SessionStatus. */
export function stateOf(p: Obj): ChatState | null {
  const raw = str(p.state) ?? str(obj(p.status)?.state);
  return raw ? chatStateOf(raw) : null;
}

/** Any status word (the spec's ChatState, or the stored SessionStatus states) as a ChatState. */
export function chatStateOf(state: string): ChatState | null {
  switch (state) {
    case 'starting':
    case 'idle':
    case 'working':
    case 'needsYou':
    case 'error':
    case 'exited':
      return state;
    case 'blocked':
      return 'needsYou';
    case 'background':
      return 'working';
    case 'failed':
      return 'error';
    default:
      return null;
  }
}

/** The stored status the sidebar keeps for a ChatState (between list reloads). */
export function storedStatus(state: ChatState): SessionStatus {
  switch (state) {
    case 'needsYou':
      return { state: 'blocked', kind: 'permission' };
    case 'error':
      return { state: 'failed' };
    default:
      return { state };
  }
}

/** Stored chat options (the `replayDone` marker), read tolerantly. */
export function optionsOf(v: Value | undefined): ChatOptions | null {
  const o = obj(v);
  if (!o) return null;
  const mode = str(o.permissionMode);
  return {
    model: str(o.model),
    permissionMode: CHAT_MODES.includes(mode as ChatMode) ? (mode as ChatMode) : null,
    effort: isEffort(o.effort) ? o.effort : null,
    ultracode: typeof o.ultracode === 'boolean' ? o.ultracode : null,
    // The chat's Folders, when it has a list (W2-06).
    ...(Array.isArray(o.addDirs)
      ? { addDirs: o.addDirs.filter((d): d is string => typeof d === 'string') }
      : {}),
  };
}

export const lifecycleParsers: EventParsers<LifecycleEvent> = {
  vendorSessionStarted: ({ p, base }) => ({
    ...base,
    type: 'init',
    reset: p.source === 'reset',
    vendorSessionId: str(p.vendorSessionId),
    model: str(p.model),
    permissionMode: str(p.permissionMode),
    cwd: str(p.cwd),
    tools: strings(p.tools),
    slashCommands: strings(p.slashCommands),
    mcpServers: initServersOf(p.mcpServers),
    apiKeySource: str(p.apiKeySource),
    effort: str(p.effort),
    loaded: loadedOf(p),
  }),
  statusChanged: ({ p, base }) => {
    const state = stateOf(p);
    return state ? { ...base, type: 'status', state, reason: str(p.reason) } : null;
  },
  warning: ({ p, base }) => ({
    ...base,
    itemId: base.itemId ?? str(p.itemId),
    type: 'warning',
    code: text(p.code) || 'other',
    message: str(p.message),
    folded: p.folded === true,
  }),
  processStarted: ({ p, base }) => {
    const b = obj(p.bypass);
    return {
      ...base,
      type: 'processStarted',
      cliVersion: str(p.cliVersion),
      resumed: p.resumed === true,
      cwd: str(p.cwd),
      permissionMode: str(p.permissionMode),
      model: str(p.model),
      effort: str(p.effort),
      addDirs: strings(p.addDirs),
      ...(b ? { bypass: { optIn: b.optIn === true, flag: b.flag === true } } : {}),
      ...(typeof p.perTaskStopAffordance === 'boolean' ? { perTaskStop: p.perTaskStopAffordance } : {}),
      ...(typeof p.checklist === 'boolean' ? { checklist: p.checklist } : {}),
    };
  },
  processExited: ({ p, base }) => ({
    ...base,
    type: 'processExited',
    exitCode: num(p.exitCode),
    stopRequested: p.stopRequested === true,
    idleExit: p.idleExit === true,
    error: str(p.error),
    refused: str(p.refused),
    appExit: p.appExit === true,
  }),
  apiRetry: ({ p, base }) => ({
    ...base,
    type: 'apiRetry',
    attempt: num(p.attempt),
    maxRetries: num(p.maxRetries),
    retryDelayMs: num(p.retryDelayMs),
  }),
  replayDone: ({ p, base }) => ({
    ...base,
    type: 'replayDone',
    lastSeq: num(p.lastSeq) ?? 0,
    running: p.running === true,
    options: optionsOf(p.options),
    ...(typeof p.bypassOptIn === 'boolean' ? { bypassOptIn: p.bypassOptIn } : {}),
  }),
};
