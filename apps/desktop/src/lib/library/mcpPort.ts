// MCP servers and registries as the library's UI sees them (W4-07; docs/design/extensions.md
// "MCP servers and registries"). The desktop IPC implements it; `notConnectedMcp` answers
// everything with `unavailable`; debug builds swap in the dev mocks (`useMcpPort`).
//
// C4 and C12: `registries`, `plan` and `removePlan` start no process and contact nothing.
// `search` is the only call that reaches a registry, and every call but those three is made
// only from a click (a trusted UI event; mcp.svelte.ts).

import { Channel } from '@tauri-apps/api/core';
import { commands } from '$lib/ipc/bindings';
import type {
  McpAddRequest_Serialize,
  McpBlock,
  McpField,
  McpOutcome_Serialize,
  McpPlan_Serialize,
  McpPlanField,
  McpReconnectView,
  McpRegistry,
  McpRemoval,
  McpServerDef_Serialize,
  McpTransport,
  RegistryEntry_Serialize,
  RegistryInput_Serialize,
  RegistryOption_Serialize,
  RegistryPage_Serialize,
  TerminalEvent_Deserialize,
} from '$lib/ipc/bindings';
import { ChannelTerminal } from '$lib/runtime/ipc';
import type { TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type { CommandError, ProfileId, ProjectId, Result, TerminalEvent } from '$lib/runtime/types';
import type { LibraryScope } from './port';

export type McpAddRequest = McpAddRequest_Serialize;
export type McpServerDef = McpServerDef_Serialize;
export type McpPlan = McpPlan_Serialize;
export type McpOutcome = McpOutcome_Serialize;
export type RegistryEntry = RegistryEntry_Serialize;
export type RegistryOption = RegistryOption_Serialize;
export type RegistryInput = RegistryInput_Serialize;
export type RegistryPage = RegistryPage_Serialize;
export type { McpBlock, McpField, McpPlanField, McpReconnectView, McpRegistry, McpRemoval, McpTransport };

/** Which server to sign in to. */
export interface McpSignInTarget {
  server: string;
  scope: LibraryScope;
  projectId: ProjectId | null;
}

/** What a sign-in from the library reports. */
export type McpLoginEvent =
  { type: 'exited'; exitCode: number | null } | { type: 'reconnected'; reconnected: number; failed: number };

export interface McpPort {
  readonly available: boolean;
  /** -> `registries_list`: which registries are on; contacts nothing. */
  registries(): Promise<Result<McpRegistry[]>>;
  /** -> `registry_set`: the opt-in switch; contacts nothing. */
  setRegistry(id: string, on: boolean): Promise<Result<McpRegistry[]>>;
  /** -> `registry_add`: the user's own registry, off; contacts nothing. */
  addRegistry(name: string, url: string): Promise<Result<McpRegistry[]>>;
  /** -> `registry_remove`. */
  removeRegistry(id: string): Promise<Result<McpRegistry[]>>;
  /** -> `registry_search`: one request to a registry that is on (or its cached answer). */
  search(id: string, query: string, cursor: string | null, refresh: boolean): Promise<Result<RegistryPage>>;
  /** -> `library_mcp_plan`: exactly what adding would run; no process. */
  plan(profileId: ProfileId, projectId: ProjectId | null, request: McpAddRequest): Promise<Result<McpPlan>>;
  /** -> `library_mcp_add`: one CLI command; a click only. */
  add(
    profileId: ProfileId,
    projectId: ProjectId | null,
    request: McpAddRequest,
    share: boolean,
    ownSetupConfirmed: boolean,
  ): Promise<Result<McpOutcome>>;
  /** -> `library_mcp_remove_plan`: exactly what removing would run; no process. */
  removePlan(
    profileId: ProfileId,
    projectId: ProjectId | null,
    removal: McpRemoval,
  ): Promise<Result<McpPlan>>;
  /** -> `library_mcp_remove`: sign out (when ticked), then remove; a click only. */
  remove(
    profileId: ProfileId,
    projectId: ProjectId | null,
    removal: McpRemoval,
    share: boolean,
    ownSetupConfirmed: boolean,
  ): Promise<Result<McpOutcome>>;
  /** -> `library_mcp_reconnect`: in open chats; a click only. */
  reconnect(profileId: ProfileId, server: string): Promise<Result<McpReconnectView>>;
  /** -> `library_mcp_sign_in(…, browser)`: `claude mcp login <server>`; a click only. */
  signIn(
    profileId: ProfileId,
    target: McpSignInTarget,
    ownSetupConfirmed: boolean,
    onEvent: (event: McpLoginEvent) => void,
  ): Promise<Result<{ cancel: () => void }>>;
  /** The fallback: the same sign-in in an embedded console. */
  signInConsole(
    profileId: ProfileId,
    target: McpSignInTarget,
    ownSetupConfirmed: boolean,
    size: TerminalSize,
  ): Promise<Result<TerminalSource>>;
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

/** A sign-in terminal's events as the dialog needs them. */
export function mcpLoginEventOf(event: TerminalEvent): McpLoginEvent | null {
  if (event.type === 'exited') return { type: 'exited', exitCode: event.exitCode ?? null };
  if (event.type === 'mcpChatsReconnected')
    return { type: 'reconnected', reconnected: event.reconnected, failed: event.failed };
  return null;
}

const loginRequest = (
  target: McpSignInTarget,
  ownSetupConfirmed: boolean,
  mode: 'browser' | 'console',
  size: TerminalSize,
) => ({ ...target, ownSetupConfirmed, mode, cols: size.cols, rows: size.rows });

export const ipcMcpPort: McpPort = {
  available: true,
  registries: () => run(() => commands.registriesList()),
  setRegistry: (id, on) => run(() => commands.registrySet(id, on)),
  addRegistry: (name, url) => run(() => commands.registryAdd(name, url)),
  removeRegistry: (id) => run(() => commands.registryRemove(id)),
  search: (id, query, cursor, refresh) => run(() => commands.registrySearch(id, query, cursor, refresh)),
  plan: (p, project, request) => run(() => commands.libraryMcpPlan(p, project, request)),
  add: (p, project, request, share, own) =>
    run(() => commands.libraryMcpAdd(p, project, request, share, own)),
  removePlan: (p, project, removal) => run(() => commands.libraryMcpRemovePlan(p, project, removal)),
  remove: (p, project, removal, share, own) =>
    run(() => commands.libraryMcpRemove(p, project, removal, share, own)),
  reconnect: (p, server) => run(() => commands.libraryMcpReconnect(p, server)),
  signIn: async (p, target, own, onEvent) => {
    // A browser sign-in: no output is read (it is drained and dropped by the runtime).
    const output = new Channel<ArrayBuffer>();
    const events = new Channel<TerminalEvent_Deserialize>();
    events.onmessage = (raw) => {
      const event = mcpLoginEventOf(raw as TerminalEvent);
      if (event) onEvent(event);
    };
    const request = loginRequest(target, own, 'browser', { cols: 80, rows: 24 });
    const result = await run(() => commands.libraryMcpSignIn(p, request, output, events));
    if (result.status === 'error') return result;
    const id = result.data;
    return { status: 'ok', data: { cancel: () => void run(() => commands.terminalClose(id)) } };
  },
  signInConsole: async (p, target, own, size) => {
    const terminal = new ChannelTerminal(false);
    const request = loginRequest(target, own, 'console', size);
    const result = await run(() => commands.libraryMcpSignIn(p, request, terminal.output, terminal.events));
    if (result.status === 'error') return result;
    return { status: 'ok', data: terminal.ready(result.data) };
  },
};

export const MCP_NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The extension library is not part of this build.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: MCP_NOT_CONNECTED });

export const notConnectedMcp: McpPort = {
  available: false,
  registries: refuse,
  setRegistry: refuse,
  addRegistry: refuse,
  removeRegistry: refuse,
  search: refuse,
  plan: refuse,
  add: refuse,
  removePlan: refuse,
  remove: refuse,
  reconnect: refuse,
  signIn: refuse,
  signInConsole: refuse,
};

let current: McpPort = ipcMcpPort;

/** The port in use now (the store reads it on every call). */
export function mcpPort(): McpPort {
  return current;
}

/** Replaces the port; only the dev mocks and tests call this. */
export function useMcpPort(next: McpPort): void {
  current = next;
}
