// DEV ONLY. The areas of the dev mocks (registry.ts, W2-00b): a new area is one import and
// one line in MOCK_AREAS. Order matters where areas answer the same question: the first
// refusal of a start or send wins (session before trust).

import { accounts } from './accounts';
import { activity } from './activity';
import { app } from './app';
import { attachments } from './attachments';
import { attention } from './attention';
import { branch } from './branch';
import { browserMocks } from './browser';
import { bypass } from './bypass';
import { cards } from './cards';
import { lifecycle } from './lifecycle';
import { lifetime } from './lifetime';
import { chat } from './chat';
import { composer } from './composer';
import { extensions } from './extensions';
import { fileGit } from './fileGit';
import { git } from './git';
import { gitProfilesMocks } from './gitProfiles';
import { library } from './library';
import { lsp } from './lsp';
import { mcpLibrary } from './mcpLibrary';
import { notices } from './notices';
import { policy } from './policy';
import { previews } from './previews';
import { reference } from './reference';
import type { MockArea } from './registry';
import { rows } from './rows';
import { rules } from './rules';
import { running } from './running';
import { projects } from './projects';
import { search } from './search';
import { session } from './session';
import { settings } from './settings';
import { sidebar } from './sidebar';
import { states } from './states';
import { terminal } from './terminal';
import { trust } from './trust';
import { usage } from './usage';
import { workspace } from './workspace';
import { worktrees } from './worktrees';
import { worktreeSetup } from './worktreeSetup';

export const MOCK_AREAS: Readonly<Record<string, MockArea>> = {
  // First: with `ref` the other areas add to its projects and chats.
  reference,
  app,
  accounts,
  sidebar,
  session,
  composer,
  chat,
  attachments,
  activity,
  notices,
  rows,
  cards,
  trust,
  // After trust: what a project's page says of it.
  projects,
  settings,
  policy,
  terminal,
  // After trust: a worktree's own folder is trusted apart from its project.
  worktrees,
  // What a project gives its new worktrees: the files they copy, the command they run.
  worktreeSetup,
  // After worktrees: its seeded bypass chat is the worktree chat.
  bypass,
  // After chat: it adds to m1's seeded history.
  usage,
  // After chat: it adds m1's extension lists and MCP servers (W3-02a).
  extensions,
  // W3-08: archived chats, a goal, a queued message; Take back and Send now.
  lifecycle,
  // What was written in the chats, for Search.
  search,
  // Settings, Permissions: the rules of the settings files.
  rules,
  // W3-13 phase B: the projects' folders for Files, file tabs and path links.
  workspace,
  // Git of the picture's first project (its own port, $lib/git/api).
  git,
  // The Git profiles of the pictures (their own port, $lib/git-profiles/port); after git: a pick
  // changes its repositories.
  gitProfiles: gitProfilesMocks,
  // After git: where a file is in those repositories, and one file's changes and authors.
  fileGit,
  // W3-06b: rich tool cards and links; after chat (it adds to m1's seeded history).
  previews,
  // W3-12: Branch chat and the lineage view; after the areas that seed m1's history.
  branch,
  // The languages and their servers (their own port, $lib/lsp/port).
  lsp,
  // W4-06: the extension library of an account (its own port, $lib/library/port).
  library,
  // W4-07: its MCP servers and registries (their own port, $lib/library/mcpPort).
  mcpLibrary,
  // W4-08b: the browser pane (its own port, $lib/browser/port).
  browser: browserMocks,
  // W3-01b: background work in a chat of the second project (its Stop goes through activity).
  running,
  // W3-11: notifications and the taskbar count (no Windows here).
  attention,
  lifetime,
  // Last: it sets the sidebar's statuses after the other areas recorded their histories.
  states,
};

/** Every flag the mocks understand (unknown ones are ignored), besides those with a value (./index.ts). */
export const FLAGS: readonly string[] = Object.values(MOCK_AREAS).flatMap((a) => Object.keys(a.flags));
