// DEV ONLY (W3-13 phase A2, docs/design/ide-layout.md). The static scenes of the IDE layout
// mock: the tabs in the title bar, the right context panel (a chat section above a project
// section), the bottom panel and the clickable-path demo. Nothing here is functional except
// the path demo's click, which opens a preview tab; the scenes exist to be captured by
// scripts/ui-snapshot.mjs (`ide-*` scenarios) for the user's review.

export type TabKind = 'chat' | 'file' | 'diff' | 'repo';
export type ChatView = 'changes' | 'activity' | 'todos' | 'usage';
export type ProjectView = 'files' | 'git' | 'search';

export interface MockTab {
  id: string;
  kind: TabKind;
  /** The tab's name (a chat tab shows its chat's title instead). */
  title: string;
  /** A faint suffix: what a diff compares, or the repo of a git tab. */
  hint?: string;
  /** The fixture behind a file tab or a repo tab (fixtures.ts). */
  file?: string;
  /** A preview tab (one click on a path): replaced by the next preview, shown in italics. */
  preview?: boolean;
  /** Unsaved edits of the user. */
  dirty?: boolean;
  /** Changed by a chat and not reviewed yet. */
  agent?: boolean;
}

export interface IdeScene {
  /** The title bar's tabs, in order; the chat tab comes first. */
  tabs: MockTab[];
  active: string;
  /** The right context panel: docked, floating over the centre (narrow), or closed. */
  panel: 'closed' | 'docked' | 'overlay';
  /** The panel's chat section: its open view, or null while folded to its header. */
  chatView: ChatView | null;
  /** The panel's project section: its open view, or null while folded. */
  projectView: ProjectView | null;
  /** The chat section's share of the panel's height while both are open. */
  chatShare?: number;
  /** The bottom panel's open tab, or null while it is hidden. */
  bottom: 'terminal' | 'problems' | null;
  /** Tabs that no longer fit and moved into the "+N" menu. */
  overflow?: number;
  /** Paths in the chat are links; a click opens a preview tab (the one live bit). */
  paths?: boolean;
  /** The before/after board of the tab strips (zoomed 2x by the capture). */
  compare?: boolean;
}

export const CHAT: MockTab = { id: 'chat', kind: 'chat', title: '' };
export const SESSION: MockTab = {
  id: 'session',
  kind: 'file',
  title: 'session.rs',
  file: 'session',
  agent: true,
};
export const RESIZE: MockTab = {
  id: 'resize',
  kind: 'file',
  title: 'resize.rs',
  file: 'resize',
  preview: true,
  agent: true,
};
export const LIB_DIFF: MockTab = { id: 'lib-diff', kind: 'diff', title: 'lib.rs', hint: 'diff' };
const REPO_MAIN: MockTab = {
  id: 'repo-main',
  kind: 'repo',
  title: 'Git',
  hint: 'dardanus',
  file: 'dardanus',
};
const REPO_NESTED: MockTab = {
  id: 'repo-nested',
  kind: 'repo',
  title: 'Git',
  hint: 'conpty-sys',
  file: 'conpty-sys',
};

export const SCENES: Readonly<Record<string, IdeScene>> = {
  // 1. Only the chat: its tab in the title bar; no breadcrumb, search box or header row.
  chat: { tabs: [CHAT], active: 'chat', panel: 'closed', chatView: null, projectView: null, bottom: null },
  // 2. File tabs beside the chat; the panel: this chat's Changes above the project's Files.
  files: {
    tabs: [CHAT, SESSION, RESIZE, LIB_DIFF],
    active: 'session',
    panel: 'docked',
    chatView: 'changes',
    projectView: 'files',
    chatShare: 0.3,
    bottom: null,
  },
  // 3. The panel's Git view with two repositories; a change opened as a diff tab.
  git: {
    tabs: [CHAT, LIB_DIFF],
    active: 'lib-diff',
    panel: 'docked',
    chatView: null,
    projectView: 'git',
    bottom: null,
  },
  // 4. Each repository's full git view as its own tab: two repos, two tabs.
  repo: {
    tabs: [CHAT, SESSION, REPO_MAIN, REPO_NESTED],
    active: 'repo-main',
    panel: 'closed',
    chatView: null,
    projectView: null,
    bottom: null,
  },
  // 5. Paths in the chat are links: hover, then a click opens a preview tab.
  path: {
    tabs: [CHAT, LIB_DIFF],
    active: 'chat',
    panel: 'closed',
    chatView: null,
    projectView: null,
    bottom: null,
    paths: true,
  },
  // 6. The bottom panel with a shell terminal, under the centre only.
  terminal: {
    tabs: [CHAT, SESSION, { ...RESIZE, preview: false }],
    active: 'chat',
    panel: 'closed',
    chatView: null,
    projectView: null,
    bottom: 'terminal',
  },
  // 7. Under 1100 px: tabs overflow into "+N", the panel floats over the centre.
  narrow: {
    tabs: [CHAT, { ...SESSION, dirty: true }],
    active: 'chat',
    panel: 'overlay',
    chatView: 'changes',
    projectView: 'files',
    chatShare: 0.42,
    bottom: null,
    overflow: 2,
  },
  // 8. The tab strips before (phase A) and after (A2), for the zoomed capture.
  tabs: {
    tabs: [CHAT, SESSION, RESIZE, LIB_DIFF],
    active: 'session',
    panel: 'closed',
    chatView: null,
    projectView: null,
    bottom: null,
    compare: true,
  },
};

/** The scene on screen (set once from the `ide:<scene>` flag). */
export const ide = $state<{ scene: IdeScene | null }>({ scene: null });

/** The path demo opens a preview tab for a path the chat mentioned (replacing the last preview). */
export function openPath(path: string, line: number | null): void {
  const scene = ide.scene;
  if (!scene) return;
  const name = path.split(/[\\/]/).pop() ?? path;
  const tab: MockTab = {
    id: `path:${path}`,
    kind: 'file',
    title: name,
    file: 'session',
    preview: true,
    agent: true,
  };
  scene.tabs = [...scene.tabs.filter((t) => !t.preview), tab];
  scene.active = tab.id;
  pathLine.line = line;
}

/** The line a path link asked for (the editor marks it), or null. */
export const pathLine = $state<{ line: number | null }>({ line: null });
