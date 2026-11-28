// Opening a file of a root: the one way for the tree, the + menu, Search, path
// links, tool rows, problems and definitions. One tab per file; what it shows is asked for or comes
// from its kind (modes.ts). An HTML file opens as a page in the browser, offline.
// Opening is a tab only: nothing is written to a chat (hard constraint 4).

import { tick } from 'svelte';
import type { FsStat, ProjectId, RootInfo } from '$lib/ipc/bindings';
import { targetId, type FileMode, type Reveal, type TabTarget } from '$lib/layout/strip';
import { browser, layout } from '$lib/stores';
import { editorFocus } from './editorFocus.svelte';
import { files } from './files';
import { Jumps, type Place } from './jumps';
import type { Resolved } from './links';
import { defaultMode, editorMode, modesOf } from './modes';
import { isPage } from './preview';
import { rememberFile } from './quickOpen';
import { pickedFile } from './roots';

export { defaultMode, modesOf };

export interface OpenOptions {
  /** What to show; without it what the tab shows, or its file opens in. */
  mode?: FileMode;
  /** 1-based; the text of the file opens there. */
  line?: number | null;
  /** In UTF-16 units of the line, the end outside: what is selected. */
  columns?: readonly [from: number, to: number] | null;
  /** The first line that holds this text, when no line is known. */
  find?: string | null;
  /** A kept tab; otherwise a preview, replaced by the next one. */
  keep?: boolean;
  /** Open without switching to it. */
  background?: boolean;
  /** Whether the text takes the focus; it does in a kept tab. */
  focus?: 'editor' | 'none';
  /** Back and forward go to it themselves. */
  jump?: false;
  /**
   * The mode exactly as asked: otherwise Edit, asked of a tab in Blame (the editor with who wrote each
   * line) or a jump to a line of it, leaves it in Blame.
   */
  exact?: boolean;
}

export function nameOf(target: TabTarget): string {
  return target.path.split('/').pop() || target.base.split(/[\\/]/u).filter(Boolean).pop() || target.base;
}

let reveals = 0;

/** The place asked for; null: none. */
function revealOf(o: OpenOptions): Reveal | null {
  const line = o.line && o.line > 0 ? o.line : null;
  const find = line === null ? (o.find ?? null) : null;
  if (line === null && find === null) return null;
  const [from, to] = (line !== null && o.columns) || [];
  return { n: ++reveals, line, ...(from === undefined ? {} : { from, to }), ...(find ? { find } : {}) };
}

/** The project a target's tab belongs to. */
function projectOf(target: TabTarget): string | null {
  return layout.projectOfScope(target.scope);
}

/**
 * Opens `target`; `stat` (when known) refines what it opens in. The tab's id, or null when the file
 * went to a browser tab.
 */
export function openFile(
  target: TabTarget,
  stat: Pick<FsStat, 'kind' | 'size'> | null,
  o: OpenOptions = {},
): string | null {
  const title = nameOf(target);
  const id = targetId('file', target);
  const reveal = revealOf(o);
  // Open already among its project's tabs, on screen or not.
  const known = layout.allTabs.find((tab) => tab.id === id);
  const kind = defaultMode(title, stat, reveal !== null);
  if (o.keep) {
    const project = projectOf(target);
    if (project !== null && target.path !== '')
      rememberFile(project, { base: target.base, path: target.path });
  }
  if (!o.mode && kind === 'browser' && pageShows()) {
    browser.openFile(target, title);
    return null;
  }
  // Only what was asked for changes what an open file shows.
  const asked =
    o.mode ?? (known && reveal === null ? undefined : kind === 'browser' ? ('preview' as const) : kind);
  const mode = asked === 'edit' && known?.mode === 'blame' && !o.exact ? 'blame' : asked;
  if (reveal?.line && editorMode(mode) && o.jump !== false && !o.background)
    jumps.record({ target, line: reveal.line });
  layout.open(
    { id, kind: 'file', title, target, ...(mode ? { mode } : {}), reveal },
    { keep: o.keep, background: o.background },
  );
  const focus = o.focus ?? (o.keep ? 'editor' : 'none');
  if (focus === 'editor' && !o.background) editorFocus.request(id);
  return id;
}

/** The browser shows pages here, or it is not known yet whether it does. */
function pageShows(): boolean {
  return browser.available || browser.status === null;
}

/**
 * A resolved path link: text in Edit at its line, other kinds in their viewer, an HTML file as its
 * source. Folders do nothing here (they show in Files).
 */
export function openResolved(r: Resolved, line: number | null, o: OpenOptions = {}): void {
  if (r.isDir) return;
  const source = isPage(nameOf(r.target)) ? { mode: 'edit' as const } : {};
  openFile(r.target, r.stat, { ...source, ...o, line });
}

/**
 * Opens a file the core made a read-only root (the app's licences), beside the project in view. Its
 * tab from an earlier run (a picked root lasts one run) said the file was gone: that tab opens anew.
 */
export async function openPicked(root: RootInfo, projectId: ProjectId | null): Promise<void> {
  const target = pickedFile({ kind: 'project', id: projectId ?? '' }, root);
  const id = targetId('file', target);
  if (files.get(id)?.status === 'gone') {
    layout.forceClose([id]);
    await tick();
  }
  openFile(target, null, { keep: true });
}

/** The file on screen at its caret; null: no text is on screen. */
function here(): Place | null {
  const tab = layout.active;
  const doc = tab.kind === 'file' && editorMode(tab.mode) ? files.get(tab.id) : undefined;
  return doc?.buffer && tab.target ? { target: tab.target, line: doc.cursor.line } : null;
}

/** The places the user jumped between. */
export const jumps: Jumps = new Jumps({
  here,
  go: (place) =>
    void openFile(place.target, null, {
      mode: 'edit',
      line: place.line,
      focus: 'editor',
      jump: false,
    }),
});
