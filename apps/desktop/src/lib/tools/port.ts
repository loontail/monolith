// Settings, Tools as the UI sees the core (docs/design/redesign/context-tools.md 2.7, 2.8, 6.11): the
// rows and their changes, and the CLI's own commands behind them (plugin lists, plans and runs,
// options, "Check", MCP plans, registries, sign-in). The desktop IPC implements it;
// `notConnectedTools` answers everything with `unavailable` (tests, a page outside the app); debug
// builds swap in the dev mocks (`useToolsPort`).
//
// `open`, `hookRead`, `serverRead`, `preview`, `plan`, `removePlan` and `registries` start no
// process and reach nothing. Every other call changes something or runs the CLI, so the stores make
// it only from a click (a trusted UI event).

import { Channel } from '@tauri-apps/api/core';
import { commands, events } from '$lib/ipc/bindings';
import type {
  CatalogEntry_Serialize,
  HookDraft_Serialize,
  LibraryAction_Serialize,
  LibraryLists_Serialize,
  LibraryMarketplace_Serialize,
  LibraryOutcome_Serialize,
  LibraryPreview_Serialize,
  LibraryScope,
  MarketplaceTier,
  McpAddRequest_Serialize,
  McpBlock,
  McpField,
  McpOutcome_Serialize,
  McpPlan_Serialize,
  McpPlanField,
  McpProbeView,
  McpRegistry,
  McpRemoval,
  McpServerDef_Serialize,
  McpTransport,
  OptionsSaved_Serialize,
  PluginOption_Serialize,
  PluginOptions_Serialize,
  RegistryEntry_Serialize,
  RegistryInput_Serialize,
  RegistryOption_Serialize,
  RegistryPage_Serialize,
  ServerDraft_Serialize,
  ShownCommand_Serialize,
  SkillMade_Serialize,
  TerminalEvent_Deserialize,
  ToolRow_Serialize,
  ToolsView_Serialize,
} from '$lib/ipc/bindings';
import { ChannelTerminal } from '$lib/runtime/ipc';
import type { TerminalSize, TerminalSource } from '$lib/runtime/ports';
import type {
  CommandError,
  ProfileId,
  ProjectId,
  Result,
  SettingsPlace,
  ShownFile,
  TerminalEvent,
} from '$lib/runtime/types';

export type ToolsView = ToolsView_Serialize;
export type ToolRow = ToolRow_Serialize;
export type HookDraft = HookDraft_Serialize;
export type ServerDraft = ServerDraft_Serialize;
export type SkillMade = SkillMade_Serialize;
export type LibraryAction = LibraryAction_Serialize;
export type LibraryLists = LibraryLists_Serialize;
export type LibraryPreview = LibraryPreview_Serialize;
export type LibraryOutcome = LibraryOutcome_Serialize;
export type CatalogEntry = CatalogEntry_Serialize;
export type LibraryMarketplace = LibraryMarketplace_Serialize;
export type ShownCommand = ShownCommand_Serialize;
export type PluginOptions = PluginOptions_Serialize;
export type PluginOption = PluginOption_Serialize;
export type OptionsSaved = OptionsSaved_Serialize;
export type McpAddRequest = McpAddRequest_Serialize;
export type McpServerDef = McpServerDef_Serialize;
export type McpPlan = McpPlan_Serialize;
export type McpOutcome = McpOutcome_Serialize;
export type RegistryEntry = RegistryEntry_Serialize;
export type RegistryOption = RegistryOption_Serialize;
export type RegistryInput = RegistryInput_Serialize;
export type RegistryPage = RegistryPage_Serialize;
export type {
  LibraryScope,
  MarketplaceTier,
  McpBlock,
  McpField,
  McpPlanField,
  McpProbeView,
  McpRegistry,
  McpRemoval,
  McpTransport,
  ShownFile,
};
export type {
  HookFacts,
  HookKind,
  ServerKind,
  ToolGroup,
  ToolLock,
  ToolMenu,
  ToolScope,
  ToolScopeKind,
} from '$lib/ipc/bindings';

/** Which server a sign-in is for. */
export interface SignInTarget {
  server: string;
  scope: LibraryScope;
  projectId: ProjectId | null;
}

/** What a sign-in reports. */
export type SignInEvent =
  { type: 'exited'; exitCode: number | null } | { type: 'reconnected'; reconnected: number; failed: number };

export interface ToolsPort {
  readonly available: boolean;
  /** -> `tools_open`: the rows, read from files; no process. */
  open(profileId: ProfileId): Promise<Result<ToolsView>>;
  /** -> `tools_set`: a row's switch; the rows read again. */
  set(
    profileId: ProfileId,
    rowId: string,
    on: boolean,
    etag: string | null,
    ownSetupConfirmed: boolean,
  ): Promise<Result<ToolsView>>;
  /** -> `tools_remove`: a skill or a hook. */
  remove(
    profileId: ProfileId,
    rowId: string,
    etag: string | null,
    ownSetupConfirmed: boolean,
  ): Promise<Result<ToolsView>>;
  /** -> `tools_hook_read`: a command hook's form. */
  hookRead(profileId: ProfileId, rowId: string): Promise<Result<HookDraft>>;
  /** -> `tools_hook_save`: a new hook (`rowId` null) or an edited one. */
  hookSave(
    profileId: ProfileId,
    rowId: string | null,
    etag: string | null,
    draft: HookDraft,
    ownSetupConfirmed: boolean,
  ): Promise<Result<ToolsView>>;
  /** -> `tools_skill_create`. */
  skillCreate(
    profileId: ProfileId,
    projectId: ProjectId | null,
    name: string,
    description: string,
    ownSetupConfirmed: boolean,
  ): Promise<Result<SkillMade>>;
  /** -> `tools_skill_import`: the folder picker, then the copy; null when the user cancelled. */
  skillImport(
    profileId: ProfileId,
    projectId: ProjectId | null,
    ownSetupConfirmed: boolean,
  ): Promise<Result<ToolsView | null>>;
  /** -> `tools_open_file`: where a skill's or a hook's file opens; null: shown in Explorer. */
  openFile(profileId: ProfileId, rowId: string): Promise<Result<ShownFile | null>>;
  /** -> `tools_server_read`: what is known of a server, for its Edit. */
  serverRead(profileId: ProfileId, rowId: string): Promise<Result<ServerDraft>>;
  /** -> `tools_show_file`: a settings file that cannot be read; null: shown in Explorer. */
  showFile(profileId: ProfileId, file: SettingsPlace): Promise<Result<ShownFile | null>>;
  /**
   * `tools-changed`: Monolith changed a settings file of an account (here or on another page), of
   * one project when `projectId` is set.
   */
  onChanged(handler: (profileId: ProfileId, projectId: ProjectId | null) => void): () => void;

  /** -> `library_lists`: the CLI's plugin lists. */
  lists(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<LibraryLists>>;
  /** -> `library_preview`: exactly what a click would run; no process. */
  preview(
    profileId: ProfileId,
    projectId: ProjectId | null,
    action: LibraryAction,
  ): Promise<Result<LibraryPreview>>;
  /** -> `library_run`: one change, one CLI command. */
  run(
    profileId: ProfileId,
    projectId: ProjectId | null,
    action: LibraryAction,
    share: boolean,
    ownSetupConfirmed: boolean,
  ): Promise<Result<LibraryOutcome>>;
  /** -> `library_options`: a plugin's options. */
  options(profileId: ProfileId, projectId: ProjectId | null, id: string): Promise<Result<PluginOptions>>;
  /** -> `library_options_save`: values go to the CLI on stdin. */
  saveOptions(
    profileId: ProfileId,
    projectId: ProjectId | null,
    id: string,
    values: Record<string, string>,
    ownSetupConfirmed: boolean,
  ): Promise<Result<OptionsSaved>>;
  /** -> `library_mcp_probe`: "Check" starts Claude Code without a message. */
  probe(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<McpProbeView>>;

  /** -> `registries_list`: which registries are on; contacts nothing. */
  registries(): Promise<Result<McpRegistry[]>>;
  /** -> `registry_set`: the opt-in switch; contacts nothing. */
  setRegistry(id: string, on: boolean): Promise<Result<McpRegistry[]>>;
  /** -> `registry_add`: the user's own registry, off. */
  addRegistry(name: string, url: string): Promise<Result<McpRegistry[]>>;
  /** -> `registry_remove`. */
  removeRegistry(id: string): Promise<Result<McpRegistry[]>>;
  /** -> `registry_search`: one request to a registry that is on (or its cached answer). */
  search(id: string, query: string, cursor: string | null, refresh: boolean): Promise<Result<RegistryPage>>;
  /** -> `library_mcp_plan`: exactly what adding would run; no process. */
  plan(profileId: ProfileId, projectId: ProjectId | null, request: McpAddRequest): Promise<Result<McpPlan>>;
  /** -> `library_mcp_add`. */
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
  /** -> `library_mcp_remove`. */
  removeServer(
    profileId: ProfileId,
    projectId: ProjectId | null,
    removal: McpRemoval,
    share: boolean,
    ownSetupConfirmed: boolean,
  ): Promise<Result<McpOutcome>>;
  /** -> `library_mcp_sign_in(…, browser)`: `claude mcp login <server>`. */
  signIn(
    profileId: ProfileId,
    target: SignInTarget,
    ownSetupConfirmed: boolean,
    onEvent: (event: SignInEvent) => void,
  ): Promise<Result<{ cancel: () => void }>>;
  /** The fallback: the same sign-in in an embedded console. */
  signInConsole(
    profileId: ProfileId,
    target: SignInTarget,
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
export function signInEventOf(event: TerminalEvent): SignInEvent | null {
  if (event.type === 'exited') return { type: 'exited', exitCode: event.exitCode ?? null };
  if (event.type === 'mcpChatsReconnected')
    return { type: 'reconnected', reconnected: event.reconnected, failed: event.failed };
  return null;
}

const signInRequest = (
  target: SignInTarget,
  own: boolean,
  mode: 'browser' | 'console',
  size: TerminalSize,
) => ({
  ...target,
  ownSetupConfirmed: own,
  mode,
  cols: size.cols,
  rows: size.rows,
});

export const ipcToolsPort: ToolsPort = {
  available: true,
  open: (p) => run(() => commands.toolsOpen(p)),
  set: (p, row, on, etag, own) => run(() => commands.toolsSet(p, row, on, etag, own)),
  remove: (p, row, etag, own) => run(() => commands.toolsRemove(p, row, etag, own)),
  hookRead: (p, row) => run(() => commands.toolsHookRead(p, row)),
  hookSave: (p, row, etag, draft, own) => run(() => commands.toolsHookSave(p, row, etag, draft, own)),
  skillCreate: (p, project, name, description, own) =>
    run(() => commands.toolsSkillCreate(p, project, name, description, own)),
  skillImport: (p, project, own) => run(() => commands.toolsSkillImport(p, project, own)),
  openFile: (p, row) => run(() => commands.toolsOpenFile(p, row)),
  serverRead: (p, row) => run(() => commands.toolsServerRead(p, row)),
  showFile: (p, file) => run(() => commands.toolsShowFile(p, file)),
  onChanged: (handler) => {
    let stop: (() => void) | null = null;
    let gone = false;
    void events.toolsChanged
      .listen((event) => handler(event.payload.profileId, event.payload.projectId ?? null))
      .then((unlisten) => {
        if (gone) unlisten();
        else stop = unlisten;
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  },
  lists: (p, project) => run(() => commands.libraryLists(p, project)),
  preview: (p, project, action) => run(() => commands.libraryPreview(p, project, action)),
  run: (p, project, action, share, own) => run(() => commands.libraryRun(p, project, action, share, own)),
  options: (p, project, id) => run(() => commands.libraryOptions(p, project, id)),
  saveOptions: (p, project, id, values, own) =>
    run(() => commands.libraryOptionsSave(p, project, id, values, own)),
  probe: (p, project) => run(() => commands.libraryMcpProbe(p, project)),
  registries: () => run(() => commands.registriesList()),
  setRegistry: (id, on) => run(() => commands.registrySet(id, on)),
  addRegistry: (name, url) => run(() => commands.registryAdd(name, url)),
  removeRegistry: (id) => run(() => commands.registryRemove(id)),
  search: (id, query, cursor, refresh) => run(() => commands.registrySearch(id, query, cursor, refresh)),
  plan: (p, project, request) => run(() => commands.libraryMcpPlan(p, project, request)),
  add: (p, project, request, share, own) =>
    run(() => commands.libraryMcpAdd(p, project, request, share, own)),
  removePlan: (p, project, removal) => run(() => commands.libraryMcpRemovePlan(p, project, removal)),
  removeServer: (p, project, removal, share, own) =>
    run(() => commands.libraryMcpRemove(p, project, removal, share, own)),
  signIn: async (p, target, own, onEvent) => {
    // A browser sign-in: no output is read (the runtime drains and drops it).
    const output = new Channel<ArrayBuffer>();
    const channel = new Channel<TerminalEvent_Deserialize>();
    channel.onmessage = (raw) => {
      const event = signInEventOf(raw as TerminalEvent);
      if (event) onEvent(event);
    };
    const request = signInRequest(target, own, 'browser', { cols: 80, rows: 24 });
    const result = await run(() => commands.libraryMcpSignIn(p, request, output, channel));
    if (result.status === 'error') return result;
    const id = result.data;
    return { status: 'ok', data: { cancel: () => void run(() => commands.terminalClose(id)) } };
  },
  signInConsole: async (p, target, own, size) => {
    const terminal = new ChannelTerminal(false);
    const request = signInRequest(target, own, 'console', size);
    const result = await run(() => commands.libraryMcpSignIn(p, request, terminal.output, terminal.events));
    if (result.status === 'error') return result;
    return { status: 'ok', data: terminal.ready(result.data) };
  },
};

export const TOOLS_NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'Settings, Tools is not part of this build.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: TOOLS_NOT_CONNECTED });

export const notConnectedTools: ToolsPort = {
  available: false,
  open: refuse,
  set: refuse,
  remove: refuse,
  hookRead: refuse,
  hookSave: refuse,
  skillCreate: refuse,
  skillImport: refuse,
  openFile: refuse,
  serverRead: refuse,
  showFile: refuse,
  onChanged: () => () => {},
  lists: refuse,
  preview: refuse,
  run: refuse,
  options: refuse,
  saveOptions: refuse,
  probe: refuse,
  registries: refuse,
  setRegistry: refuse,
  addRegistry: refuse,
  removeRegistry: refuse,
  search: refuse,
  plan: refuse,
  add: refuse,
  removePlan: refuse,
  removeServer: refuse,
  signIn: refuse,
  signInConsole: refuse,
};

let current: ToolsPort = ipcToolsPort;

/** The port in use now (the stores read it on every call). */
export function toolsPort(): ToolsPort {
  return current;
}

/** Replaces the port; only the dev mocks and tests call this. */
export function useToolsPort(next: ToolsPort): void {
  current = next;
}
