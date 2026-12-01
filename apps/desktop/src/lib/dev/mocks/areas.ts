// DEV ONLY. The areas of the dev mocks (registry.ts): a new area is one import and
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
import { context } from './context';
import { continueIn } from './continue';
import { git } from './git';
import { gitProfilesMocks } from './gitProfiles';
import { lsp } from './lsp';
import { notices } from './notices';
import { policy } from './policy';
import { previews } from './previews';
import { reference } from './reference';
import type { MockArea } from './registry';
import { rows } from './rows';
import { rules } from './rules';
import { tools } from './tools';
import { running } from './running';
import { projects } from './projects';
import { projectMeta } from './projectMeta';
import { search } from './search';
import { session } from './session';
import { settings } from './settings';
import { sidebar } from './sidebar';
import { states } from './states';
import { terminal } from './terminal';
import { trust } from './trust';
import { updates } from './updates';
import { usage } from './usage';
import { workspace } from './workspace';
import { worktrees } from './worktrees';
import { worktreeSetup } from './worktreeSetup';

export const MOCK_AREAS: Readonly<Record<string, MockArea>> = {
  // First: with `ref` the other areas add to its projects and chats.
  reference,
  app,
  accounts,
  // After accounts: Continue in another account, its gate and the hand-off.
  continueIn,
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
  // The side bar's looks, pins and pinned chats of the projects.
  projectMeta,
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
  // After chat: it adds m1's extension lists, MCP servers and hook runs; with `ref`, after
  // reference, the Context panel's parts of its pictures.
  context,
  // Archived chats, a goal, a queued message; Send now, Edit and Remove.
  lifecycle,
  // What was written in the chats, for Search.
  search,
  // Settings, Permissions: the rules of the settings files.
  rules,
  // The projects' folders for Files, file tabs and path links.
  workspace,
  // Git of the picture's first project (its own port, $lib/git/api).
  git,
  // The Git profiles of the pictures (their own port, $lib/git-profiles/port); after git: a pick
  // changes its repositories.
  gitProfiles: gitProfilesMocks,
  // Rich tool cards and links; after chat (it adds to m1's seeded history).
  previews,
  // Branch chat and the lineage view; after the areas that seed m1's history.
  branch,
  // The languages and their servers (their own port, $lib/lsp/port).
  lsp,
  // Settings, Tools: an account's servers, skills, plugins and hooks (its own port, $lib/tools/port).
  tools,
  // The browser pane (its own port, $lib/browser/port).
  browser: browserMocks,
  // Background work in a chat of the second project (its Stop goes through activity).
  running,
  // Notifications and the taskbar count (no Windows here).
  attention,
  lifetime,
  // The app's own update (its own port, $lib/updates/port); its restart asks through lifetime.
  updates,
  // Last: it sets the sidebar's statuses after the other areas recorded their histories.
  states,
};

/** Every flag the mocks understand (unknown ones are ignored), besides those with a value (./index.ts). */
export const FLAGS: readonly string[] = Object.values(MOCK_AREAS).flatMap((a) => Object.keys(a.flags));
