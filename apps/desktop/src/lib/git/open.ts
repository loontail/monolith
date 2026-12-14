// What a click in the Git views opens: a diff, a commit, a worktree, a
// pull request, a file of a repository. Opening changes nothing on disk.

import { afterPaint } from '$lib/afterPaint';
import { GRACE_MS } from '@monolith/design-system/hold.svelte';
import type { ProjectId } from '$lib/ipc/bindings';
import { targetId, type FileMode, type TabTarget } from '$lib/layout/strip';
import { app, browser, layout, links } from '$lib/stores';
import { workspace } from '$lib/workspace';
import { reveal } from '$lib/workspace/external';
import { files } from '$lib/workspace/files';
import { defaultMode } from '$lib/workspace/modes';
import { openFile as openTab } from '$lib/workspace/open';
import { rootOf } from '$lib/workspace/roots';
import {
  gitApi,
  type ChangeEntry,
  type DiffSource,
  type FileDiff,
  type PrItem,
  type RemoteView,
  type RepoView,
  type WorktreeRef,
} from './api';
import { liveSource, sameSource, sourceOf } from './changes';
import { selectionKey } from './pane';
import { HEAD_SOURCE, type DiffSourceKind, type TabSource } from './projects.svelte';
import type { RefRow } from './refs';
import type { CentreMode, RepoState } from './repo.svelte';
import { git } from './index';
import { pathIn } from './names';
import { openRepoTab } from './tabs';
import { gitUi } from './ui.svelte';
import { pageOnHost } from './urls';

/**
 * The Git tab of this checkout's repository. A tab that opens shows the uncommitted changes (2.5); `aimed`:
 * the caller selected or opened something in it, which stays.
 */
export function openRepo(projectId: ProjectId, repo: RepoState, aimed = false): void {
  if (git.view(projectId, 'tab')?.id !== repo.id) git.showInTab(projectId, repo.id);
  gitUi.aimed = aimed ? repo.id : null;
  openRepoTab(projectId, repo.view);
  // A tab that opens takes it as it mounts, which is once the frame of the press that opened it is
  // on screen (CenterArea); one that was open already has no use for it, a frame after that.
  if (aimed)
    afterPaint(() =>
      afterPaint(() => {
        if (gitUi.aimed === repo.id) gitUi.aimed = null;
      }),
    );
}

/** A file's diff or its history in place of the graph of the Git tab. */
export function openCentre(
  projectId: ProjectId,
  repo: RepoState,
  source: DiffSource,
  mode: CentreMode = 'diff',
): void {
  if (source.kind !== 'commit' && source.kind !== 'range' && source.kind !== 'stash')
    repo.select({ kind: 'work' });
  repo.open(source, mode);
  openRepo(projectId, repo, true);
}

/** Which diff a file's tab shows for a row of the Changes panel. */
function kindOf(entry: ChangeEntry): DiffSourceKind {
  if (entry.group === 'conflict') return 'conflict';
  if (entry.group === 'staged') return 'staged';
  return entry.untracked ? 'untracked' : 'unstaged';
}

/**
 * A changed file's diff: in place of the graph from the Git tab; from the Changes panel in the file's own
 * tab, in Diff, beside the chat (2.4), the panel keeping the keys. What is not there as a file
 * (deleted, a submodule) or lies outside the project's folder shows in the Git tab all the same.
 */
export function openDiff(
  projectId: ProjectId,
  repo: RepoState,
  entry: ChangeEntry,
  where: 'tab' | 'panel' = 'tab',
): void {
  const target = where === 'panel' ? changedFile(projectId, repo.view, entry) : null;
  if (!target) {
    openCentre(projectId, repo, sourceOf(entry));
    return;
  }
  const id = targetId('file', target);
  const open = layout.tabs.find((tab) => tab.id === id);
  if (!open) {
    before.delete(id);
    opened.add(id);
  } else if (open.mode && open.mode !== 'diff') {
    before.set(id, open.mode);
    opened.delete(id);
  }
  git.setDiffSource(id, { kind: kindOf(entry), from: entry.from });
  openTab(target, null, { mode: 'diff', focus: 'none' });
}

/** What a file's open tab showed before a row of Changes turned it to its Diff, by tab id. */
const before = new Map<string, FileMode>();
/** The tabs a row of Changes opened for its Diff, by id. */
const opened = new Set<string>();

/**
 * The Diff a row of Changes shows in the active tab goes again: a tab the row opened for it closes
 * (unless it holds unsaved edits), another shows what it showed before (its text, its edits and its
 * place stay), else what its file opens in.
 */
export function closeDiff(): void {
  const tab = layout.active;
  if (tab.kind !== 'file' || tab.mode !== 'diff') return;
  const was = before.get(tab.id);
  before.delete(tab.id);
  if (opened.delete(tab.id) && !files.isDirty(tab.id)) {
    layout.close(tab.id);
    return;
  }
  layout.patch(tab.id, { mode: was ?? defaultMode(tab.title, null, false) });
}

/** A file in conflict, in its view. */
export function openConflict(
  projectId: ProjectId,
  repo: RepoState,
  path: string,
  where: 'tab' | 'panel',
): void {
  const entry = repo.groups.conflicts.find((e) => e.path === path);
  if (entry) openDiff(projectId, repo, entry, where);
  else openCentre(projectId, repo, { kind: 'conflict', path });
}

/** The diff a file's tab asks for of `path`, before the checkout's state. */
export function tabDiff(path: string, asked: TabSource): DiffSource {
  switch (asked.kind) {
    case 'unstaged':
      return { kind: 'unstaged', path, from: asked.from };
    case 'staged':
      return { kind: 'staged', path, from: asked.from };
    case 'untracked':
      return { kind: 'untracked', path };
    case 'conflict':
      return { kind: 'conflict', path };
    case 'head':
      return { kind: 'work', path, from: null };
    case 'past':
      return asked.past ?? { kind: 'work', path, from: null };
  }
}

/** What a file's tab asks for to show `source`, a diff of its file. */
export function tabSource(source: DiffSource): TabSource {
  switch (source.kind) {
    case 'work':
      return HEAD_SOURCE;
    case 'unstaged':
    case 'staged':
      return { kind: source.kind, from: source.from ?? null };
    case 'untracked':
    case 'conflict':
      return { kind: source.kind, from: null };
    case 'commit':
    case 'range':
    case 'stash':
      return { kind: 'past', from: source.from ?? null, past: source };
  }
}

/**
 * The file's tab shows this row's diff, as the checkout is now (a file it opened untracked may be
 * tracked since), and is the active tab: the row stays selected (2.4).
 */
export function diffShown(projectId: ProjectId, repo: RepoState, entry: ChangeEntry): boolean {
  const tab = layout.active;
  if (tab.kind !== 'file' || tab.mode !== 'diff' || !tab.target) return false;
  const target = fileTarget(projectId, repo.view, entry.path);
  if (!target || targetId('file', target) !== tab.id) return false;
  const shown = liveSource(tabDiff(entry.path, git.diffSource(tab.id)), repo.detail ? repo.files : null);
  // Against the last commit: the work tree's side, which the row of Changes stands for.
  return shown.kind === 'work' ? entry.group === 'unstaged' : sameSource(shown, sourceOf(entry));
}

/**
 * A file's History in its own tab, from where Git shows the file: the Git tab stays as it was.
 * What the work tree does not have (deleted, beside the project's folder) has its History in place of
 * the graph instead.
 */
export function openHistory(target: TabTarget): void {
  openTab(target, null, { mode: 'history', focus: 'editor' });
}

/** A commit in the graph, selected, with its details in the right column. */
export function openCommit(projectId: ProjectId, repoId: string, id: string): void {
  const repo = git.repo(repoId);
  if (!repo) return;
  repo.centre = null;
  repo.show(id);
  openRepo(projectId, repo, true);
  layout.showColumn('commit');
}

/** A worktree in the Git tab. */
export function openWorktree(projectId: ProjectId, ref: WorktreeRef): void {
  git.showWorktree(projectId, ref);
  const view = git.view(projectId, 'tab');
  if (view) openRepoTab(projectId, view);
  else layout.openGit(projectId);
}

/**
 * The other worktree that has `branch` checked out, where it can be shown; none where its folder is
 * gone or it cannot be opened.
 */
export function worktreeWith(repo: RepoState, branch: string): WorktreeRef | undefined {
  return repo.refs?.worktrees.find((w) => w.branch === branch && !w.shown && !w.missing && w.repo !== null);
}

/**
 * Checking out a local branch: one checked out in another worktree that can be shown goes to that
 * worktree; any other is checked out here, and where git refuses (its worktree's folder is gone) the
 * failure says why. Never nothing.
 */
export function checkOut(projectId: ProjectId, repo: RepoState, branch: string): void {
  const elsewhere = worktreeWith(repo, branch);
  if (elsewhere) openWorktree(projectId, elsewhere);
  else repo.switchTo({ kind: 'local', name: branch });
}

/**
 * Checking out a remote branch: as the local branch of its name, which the core makes where there
 * is none and brings up to the remote one where that loses no commit. Where that branch is checked
 * out in another worktree that can be shown, that worktree opens: the branch is never moved under
 * it.
 */
export function checkOutRemote(projectId: ProjectId, repo: RepoState, remote: string, name: string): void {
  const elsewhere = worktreeWith(repo, name);
  if (elsewhere) openWorktree(projectId, elsewhere);
  else repo.switchTo({ kind: 'remote', remote, name });
}

/**
 * What a double click on a branch or a worktree does, among the refs and in the graph: a branch is
 * checked out (a remote one as the local branch of its name), one checked out in another worktree
 * goes to that worktree, as a worktree does. HEAD's branch and the rest: nothing.
 */
export function openRef(projectId: ProjectId, repo: RepoState, row: RefRow): void {
  if (row.kind === 'local') {
    if (!row.branch.current) checkOut(projectId, repo, row.branch.name);
  } else if (row.kind === 'remote') checkOutRemote(projectId, repo, row.remote, row.branch.name);
  else if (row.kind === 'worktree') openWorktree(projectId, row.worktree);
}

/**
 * A pull request's page: in Monolith's browser, as the project's pages open, when it is an
 * https page of its remote's host; else through the link dialog.
 */
export function openPr(
  projectId: ProjectId,
  remotes: readonly RemoteView[],
  pr: Pick<PrItem, 'url' | 'remote'>,
): void {
  const remote = remotes.find((r) => r.name === pr.remote);
  openPage(projectId, remote, pr.url);
}

/** A page of a remote's host opens in Monolith's browser; any other page through the link dialog. */
export function openPage(projectId: ProjectId, remote: RemoteView | undefined, url: string): void {
  if (remote && pageOnHost(url, remote)) browser.open(url, { project: projectId });
  else links.request(url);
}

const plain = (path: string): string => path.replaceAll('\\', '/').replace(/\/+$/u, '');

/**
 * A file of a checkout as the file tabs and Explorer know it: below the project's folder, else below
 * the checkout's own (a worktree elsewhere). Null: it lies beside the project's folder.
 */
export function fileTarget(projectId: ProjectId, view: RepoView, path: string): TabTarget | null {
  const project = app.project(projectId);
  if (!project) return null;
  const scope = { kind: 'project' as const, id: projectId };
  const file = path.replace(/\/+$/u, '');
  if (view.rel === '') return { scope, base: project.path, path: file };
  if (!/^(?:[a-z]:)?[\\/]/iu.test(view.rel))
    return { scope, base: project.path, path: `${view.rel}/${file}` };
  // The project is a folder inside the checkout: what lies in it.
  const top = `${plain(view.path)}/`;
  const folder = `${plain(project.path)}/`;
  if (folder.toLowerCase().startsWith(top.toLowerCase())) {
    const inside = folder.slice(top.length);
    const is = file.toLowerCase().startsWith(inside.toLowerCase());
    return is ? { scope, base: project.path, path: file.slice(inside.length) } : null;
  }
  return view.kind === 'worktree' ? { scope, base: view.path, path: file } : null;
}

/** Paths the core stats in one call. */
const STAT_BATCH = 512;

/**
 * The tab ids of the files, of a commit or a stash, not in the work tree now (deleted then or since,
 * or renamed away): a tab of one would find nothing. One that could not be asked is not among them:
 * its tab says itself what it finds.
 */
export async function notInWorkTree(targets: readonly TabTarget[]): Promise<Set<string>> {
  const gone = new Set<string>();
  const byBase = new Map<string, TabTarget[]>();
  for (const target of targets) {
    const base = target.base.toLowerCase();
    const same = byBase.get(base);
    if (same) same.push(target);
    else byBase.set(base, [target]);
  }
  for (const files of byBase.values()) {
    const root = files[0] ? await rootOf(files[0]) : null;
    if (!root) continue;
    for (let at = 0; at < files.length; at += STAT_BATCH) {
      const part = files.slice(at, at + STAT_BATCH);
      try {
        const read = await workspace.fsStat(
          root.id,
          part.map((f) => f.path),
        );
        if (read.status !== 'ok') continue;
        read.data.forEach((item, i) => {
          const file = part[i];
          if (file && item.error === 'notFound') gone.add(targetId('file', file));
        });
      } catch {
        // Not known: these stay offered.
      }
    }
  }
  return gone;
}

/** A worktree's folder, where Explorer may be asked for it. */
export function folderTarget(projectId: ProjectId, worktree: WorktreeRef): TabTarget | null {
  const project = app.project(projectId);
  if (!project) return null;
  const scope = { kind: 'project' as const, id: projectId };
  const base = `${plain(project.path)}/`;
  const path = plain(worktree.path);
  if (path.toLowerCase().startsWith(base.toLowerCase()))
    return { scope, base: project.path, path: path.slice(base.length) };
  return worktree.worktreeId === null ? null : { scope, base: worktree.path, path: '' };
}

/** The file a changed row stands for where a file's tab can open it: not a folder, deleted or a submodule. */
export function changedFile(projectId: ProjectId, view: RepoView, entry: ChangeEntry): TabTarget | null {
  const target = fileTarget(projectId, view, entry.path);
  return target && entry.letter !== 'D' && !entry.folder && entry.submodule === null ? target : null;
}

/** A file's tab, as its kind opens it or in `mode`. */
export function openFile(target: TabTarget, mode?: FileMode): void {
  openTab(target, null, mode ? { mode } : {});
}

/** The line of the file as it is now where its first change is; null: the diff changes no line. */
export function firstChange(diff: Pick<FileDiff, 'hunks'>): number | null {
  for (const hunk of diff.hunks) {
    // Where the next line of the new side is: a deletion stands before it.
    let next = Math.max(1, hunk.newStart);
    for (const line of hunk.lines) {
      if (line.kind === 'add') return line.new ?? next;
      if (line.kind === 'del') return next;
      next = (line.new ?? next) + 1;
    }
  }
  return null;
}

/**
 * A changed file's tab, as a double click on its row opens it: kept, in Diff, the diff of the row
 * (a commit's for a commit's file), from its first change, where Edit opens too; at the top where
 * the diff cannot be read or changes no line.
 */
export async function openAtChange(target: TabTarget, repoId: string, source: DiffSource): Promise<void> {
  let line: number | null = null;
  try {
    const r = await gitApi.gitDiff(repoId, source, null);
    if (r.status === 'ok' && r.data.what === 'text') line = firstChange(r.data);
  } catch {
    // Opened at its top.
  }
  const id = targetId('file', target);
  const open = layout.tabs.find((tab) => tab.id === id);
  if (!open) before.delete(id);
  else if (open.mode && open.mode !== 'diff') before.set(id, open.mode);
  // Asked for as a tab of its own: it stays when its row's Diff goes.
  opened.delete(id);
  git.setDiffSource(id, tabSource(source));
  openTab(target, null, { mode: 'diff', focus: 'editor', ...(line === null ? {} : { line }) });
}

/** A file or a folder in Explorer. */
export async function showInExplorer(target: TabTarget): Promise<void> {
  const root = await rootOf(target);
  if (root) await reveal(root, target.path);
}

/** The whole path of a file of a checkout, as the system spells it (as the checkout's path is). */
export const fullPath = (view: RepoView, path: string): string => pathIn(view.path, path);

/**
 * `then` once what the graph selected (a commit or a stash) is read, or past a moment
 * (`GRACE_MS`), while it is still selected: Commit details laid over Changes for a commit not read
 * yet would show its empty pane in between. A commit read already, or several, at once.
 */
export function whenRead(repo: RepoState, then: () => void): void {
  const selection = repo.selection;
  const id = selection.kind === 'commit' ? selection.id : selection.kind === 'stash' ? selection.oid : null;
  const read = id === null ? null : repo.commitOf(id);
  if (id === null || read?.view || read?.error) {
    then();
    return;
  }
  const key = selectionKey(selection);
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (selectionKey(repo.selection) === key) then();
  };
  void repo.needCommit(id).then(go, go);
  setTimeout(go, GRACE_MS);
}
