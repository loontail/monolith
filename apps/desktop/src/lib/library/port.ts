// The extension library as the UI sees it (W4-06; docs/design/extensions.md "Library"). The
// desktop IPC implements it; `notConnectedLibrary` answers everything with `unavailable`
// (tests, a page outside the app); debug builds swap in the dev mocks (`useLibraryPort`).
//
// C4 and C12: `open`, `preview` and `dismissOfficial` start no process. Every other call runs
// the CLI, so the store makes it only from a click (a trusted UI event, store.svelte.ts).

import { commands } from '$lib/ipc/bindings';
import type {
  CatalogEntry_Serialize,
  ExtensionFile_Serialize,
  HookGroup_Serialize,
  LibraryAction_Serialize,
  LibraryFiles_Serialize,
  LibraryLists_Serialize,
  LibraryMarketplace_Serialize,
  LibraryOpenView_Serialize,
  LibraryOutcome_Serialize,
  LibraryPlugin_Serialize,
  LibraryPreview_Serialize,
  LibraryReloadView,
  LibraryScope,
  MarketplaceTier,
  McpListView,
  McpProbeView,
  OptionsSaved_Serialize,
  PluginOption_Serialize,
  PluginOptions_Serialize,
  SettingSwitch_Serialize,
  ShownCommand_Serialize,
} from '$lib/ipc/bindings';
import type { CommandError, ProfileId, ProjectId, Result } from '$lib/runtime/types';

export type LibraryAction = LibraryAction_Serialize;
export type LibraryOpen = LibraryOpenView_Serialize;
export type LibraryFiles = LibraryFiles_Serialize;
export type ExtensionFile = ExtensionFile_Serialize;
export type HookGroup = HookGroup_Serialize;
export type SettingSwitch = SettingSwitch_Serialize;
export type LibraryLists = LibraryLists_Serialize;
export type LibraryPlugin = LibraryPlugin_Serialize;
export type CatalogEntry = CatalogEntry_Serialize;
export type LibraryMarketplace = LibraryMarketplace_Serialize;
export type LibraryOutcome = LibraryOutcome_Serialize;
export type LibraryPreview = LibraryPreview_Serialize;
export type ShownCommand = ShownCommand_Serialize;
export type PluginOption = PluginOption_Serialize;
export type PluginOptions = PluginOptions_Serialize;
export type OptionsSaved = OptionsSaved_Serialize;
export type { LibraryReloadView, LibraryScope, MarketplaceTier, McpListView, McpProbeView };

export interface LibraryPort {
  readonly available: boolean;
  /** -> `library_open`: folders and settings keys from disk; no process. */
  open(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<LibraryOpen>>;
  /** -> `library_lists`: the CLI's lists; a click only. */
  lists(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<LibraryLists>>;
  /** -> `library_preview`: exactly what a click would run; no process. */
  preview(
    profileId: ProfileId,
    projectId: ProjectId | null,
    action: LibraryAction,
  ): Promise<Result<LibraryPreview>>;
  /** -> `library_run`: one change, one CLI command; a click only. */
  run(
    profileId: ProfileId,
    projectId: ProjectId | null,
    action: LibraryAction,
    share: boolean,
    ownSetupConfirmed: boolean,
  ): Promise<Result<LibraryOutcome>>;
  /** -> `library_options`: a plugin's options; a click only. */
  options(profileId: ProfileId, projectId: ProjectId | null, id: string): Promise<Result<PluginOptions>>;
  /** -> `library_options_save`: values go to the CLI on stdin; a click only. */
  saveOptions(
    profileId: ProfileId,
    projectId: ProjectId | null,
    id: string,
    values: Record<string, string>,
    ownSetupConfirmed: boolean,
  ): Promise<Result<OptionsSaved>>;
  /** -> `library_official_dismiss`: "Not now", once per account. */
  dismissOfficial(profileId: ProfileId): Promise<Result<null>>;
  /** -> `library_reload_chats`: a click only. */
  reloadChats(profileId: ProfileId): Promise<Result<LibraryReloadView>>;
  /** -> `library_mcp_list`: the CLI's text, never kept; a click only. */
  mcpList(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<McpListView>>;
  /** -> `library_mcp_probe`: starts Claude Code without a message; a click only. */
  mcpProbe(profileId: ProfileId, projectId: ProjectId | null): Promise<Result<McpProbeView>>;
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

export const ipcLibraryPort: LibraryPort = {
  available: true,
  open: (p, project) => run(() => commands.libraryOpen(p, project)),
  lists: (p, project) => run(() => commands.libraryLists(p, project)),
  preview: (p, project, action) => run(() => commands.libraryPreview(p, project, action)),
  run: (p, project, action, share, own) => run(() => commands.libraryRun(p, project, action, share, own)),
  options: (p, project, id) => run(() => commands.libraryOptions(p, project, id)),
  saveOptions: (p, project, id, values, own) =>
    run(() => commands.libraryOptionsSave(p, project, id, values, own)),
  dismissOfficial: (p) => run(() => commands.libraryOfficialDismiss(p)),
  reloadChats: (p) => run(() => commands.libraryReloadChats(p)),
  mcpList: (p, project) => run(() => commands.libraryMcpList(p, project)),
  mcpProbe: (p, project) => run(() => commands.libraryMcpProbe(p, project)),
};

export const LIBRARY_NOT_CONNECTED: CommandError = {
  kind: 'unavailable',
  code: 'runtimeMissing',
  message: 'The extension library is not part of this build.',
};

const refuse = async (): Promise<Result<never>> => ({ status: 'error', error: LIBRARY_NOT_CONNECTED });

export const notConnectedLibrary: LibraryPort = {
  available: false,
  open: refuse,
  lists: refuse,
  preview: refuse,
  run: refuse,
  options: refuse,
  saveOptions: refuse,
  dismissOfficial: refuse,
  reloadChats: refuse,
  mcpList: refuse,
  mcpProbe: refuse,
};

let current: LibraryPort = ipcLibraryPort;

/** The port in use now (the store reads it on every call). */
export function libraryPort(): LibraryPort {
  return current;
}

/** Replaces the port; only the dev mocks call this, before the stores load. */
export function useLibraryPort(next: LibraryPort): void {
  current = next;
}
