// What the actions of keys/actions.ts do. The chat's own
// (Send, New line, Allow once, Deny, Stop) are the chat area's; Save, the modes and the jumps are a
// file tab's.

import { tick } from 'svelte';
import { tabNumber, type ActionId } from '$lib/keys/actions';
import { api, type ProjectId, type ProjectItem } from '$lib/ipc/client';
import { app, attention, browser, layout, notices, projects, ui, worktrees } from '$lib/stores';
import { editorFocus } from '$lib/workspace/editorFocus.svelte';
import { files } from '$lib/workspace/files';
import { filesPanel, stepResult } from '$lib/workspace/filesPanel.svelte';
import { handInto } from './focus';
import { draftChat, focusPanelButton } from './panel';
import { side } from './sideState.svelte';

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

/**
 * Hides or shows the side bar. Its toggle stands in its band while it shows and at the head of the
 * title bar while it does not: the focus on the toggle, or in the side bar going, goes to the one
 * that stands now.
 */
export function toggleSideBar(): void {
  const follows = focusIn('[data-side-toggle]') || (layout.sideBar && focusIn('[data-side-bar]'));
  layout.setSideBar(!layout.sideBar);
  if (follows)
    void tick().then(() =>
      globalThis.document?.querySelector<HTMLElement>('[data-side-toggle]')?.focus({ preventScroll: true }),
    );
}

/**
 * Closes the column, or opens it on the user's panel. The focus in it, or on one of its buttons, goes
 * to the button of the pane that closed or opened (a pane of the tab's own has none: into the tab).
 */
function toggleRightSide(): void {
  const follows = focusIn('[data-panel], [data-panel-button]');
  const shown = layout.panelShown;
  layout.toggleLastPanel();
  if (follows) void focusPanelButton(shown ?? layout.panelToggled);
}

/**
 * The folder of the open chat's worktree, when the chat runs in one of this project's; while New chat
 * is the head of the set, the worktree its draft picked there.
 */
export function worktreeOf(projectId: string | null): string | null {
  const chat = layout.chatId ? app.chat(layout.chatId) : projectId ? draftChat(projectId) : undefined;
  if (!chat?.session.worktreeId || chat.session.projectId !== projectId) return null;
  return worktrees.get(chat.session.worktreeId)?.path ?? null;
}

/** New chat comes on screen (in `projectId`, when given) with the keys in its composer, wherever they were. */
export function newChat(projectId?: ProjectId): void {
  ui.closeSearch();
  ui.newChat(projectId);
  handInto(layout.active.id);
}

/** The folder picker, then a new project's card; New chat on screen takes the new project. */
export async function addProject(): Promise<ProjectItem | null> {
  const added = await projects.addFromPicker(false, true);
  if (!added) return null;
  if (layout.active.kind === 'new') ui.composerProjectId = added.id;
  return added;
}

/** A project made in a dialog comes on screen: its chats in the side bar, its tabs. */
export function showProject(id: ProjectId): void {
  side.show(id);
  ui.openProject(id);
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

/** The user went to another tab by key: a file's text takes the focus. */
function go(move: () => void): void {
  const before = layout.active.id;
  move();
  if (layout.active.id !== before && layout.active.kind === 'file') editorFocus.request(layout.active.id);
}

/** The text selected on one line of the file on screen: what find in files looks for. */
function selectedText(): string {
  const tab = layout.active;
  return tab.kind === 'file' ? (files.get(tab.id)?.buffer?.selection?.() ?? '') : '';
}

/** Finds a place in the file on screen: `:` a line, `@` a symbol. */
function findInFile(query: ':' | '@'): void {
  if (layout.active.kind === 'file' && layout.active.target) findFile(query);
}

const RUN: Readonly<Partial<Record<ActionId, () => void>>> = {
  newChat: () => newChat(),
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
  findInFiles: () => filesPanel.findIn({ query: selectedText() }),
  replaceInFiles: () => filesPanel.findIn({ query: selectedText(), replace: true }),
  filesPanel: () => filesPanel.show('tree'),
  problems: () => filesPanel.show('problems'),
  nextResult: () => void stepResult(1),
  prevResult: () => void stepResult(-1),
  closeTab: () =>
    go(() => {
      if (layout.closable(layout.active.id)) layout.close(layout.active.id);
    }),
  reopenTab: () => go(() => layout.reopen()),
  nextRecent: () => go(() => layout.cycle(1, 'recent')),
  prevRecent: () => go(() => layout.cycle(-1, 'recent')),
  nextTab: () => go(() => layout.cycle(1, 'strip')),
  prevTab: () => go(() => layout.cycle(-1, 'strip')),
  chatTab: () => layout.goTo(1),
  goToLine: () => findInFile(':'),
  goToSymbol: () => findInFile('@'),
};

/** Runs an action of the window; false for one that another area handles. */
export function runAction(id: ActionId): boolean {
  const n = tabNumber(id);
  if (n !== null) {
    go(() => layout.goTo(n));
    return true;
  }
  const run = RUN[id];
  run?.();
  return run !== undefined;
}
