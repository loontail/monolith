// What the actions of keys/actions.ts do (docs/design/redesign/shell.md 2.14). The chat's own
// (Send, New line, Allow once, Deny, Stop) are the chat area's, Save is the editor's.

import { tabNumber, type ActionId } from '$lib/keys/actions';
import { api, type ProjectItem } from '$lib/ipc/client';
import type { TabTarget } from '$lib/layout/strip';
import { app, attention, browser, layout, notices, projects, ui, worktrees } from '$lib/stores';
import { openAt } from '$lib/workspace/goto';
import { nameOf, openTarget } from '$lib/workspace/open';
import { viewerOf } from '$lib/workspace/preview';
import { rememberFile } from '$lib/workspace/quickOpen';
import { focusPanelButton } from './panel';

/**
 * Git of the project in view; else the + menu at Git, where the user picks a project, or sees that
 * the projects are still read, could not be read, or that there is none yet.
 */
export function openGit(open: (projectId: string) => void = (id) => layout.openGit(id)): void {
  const id = layout.projectId ?? (app.projects.length === 1 ? app.projects[0]?.id : undefined);
  if (id) open(id);
  else ui.openPlus('git');
}

/** Find a file of the project in view: the + menu at File, which asks for the project without one. */
export function findFile(query = ''): void {
  ui.openPlus('file', layout.projectId, query);
}

/** The focus is in what `selector` matches. */
const focusIn = (selector: string): boolean => globalThis.document?.activeElement?.closest(selector) != null;

/** Hides or shows the side bar; the focus in it goes to the title bar's toggle, which stays. */
export function toggleSideBar(): void {
  if (layout.sideBar && focusIn('[data-side-bar]'))
    document.querySelector<HTMLElement>('[data-side-toggle]')?.focus({ preventScroll: true });
  layout.setSideBar(!layout.sideBar);
}

/**
 * Closes or reopens the last panel. The focus in it, or on one of the four buttons (which change
 * their place with it), goes to that panel's button where it stands now.
 */
function toggleRightSide(): void {
  const follows = focusIn('[data-panel], [data-panel-button]');
  layout.toggleLastPanel();
  if (follows) void focusPanelButton(layout.lastPanel);
}

/** The folder of the open chat's worktree, when the chat runs in one of this project's. */
export function worktreeOf(projectId: string | null): string | null {
  const chat = layout.chatId ? app.chat(layout.chatId) : undefined;
  if (!chat?.session.worktreeId || chat.session.projectId !== projectId) return null;
  return worktrees.get(chat.session.worktreeId)?.path ?? null;
}

/**
 * A file that was found and picked: text opens as a kept tab, at `line` when it is given, other
 * kinds in their viewer, an HTML file as a page, offline. Returns the tab that shows it now; null
 * for a page, which the browser opens later, and for a tab in the background.
 */
export function openFound(
  projectId: string,
  target: TabTarget,
  line: number | null,
  background = false,
): string | null {
  rememberFile(projectId, { base: target.base, path: target.path });
  const name = nameOf(target);
  if (line === null && viewerOf(name, null) === 'html') {
    browser.openFile(target, name);
    return null;
  }
  if (background) {
    openTarget(target, null, { keep: true, background: true, line });
    return null;
  }
  // It activates the tab before it waits for anything.
  void openAt(target, line, true);
  return layout.active.id;
}

/** The folder picker; the new project opens expanded, and New chat on screen takes it. */
export async function addProject(): Promise<ProjectItem | null> {
  const added = await projects.addFromPicker();
  if (!added) return null;
  if (!ui.expanded.has(added.id)) ui.toggleExpanded(added.id);
  if (layout.active.kind === 'new') ui.composerProjectId = added.id;
  return added;
}

/** The folder of the app's log files, in Explorer. */
export async function openLogs(): Promise<void> {
  try {
    const result = await api.openLogsFolder();
    if (result.status === 'error') notices.push('error', result.error.message);
  } catch (e) {
    notices.push('error', e instanceof Error ? e.message : String(e));
  }
}

const RUN: Readonly<Partial<Record<ActionId, () => void>>> = {
  newChat: () => {
    ui.closeSearch();
    ui.newChat();
  },
  search: () => ui.toggleSearch(),
  commands: () => {
    if (ui.search.open && ui.searchScope === 'commands') ui.closeSearch();
    else ui.openSearch('>');
  },
  leftSide: toggleSideBar,
  rightSide: toggleRightSide,
  terminal: () => layout.toggleTerminal(),
  git: () => openGit((id) => layout.toggleGit(id)),
  browser: () => layout.toggleBrowser(() => browser.newTab()),
  findFile: () => findFile(),
  nextNeedsYou: () => attention.openNext(),
  settings: () => ui.openSettings(),
  findInFiles: () => layout.openPanel('files', { find: '' }),
  filesPanel: () => layout.openPanel('files', { list: 'tree' }),
  closeTab: () => {
    if (layout.closable(layout.active.id)) layout.close(layout.active.id);
  },
  reopenTab: () => layout.reopen(),
  nextRecent: () => layout.cycle(1, 'recent'),
  prevRecent: () => layout.cycle(-1, 'recent'),
  nextTab: () => layout.cycle(1, 'strip'),
  prevTab: () => layout.cycle(-1, 'strip'),
  chatTab: () => layout.goTo(1),
};

/** Runs an action of the window; false for one that another area handles. */
export function runAction(id: ActionId): boolean {
  const n = tabNumber(id);
  if (n !== null) {
    layout.goTo(n);
    return true;
  }
  const run = RUN[id];
  run?.();
  return run !== undefined;
}
