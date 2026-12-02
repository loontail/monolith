// The Files panel's model: which folder its tree shows for the tab on
// screen, which list it shows (the tree, Problems, References), the searches of each folder with
// what they need of the app (open editors, notices, the history), and the keys that walk the
// results from anywhere (F4, Shift F4).

import type { RootInfo, RootKind, SearchOverlay, SessionId, WorktreeId, WsScope } from '$lib/ipc/bindings';
import type { SessionListItem } from '$lib/ipc/client';
import type { TabRef, TabTarget } from '$lib/layout/strip';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import { layout, notices, sessions as chats, worktrees } from '$lib/stores';
import { workspace } from '$lib/workspace';
import { files } from './files';
import { remember } from './find/history';
import type { FoundFile } from './find/merge';
import { pathKey } from './find/merge';
import { fitOverlays } from './find/overlays';
import { results, resultKey } from './find/rows';
import { type FindDeps, FindSession, type Replaced } from './find/session.svelte';
import { openFile } from './open';
import { TreeStates } from './treeState.svelte';

export type PanelList = 'tree' | 'problems' | 'references';

// ---- The folder of the tree ----

/** What the panel looks for among the roots of a scope. */
export interface RootWant {
  scope: WsScope;
  /** The root at exactly this folder. */
  base?: string;
  /** Otherwise the first root of these kinds. */
  prefer: readonly RootKind[];
}

/** The chat a panel is beside, as the folder choice needs it. */
export interface ChatPlace {
  id: SessionId;
  projectId: string;
  /** Its worktree's folder, when it has one. */
  worktree: string | null;
}

const CHAT_ROOTS: readonly RootKind[] = ['worktree', 'chatCwd', 'project'];

/** The panels' chat as the folder choice needs it; null without one, or for a chat of another project. */
export function chatPlaceOf(chat: SessionListItem | null, project: string | null): ChatPlace | null {
  if (!chat || chat.session.projectId !== project) return null;
  const worktree = chat.session.worktreeId ? (worktrees.get(chat.session.worktreeId)?.path ?? null) : null;
  return { id: chat.session.id, projectId: chat.session.projectId, worktree };
}

/** The worktree New chat's draft starts in, in `project`; null: the project's own folder. */
export const draftWorktree = (project: string | null): WorktreeId | null => chats.home.worktreeFor(project);

/**
 * The folder whose tree shows. The panel shows beside chats, New chat, files and documents only:
 * a file tab's root; a chat's worktree, else its working folder when that is a root,
 * else the project's; New chat's the folder its chat would start in (`draft`: the worktree its draft
 * picked); an unsaved new file keeps the last one shown.
 */
export function wantOf(
  tab: TabRef | null,
  chat: ChatPlace | null,
  project: string | null,
  last: () => RootWant | null,
  draft: WorktreeId | null = null,
): RootWant | null {
  if (tab?.kind === 'file' && tab.target)
    return { scope: tab.target.scope, base: tab.target.base, prefer: ['project'] };
  if ((tab?.kind === 'chat' || tab?.kind === 'doc') && chat)
    return { scope: { kind: 'chat', id: chat.id }, base: chat.worktree ?? undefined, prefer: CHAT_ROOTS };
  if (tab?.kind === 'new' && project)
    return draft
      ? { scope: { kind: 'worktree', id: draft }, prefer: ['worktree'] }
      : { scope: { kind: 'project', id: project }, prefer: ['project'] };
  const kept = last();
  if (kept) return kept;
  return project ? { scope: { kind: 'project', id: project }, prefer: ['project'] } : null;
}

/** Two wants name the same folder. */
export function sameWant(a: RootWant | null, b: RootWant | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.scope.kind === b.scope.kind &&
    a.scope.id === b.scope.id &&
    (a.base ?? '').toLowerCase() === (b.base ?? '').toLowerCase() &&
    a.prefer.join() === b.prefer.join()
  );
}

/** The folder the panel shows, and the scope it was found in. */
export interface PanelPlace {
  scope: WsScope;
  root: RootInfo;
}

/**
 * The place to show for a tab: the one on screen while it is the same folder of the same scope, so
 * that a tab switch neither lists its tree again nor makes its watch anew.
 */
export function keepPlace(shown: PanelPlace | null, next: PanelPlace | null): PanelPlace | null {
  if (!shown || !next) return next;
  const same =
    JSON.stringify(shown.root) === JSON.stringify(next.root) &&
    JSON.stringify(shown.scope) === JSON.stringify(next.scope);
  return same ? shown : next;
}

/** Places the panel remembers, the latest first. */
export const KEPT_PLACES = 16;

/**
 * The places the panel found lately, by what was wanted in which project: a panel that shows again
 * (opened anew, back from another panel, beside another tab) starts from there at once, its tree as
 * it was, and makes sure meanwhile. The latest first; `KEPT_PLACES` at most.
 */
export class Places {
  #found: { want: RootWant; project: string; place: PanelPlace }[] = [];

  /** The place last found for `want` in `project`. */
  of(want: RootWant | null, project: string | null): PanelPlace | null {
    if (!want || !project) return null;
    return this.#found.find((f) => f.project === project && sameWant(f.want, want))?.place ?? null;
  }

  /** What was found for `want` in `project`; null: nothing there (it is not offered again). */
  found(want: RootWant, project: string, place: PanelPlace | null): void {
    const others = this.#found.filter((f) => !(f.project === project && sameWant(f.want, want)));
    this.#found = place ? [{ want, project, place }, ...others].slice(0, KEPT_PLACES) : others;
  }
}

/** The root a want names among a scope's roots; null: none (a picked file has no tree). */
export function rootFor(want: RootWant, roots: readonly RootInfo[]): RootInfo | null {
  const folders = roots.filter((r) => !r.isFile);
  if (want.base) {
    const exact = folders.find((r) => r.path.toLowerCase() === want.base?.toLowerCase());
    if (exact) return exact;
  }
  for (const kind of want.prefer) {
    const found = folders.find((r) => r.kind === kind);
    if (found) return found;
  }
  return folders.find((r) => r.kind === 'project') ?? folders[0] ?? null;
}

/**
 * Where the panel's tree is for `want`: its root among the scope's roots; a file of a picked root, or
 * a chat whose roots are not known, the project's folder. Null: neither.
 */
export async function placeFor(want: RootWant, project: string): Promise<PanelPlace | null> {
  const root = rootFor(want, await files.roots(want.scope));
  if (root || want.scope.kind === 'project') return root ? { scope: want.scope, root } : null;
  const scope: WsScope = { kind: 'project', id: project };
  const own = rootFor({ scope, prefer: ['project'] }, await files.roots(scope));
  return own ? { scope, root: own } : null;
}

/** The panel's tree shows the folder `base`, for the tab on screen beside `chat` of `project`. */
export async function treeShows(
  chat: SessionListItem | null,
  project: string | null,
  base: string,
): Promise<boolean> {
  if (!project) return false;
  const want = wantOf(
    layout.active,
    chatPlaceOf(chat, project),
    project,
    () => filesPanel.last,
    draftWorktree(project),
  );
  const place = want ? await placeFor(want, project).catch(() => null) : null;
  return place !== null && place.root.path.toLowerCase() === base.toLowerCase();
}

// ---- References ----

/** One place a symbol is used (`textDocument/references`). */
export interface ReferenceItem {
  target: TabTarget;
  /** 1-based. */
  line: number;
  /** UTF-16 columns of the line, the end outside. */
  columns: readonly [number, number];
  /** The line's text, when it is known already. */
  text?: string;
}

export interface References {
  symbol: string;
  status: 'looking' | 'ready' | 'failed';
  items: readonly ReferenceItem[];
  retry: (() => void) | null;
}

// ---- The panel ----

class FilesPanel {
  list = $state<PanelList>('tree');
  refs = $state.raw<References | null>(null);
  /** The want of the last folder shown (an unsaved new file keeps it). */
  last = $state.raw<RootWant | null>(null);
  /** The search the keys walk: the one of the folder on screen, or the last one used. */
  find = $state.raw<FindSession | null>(null);
  /** The folder the tree shows (the panel title's tooltip). */
  rootPath = $state<string | null>(null);
  /** The places found lately: the panel opens on them at once. */
  readonly places = new Places();

  /** Find in files: the panel on Files, the field focused, with this text, folder and Replace. */
  findIn(o: { query?: string; include?: string; replace?: boolean } = {}): void {
    this.list = 'tree';
    layout.openPanel('files', { find: o.query ?? '', include: o.include, replace: o.replace });
  }

  /** One of the panel's lists. */
  show(list: PanelList): void {
    this.list = list;
    layout.openPanel('files', { list });
  }

  /**
   * A file or folder asked to show in the tree of the root at `base` ("" is the root's top), until
   * that tree takes it; `at` makes a second ask a new one, and an ask older than a moment is dropped.
   */
  revealing = $state.raw<{ base: string; path: string; folder: boolean; at: number } | null>(null);

  /**
   * Shows a file in the tree beside the tab on screen: the panel opens on it, its folders open, and
   * it is selected (`treeShows` says whether the tree of its root is the one on screen).
   */
  reveal(target: TabTarget): void {
    this.revealing = { base: target.base, path: target.path, folder: false, at: Date.now() };
    this.show('tree');
  }

  /**
   * A folder of a file's header: the panel on Files, the tree in place of a search's results, the
   * folder open, selected and in view ("" is the root's top).
   */
  showFolder(base: string, path: string): void {
    this.revealing = { base, path, folder: true, at: Date.now() };
    this.show('tree');
  }

  #asked = 0;

  /**
   * References: "Looking" until they come. The answer goes to what this returns; once another
   * request started, it is dropped there (the list is the newest request's).
   */
  looking(symbol: string, retry: () => void): ReferenceAnswer {
    const asked = ++this.#asked;
    this.refs = { symbol, status: 'looking', items: [], retry };
    this.show('references');
    const latest = () => asked === this.#asked;
    return {
      found: (items) => {
        if (!latest()) return;
        this.refs = { symbol, status: 'ready', items, retry };
        if (this.list !== 'references') this.show('references');
      },
      failed: () => {
        if (latest()) this.refs = { symbol, status: 'failed', items: [], retry };
      },
    };
  }
}

/** Where one request's references go. */
export interface ReferenceAnswer {
  found(items: readonly ReferenceItem[]): void;
  failed(): void;
}

export const filesPanel = new FilesPanel();

// ---- The trees and searches of the run ----

export const trees = new TreeStates(workspace);

const sameBase = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The unsaved texts of the folder's open editors. */
function* unsaved(root: RootInfo): Generator<SearchOverlay> {
  for (const doc of files.docs.values()) {
    const text = doc.isDirty && sameBase(doc.target.base, root.path) ? doc.buffer?.text?.() : undefined;
    if (text !== undefined) yield { path: doc.target.path, text };
  }
}

/** One line of a file of the folder (1-based) as it is now: an open editor's, else the disk's. */
export async function lineOf(root: RootInfo, path: string, line: number): Promise<string | null> {
  const open = files.docAt({ base: root.path, path })?.buffer?.text?.();
  if (open !== undefined) return open.split('\n')[line - 1] ?? null;
  const r = await workspace.fsReadText(root.id, path, null).catch(() => null);
  return r?.status === 'ok' ? (r.data.text.split(/\r?\n/u)[line - 1] ?? null) : null;
}

/** What a replace says when it is done; never "Replaced" when nothing was written. */
export function replacedWords(what: Omit<Replaced, 'undo'>): [MessageKey, { n: number }?] {
  const left = what.conflicts + what.failed;
  if (what.files === 0 && what.failed > 0)
    return [left === 1 ? 'find.done.noneFailedOne' : 'find.done.noneFailed'];
  if (what.files === 0) return [left === 1 ? 'find.done.noneChangedOne' : 'find.done.noneChanged'];
  if (left === 0) return ['find.done.replaced'];
  if (what.failed === 0) return left === 1 ? ['find.done.changedOne'] : ['find.done.changed', { n: left }];
  return left === 1 ? ['find.done.failedOne'] : ['find.done.failed', { n: left }];
}

function deps(projectId: string): FindDeps {
  const t = i18n.t;
  let notice: number | null = null;
  return {
    api: workspace,
    overlays: (root) => fitOverlays(unsaved(root)),
    openPaths: (root) =>
      layout.allTabs
        .filter(
          (tab) =>
            tab.kind === 'file' && tab.target && tab.target.path && sameBase(tab.target.base, root.path),
        )
        .map((tab) => tab.target?.path ?? ''),
    editor: (root, path) => {
      const doc = files.docAt({ base: root.path, path });
      const buffer = doc?.buffer;
      if (!doc || !buffer?.text || !buffer.replaceText || !doc.writable) return null;
      return {
        text: () => buffer.text?.() ?? '',
        clean: () => (doc.isDirty ? null : (buffer.diskVersion?.() ?? null)),
        replace: (next) => {
          const clean = !doc.isDirty;
          const back = buffer.replaceText?.(next) ?? null;
          // A file that had no unsaved edits saves as autosave would.
          if (back && clean && files.autosave.enabled) files.autosave.flush(doc);
          return back;
        },
      };
    },
    blocked: (root, file: FoundFile) =>
      root.readOnly ? 'readOnly' : file.guarded ? 'guarded' : file.lossy ? 'lossy' : null,
    replaced: (what) => {
      if (notice !== null) notices.dismiss(notice);
      const left = what.conflicts + what.failed;
      const undo = what.undo;
      notice = notices.push(left > 0 && !undo ? 'error' : 'info', t(...replacedWords(what)), {
        sticky: true,
        action: undo ? { label: t('find.done.undo'), run: () => void undo() } : undefined,
      });
    },
    undone: ({ conflicts }) =>
      void notices.push(
        'error',
        conflicts === 1 ? t('find.done.undoLeftOne') : t('find.done.undoLeft', { n: conflicts }),
      ),
    remember: (entry) => void remember(projectId, entry),
  };
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
const sessions = new Map<string, FindSession>();

/** The search of a folder (made on first use, kept for the run). */
export function findOf(root: RootInfo, scope: WsScope, projectId: string): FindSession {
  const key = root.path.toLowerCase();
  let s = sessions.get(key);
  if (!s) {
    s = new FindSession(root.path, deps(projectId));
    sessions.set(key, s);
  }
  s.setRoot(root, scope);
  return s;
}

/** How a result opens: with the focus left in the list, going to its text, or in the background. */
export type OpenHow = 'stay' | 'go' | 'background';

/** Opens a result line at its first match, and keeps the search in the history. */
export function openResult(s: FindSession, file: FoundFile, line: number, how: OpenHow): void {
  const target = s.target(file.path);
  if (!target) return;
  const hit = file.lines.find((l) => l.line === line);
  const m = hit?.matches[0];
  openFile(target, null, {
    line,
    columns: m ? [m.start, m.end] : null,
    background: how === 'background',
    focus: how === 'go' ? 'editor' : 'none',
  });
  s.current = resultKey(file.path, line);
  s.remember();
}

/** F4, Shift F4: the next or previous result of the search on screen, the keys staying; wraps. */
export function stepResult(dir: 1 | -1): boolean {
  const s = filesPanel.find;
  if (!s || !s.active) return false;
  const all = results(s.files, s.dismissed);
  if (all.length === 0) return false;
  const at = all.findIndex((r) => resultKey(r.file.path, r.line.line) === s.current);
  const next = all[at < 0 ? (dir > 0 ? 0 : all.length - 1) : (at + dir + all.length) % all.length];
  if (!next) return false;
  s.collapsed.delete(pathKey(next.file.path));
  openResult(s, next.file, next.line.line, 'stay');
  return true;
}
