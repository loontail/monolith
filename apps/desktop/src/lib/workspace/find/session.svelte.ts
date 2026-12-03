// Find in files of one folder: what is typed and switched, the results as they
// stream, what the user folded and dismissed, and the replace with its undo. One session per folder
// path, kept for the run, so the results, folds, dismissals and scroll outlive the panel.
//
// - **Running.** Typing searches after 250 ms, Enter at once; a new search cancels the old one. The
//   unsaved text of open editors is searched in place of their files. The results of the search
//   before stay until the new one's first batch, which takes their place at once (or its end, with
//   none); later ones at most every 100 ms.
// - **Fresh.** While results show, the files the watcher reports are searched again by themselves
//   (64 at most per 300 ms) and keep their place and folds; more, or a lost batch, says the results
//   are out of date instead.
// - **Replace,** on the user's click only: files open in an editor change there as one undoable
//   edit, the rest are written by the core over the version the search showed. Replaced lines leave
//   the list; files that changed meanwhile stay and are searched again. One undo puts back both.

import { SvelteSet } from 'svelte/reactivity';
import type {
  FileVersion,
  FsChangeBatch,
  QuickOpenItem,
  ReplaceOutcome_Serialize,
  RootInfo,
  SearchEvent_Serialize,
  SearchOptions,
  SearchOverlay,
  SearchSummary_Serialize,
  WsScope,
} from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import type { WorkspaceApi } from '$lib/workspace';
import type { RecentSearch } from './history';
import { type FoundFile, merge, pathKey, replaceFiles } from './merge';
import { type Blocked, lineKey, planFiles, type ReplacePlan, replacePlan } from './plan';

export type FindStatus = 'idle' | 'waiting' | 'running' | 'done' | 'stopped' | 'failed';

/** Why a search did not run, or did not end. */
export type FindError =
  | { kind: 'pattern'; reason: string }
  | { kind: 'multiline' }
  | { kind: 'include' }
  | { kind: 'exclude' }
  | { kind: 'failed' };

export type FindApi = Pick<
  WorkspaceApi,
  'searchRoot' | 'wsSearchCancel' | 'wsQuickOpen' | 'wsReplace' | 'wsReplaceUndo' | 'wsReplaceText'
>;

/** An open editor a replace may change. */
export interface FindEditor {
  /** Its text, with `\n` between lines. */
  text(): string;
  /** The disk's version its text is, while it has no unsaved edits; null with unsaved edits. */
  clean(): FileVersion | null;
  /** Replaces its text as one undoable edit; the way back while the text is still that, or null. */
  replace(next: string): (() => boolean) | null;
}

/** What a replace did, for its notice. */
export interface Replaced {
  /** Matches replaced, and the files they were in (none: nothing was written). */
  replaced: number;
  files: number;
  /** Files that changed after the search, and files that could not be written. */
  conflicts: number;
  failed: number;
  /** Puts back what it changed; null when nothing changed. */
  undo: (() => Promise<void>) | null;
}

/** What an undo could not put back. */
export interface Undone {
  /** Files that changed after the replace, left as they are. */
  conflicts: number;
}

export interface FindDeps {
  api: FindApi;
  /** The unsaved texts of open editors of the folder. */
  overlays(root: RootInfo): SearchOverlay[];
  /** The files of the folder open in tabs (for "Open files only"). */
  openPaths(root: RootInfo): string[];
  /** An open editor of the file that may be changed; null: the core writes it. */
  editor(root: RootInfo, path: string): FindEditor | null;
  /** Why a file is not replaced here; null: it is. */
  blocked(root: RootInfo, file: FoundFile): Blocked | null;
  /** Says what a replace did, with its undo. */
  replaced(what: Replaced): void;
  /** Says what an undo left as it was. */
  undone(what: Undone): void;
  /** The search goes into the project's history. */
  remember(entry: RecentSearch): void;
}

/** Typing searches after this pause. */
export const TYPE_MS = 250;
/** After the first batch the list changes at most this often. */
export const SHOW_MS = 100;
/** Changed files are searched again in groups this far apart, at most this many. */
export const FRESH_MS = 300;
export const FRESH_MAX = 64;
/** A search whose text stays this long with results goes into the history. */
export const KEEP_MS = 2000;
/** Lines one search shows, and what "Show more" asks for. */
export const LINES = 20_000;
export const MORE_LINES = 100_000;
/** Names shown first, and after "Show more". */
export const NAMES = 5;
export const MORE_NAMES = 50;
/** Context lines before and after a match line. */
export const CONTEXT = 2;
/** Files one `ws_replace` takes: the core's cap, as many as a search shows lines. */
export const REPLACE_FILES = MORE_LINES;

/** The comma-separated globs of a filter field; a comma inside `[...]` or `{...}` is the glob's. */
export function splitGlobs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let classAt = -1;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (classAt >= 0) {
      // A `]` first in a class (`[]]`, `[!]]`) is one of its characters.
      const first = i === classAt + 1 || (i === classAt + 2 && text[classAt + 1] === '!');
      if (c === ']' && !first) classAt = -1;
    } else if (c === '[') classAt = i;
    else if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((g) => g.trim()).filter((g) => g !== '');
}

/** A path as a glob that matches just it: every character a glob reads stands in a class of its own. */
export function escapeGlob(path: string): string {
  return path.replace(/[[\]{}*?,]/gu, (c) => `[${c}]`);
}

/** The glob of everything in a folder of the root; none for the root itself. */
export const folderGlob = (folder: string): string => (folder ? `${escapeGlob(folder)}/**` : '');

function errorOf(code: string, reason: string): FindError {
  if (code === 'invalidPattern') return { kind: 'pattern', reason };
  if (code === 'multiline') return { kind: 'multiline' };
  if (code === 'invalidInclude') return { kind: 'include' };
  if (code === 'invalidExclude') return { kind: 'exclude' };
  return { kind: 'failed' };
}

export class FindSession {
  // ---- What is typed and switched ----
  query = $state('');
  replacement = $state('');
  showReplace = $state(false);
  showFilter = $state(false);
  context = $state(false);
  regex = $state(false);
  caseSensitive = $state(false);
  wholeWord = $state(false);
  preserveCase = $state(false);
  include = $state('');
  exclude = $state('');
  includeIgnored = $state(false);
  openOnly = $state(false);

  // ---- What the search found ----
  files = $state.raw<FoundFile[]>([]);
  names = $state.raw<QuickOpenItem[]>([]);
  namesMore = $state(false);
  status = $state<FindStatus>('idle');
  error = $state.raw<FindError | null>(null);
  summary = $state.raw<SearchSummary_Serialize | null>(null);
  /** Files changed since the search, more than can be searched again by themselves. */
  stale = $state(false);
  /** The row the keys and F4 stand on. */
  current = $state<string | null>(null);
  /** Folded files (`pathKey`). */
  readonly collapsed = new SvelteSet<string>();
  /** Dismissed files (`pathKey`) and lines (`lineKey`). */
  readonly dismissed = new SvelteSet<string>();
  /** A replace runs. */
  replacing = $state(false);
  /** The list's scroll, kept while the panel shows something else. */
  scrollTop = 0;
  /** The line limit of the results on screen. */
  lines = $state(LINES);
  /** What the results on screen came from: a replace and a refresh use it, not the fields. */
  ran = $state.raw<{ root: RootInfo; options: SearchOptions } | null>(null);

  readonly path: string;
  #root: RootInfo | null = null;
  #deps: FindDeps;
  #id: number | null = null;
  #run = 0;
  #typing: ReturnType<typeof setTimeout> | undefined;
  #keeping: ReturnType<typeof setTimeout> | undefined;
  #pending: FoundFile[] = [];
  /** The search that runs while the results of the one before still show; null once it shows. */
  #next: { root: RootInfo; options: SearchOptions; keepFolds: boolean } | null = null;
  #showing: ReturnType<typeof setTimeout> | undefined;
  #shown = false;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
  #changed = new Set<string>();
  #freshTimer: ReturnType<typeof setTimeout> | undefined;
  #namesLimit = NAMES;

  constructor(path: string, deps: FindDeps) {
    this.path = path;
    this.#deps = deps;
  }

  /** The folder now (its id may change between runs of the app), and the scope it was found in. */
  setRoot(root: RootInfo, scope: WsScope | null = null): void {
    this.#root = root;
    if (scope) this.scope = scope;
  }

  get root(): RootInfo | null {
    return this.#root;
  }

  /** Where the folder's files open from (a chat's or a project's roots). */
  scope: WsScope | null = null;

  /** A result's file as a tab opens it. */
  target(path: string): TabTarget | null {
    const root = this.ran?.root ?? this.#root;
    return root && this.scope ? { scope: this.scope, base: root.path, path } : null;
  }

  /** A filter is set: names do not use filters, so they do not show. */
  get filtered(): boolean {
    return this.include.trim() !== '' || this.exclude.trim() !== '' || this.includeIgnored || this.openOnly;
  }

  /** Names show: not for a regular expression, nor with a filter. */
  get namesShow(): boolean {
    return !this.regex && !this.filtered;
  }

  /** What there is to show instead of the tree. */
  get active(): boolean {
    return this.query !== '';
  }

  /** The options the fields say now. */
  options(): SearchOptions {
    return {
      pattern: this.query,
      regex: this.regex,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      include: splitGlobs(this.include),
      exclude: splitGlobs(this.exclude),
      includeIgnored: this.includeIgnored,
      context: this.context ? CONTEXT : 0,
      maxLines: this.lines,
    };
  }

  /** This search as the history keeps it. */
  entry(): RecentSearch {
    return {
      query: this.query,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      regex: this.regex,
      include: this.include,
      exclude: this.exclude,
      includeIgnored: this.includeIgnored,
      openOnly: this.openOnly,
    };
  }

  /** Takes a search of the history: its text, switches and filters. */
  restore(entry: RecentSearch): void {
    this.query = entry.query;
    this.caseSensitive = entry.caseSensitive;
    this.wholeWord = entry.wholeWord;
    this.regex = entry.regex;
    this.include = entry.include;
    this.exclude = entry.exclude;
    this.includeIgnored = entry.includeIgnored;
    this.openOnly = entry.openOnly;
    if (entry.include || entry.exclude || entry.includeIgnored || entry.openOnly) this.showFilter = true;
    this.edited();
  }

  /** Puts this search into the history. */
  remember(): void {
    clearTimeout(this.#keeping);
    if (this.query) this.#deps.remember(this.entry());
  }

  // ---- Running ----

  /** Something that changes the results was typed or switched: a search after the pause. */
  edited(): void {
    clearTimeout(this.#typing);
    clearTimeout(this.#keeping);
    if (!this.query) {
      this.clear();
      return;
    }
    this.lines = LINES;
    this.status = this.status === 'running' ? 'running' : 'waiting';
    this.#typing = setTimeout(() => void this.run(), TYPE_MS);
  }

  /** The results are those of what the fields say now (which files are open aside). */
  get upToDate(): boolean {
    const ran = this.ran;
    if (!ran || this.status === 'waiting') return false;
    const { only, ...asked } = ran.options;
    return (only != null) === this.openOnly && JSON.stringify(asked) === JSON.stringify(this.options());
  }

  /**
   * "Replace all" may be asked: Replace is on, nothing runs, and a result left in the list can be
   * replaced here (not every one shows the lock).
   */
  get canReplaceAll(): boolean {
    if (!this.showReplace || this.replacing || this.status === 'running' || this.status === 'waiting')
      return false;
    const plan = this.plan();
    return plan !== null && planFiles(plan) > 0;
  }

  /** Stops the search in flight; what it found stays. */
  stop(): void {
    clearTimeout(this.#typing);
    const running = this.status === 'running' || this.status === 'waiting';
    this.#cancel();
    this.#show();
    // What the stopped search found, nothing as yet too, is what shows.
    this.#take();
    if (running) this.status = this.ran ? 'stopped' : 'idle';
  }

  #cancel(): void {
    this.#run++;
    if (this.#id !== null) void this.#deps.api.wsSearchCancel(this.#id).catch(() => undefined);
    this.#id = null;
  }

  /** Forgets the results (the field is empty again). */
  clear(): void {
    clearTimeout(this.#typing);
    clearTimeout(this.#keeping);
    clearTimeout(this.#freshTimer);
    this.#cancel();
    this.#pending = [];
    this.#next = null;
    this.#changed.clear();
    this.files = [];
    this.names = [];
    this.namesMore = false;
    this.summary = null;
    this.error = null;
    this.stale = false;
    this.ran = null;
    this.status = 'idle';
    this.current = null;
    this.scrollTop = 0;
    this.lines = LINES;
    this.#namesLimit = NAMES;
    this.dismissed.clear();
    this.collapsed.clear();
  }

  /** Searches the folder now with what the fields say. */
  async run(): Promise<void> {
    clearTimeout(this.#typing);
    clearTimeout(this.#keeping);
    const root = this.#root;
    if (!root || !this.query) {
      if (!this.query) this.clear();
      return;
    }
    const keepFolds = this.ran !== null && this.ran.options.pattern === this.query && this.lines > LINES;
    // "Show more" of the names was for the text it was asked with.
    if (this.ran?.options.pattern !== this.query) this.#namesLimit = NAMES;
    this.#cancel();
    const run = this.#run;
    const options = this.options();
    if (this.openOnly) options.only = this.#deps.openPaths(root);
    this.#pending = [];
    this.#shown = false;
    this.#changed.clear();
    this.error = null;
    // What shows stays until this search has its first results, or ends without any.
    this.#next = { root, options, keepFolds };
    this.status = 'running';
    if (this.namesShow) void this.#readNames(root, run);
    else {
      this.names = [];
      this.namesMore = false;
    }
    let r: { id: number } | { error: string; reason: string };
    try {
      r = await this.#deps.api.searchRoot(root.id, options, this.#deps.overlays(root), (e) => {
        if (run === this.#run) this.#heard(e);
      });
    } catch {
      r = { error: 'unavailable', reason: '' };
    }
    if (run !== this.#run) {
      if ('id' in r) void this.#deps.api.wsSearchCancel(r.id).catch(() => undefined);
      return;
    }
    if ('error' in r) {
      this.#take();
      this.status = 'failed';
      this.error = errorOf(r.error, r.reason);
      this.ran = null;
      // A filter's reason shows under its field: the row folded, it would show nowhere.
      if (this.error.kind === 'include' || this.error.kind === 'exclude') this.showFilter = true;
    } else if (this.status === 'running') this.#id = r.id;
  }

  async #readNames(root: RootInfo, run: number): Promise<void> {
    try {
      const r = await this.#deps.api.wsQuickOpen(root.id, this.query, this.#namesLimit + 1, false);
      if (run !== this.#run || r.status !== 'ok') return;
      this.names = r.data.items.slice(0, this.#namesLimit);
      this.namesMore = r.data.items.length > this.#namesLimit;
    } catch {
      // No names: the text results still show.
    }
  }

  #heard(e: SearchEvent_Serialize): void {
    if (e.kind === 'files') {
      this.#pending.push(...e.files);
      if (!this.#shown) this.#show();
      else this.#showing ??= setTimeout(() => this.#show(), SHOW_MS);
      return;
    }
    this.#show();
    this.#take();
    this.#id = null;
    this.summary = e.summary;
    if (e.summary.error) {
      this.status = 'failed';
      this.error = { kind: 'failed' };
    } else this.status = e.summary.cancelled ? 'stopped' : 'done';
    if (this.status === 'done' && this.files.length > 0)
      this.#keeping = setTimeout(() => this.remember(), KEEP_MS);
    if (this.#changed.size > 0) this.#fresh();
  }

  /**
   * The search asked for takes the place of the results that showed, in one step: its own so far,
   * from its top unless it is the same search shown further ("Show more").
   */
  #take(): void {
    const next = this.#next;
    if (!next) return;
    this.#next = null;
    this.files = [];
    this.summary = null;
    this.stale = false;
    if (!next.keepFolds) {
      this.dismissed.clear();
      this.collapsed.clear();
      this.current = null;
      this.scrollTop = 0;
    }
    this.ran = { root: next.root, options: next.options };
  }

  /** What arrived goes on screen. */
  #show(): void {
    clearTimeout(this.#showing);
    this.#showing = undefined;
    if (this.#pending.length === 0) return;
    this.#take();
    this.files = merge(this.files, this.#pending);
    this.#pending = [];
    this.#shown = true;
  }

  /** "Show more": the same search, up to 100,000 lines. */
  more(): void {
    this.lines = MORE_LINES;
    void this.run();
  }

  /** "Show more" of the names. */
  moreNames(): void {
    const root = this.#root;
    if (!root) return;
    this.#namesLimit = MORE_NAMES;
    void this.#readNames(root, this.#run);
  }

  // ---- The list ----

  /** Folds or unfolds a file. */
  toggle(path: string): void {
    const key = pathKey(path);
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
  }

  get allCollapsed(): boolean {
    return this.files.length > 0 && this.files.every((f) => this.collapsed.has(pathKey(f.path)));
  }

  /** "Collapse all", or "Expand all" when everything is folded. */
  toggleAll(): void {
    if (this.allCollapsed) this.collapsed.clear();
    else for (const f of this.files) this.collapsed.add(pathKey(f.path));
  }

  /** Removes a file (`path`) or one line of it from the list; a file with nothing left goes too. */
  dismiss(path: string, line?: number): void {
    if (line === undefined) {
      this.dismissed.add(pathKey(path));
      return;
    }
    this.dismissed.add(lineKey(path, line));
    const file = this.files.find((f) => pathKey(f.path) === pathKey(path));
    if (file && file.lines.every((l) => this.dismissed.has(lineKey(path, l.line))))
      this.dismissed.add(pathKey(path));
  }

  // ---- Fresh results ----

  /** What the watcher saw in the folder. */
  changed(batch: FsChangeBatch): void {
    if (!this.ran || this.status === 'idle' || this.status === 'failed') return;
    if (batch.rescan || batch.folders.length > 0) {
      this.stale = true;
      return;
    }
    for (const c of batch.changes) this.#changed.add(c.path);
    if (this.#changed.size > FRESH_MAX) {
      this.#changed.clear();
      this.stale = true;
      return;
    }
    if (this.status === 'running') return;
    this.#freshTimer ??= setTimeout(() => this.#fresh(), FRESH_MS);
  }

  #fresh(): void {
    clearTimeout(this.#freshTimer);
    this.#freshTimer = undefined;
    const paths = [...this.#changed];
    this.#changed.clear();
    if (paths.length > 0 && !this.stale) void this.refresh(paths);
  }

  /** Searches these files again by themselves: they keep their place and folds, or leave. */
  async refresh(paths: readonly string[]): Promise<void> {
    const ran = this.ran;
    if (!ran || paths.length === 0) return;
    const run = this.#run;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const open = this.openOnly ? new Set(this.#deps.openPaths(ran.root).map(pathKey)) : null;
    const only = open ? paths.filter((p) => open.has(pathKey(p))) : [...paths];
    const options: SearchOptions = { ...ran.options, only };
    const found: FoundFile[] = [];
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      this.#deps.api
        .searchRoot(ran.root.id, options, this.#deps.overlays(ran.root), (e) => {
          if (e.kind === 'files') found.push(...e.files);
          else done();
        })
        .then((r) => {
          if ('error' in r) done();
        })
        .catch(done);
    });
    if (run !== this.#run || this.ran !== ran) return;
    this.files = replaceFiles(this.files, found, paths);
  }

  // ---- Replace ----

  /** What "Replace all", or the Replace of a file or a line, would change. */
  plan(only: { path: string; line?: number } | null = null): ReplacePlan | null {
    const ran = this.ran;
    if (!ran) return null;
    return replacePlan({
      files: this.files,
      dismissed: this.dismissed,
      blocked: (f) => this.#deps.blocked(ran.root, f),
      inEditor: (p) => this.#deps.editor(ran.root, p) !== null,
      only,
    });
  }

  /** Replaces what the plan names: editors first, then the files on disk. */
  async replace(plan: ReplacePlan): Promise<void> {
    const ran = this.ran;
    if (!ran || this.replacing || (plan.disk.length === 0 && plan.editors.length === 0)) return;
    this.replacing = true;
    const options = { ...ran.options, only: null };
    const with_ = this.replacement;
    const preserve = this.preserveCase;
    const backs: (() => boolean)[] = [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const done = new Map<string, number[]>();
    const again: string[] = [];
    let replaced = 0;
    let failed = 0;
    /** The core's undo of each part written, and the files it wrote. */
    const undoDisk: { id: number; files: number }[] = [];
    try {
      for (const e of plan.editors) {
        const editor = this.#deps.editor(ran.root, e.path);
        // A file the search read from the disk: the editor must still hold that version, unedited.
        if (!editor || (e.version !== null && !sameVersion(editor.clean(), e.version))) {
          again.push(e.path);
          continue;
        }
        const r = await this.#deps.api
          .wsReplaceText(options, with_, preserve, editor.text(), e.lines)
          .catch(() => null);
        if (r?.status !== 'ok') {
          again.push(e.path);
          continue;
        }
        const back = editor.replace(r.data.text);
        if (!back) {
          failed++;
          continue;
        }
        backs.push(back);
        replaced += r.data.replaced;
        done.set(pathKey(e.path), e.lines);
      }
      for (let at = 0; at < plan.disk.length; at += REPLACE_FILES) {
        const part = plan.disk.slice(at, at + REPLACE_FILES);
        const r = await this.#deps.api
          .wsReplace(ran.root.id, options, with_, preserve, part)
          .catch(() => null);
        if (r?.status !== 'ok') {
          failed += part.length;
          continue;
        }
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
        const lines = new Map(part.map((f) => [pathKey(f.path), f.lines]));
        let wrote = 0;
        for (const o of r.data.outcomes as ReplaceOutcome_Serialize[]) {
          if (o.error === 'conflict') again.push(o.path);
          else if (o.error) failed++;
          else {
            replaced += o.replaced;
            wrote++;
            done.set(pathKey(o.path), lines.get(pathKey(o.path)) ?? []);
          }
        }
        if (r.data.undo !== null) undoDisk.push({ id: r.data.undo, files: wrote });
      }
    } finally {
      this.replacing = false;
    }
    // Replaced lines leave without a new search; what changed meanwhile is searched again.
    if (this.ran === ran) {
      this.files = this.files.flatMap((f) => {
        const gone = done.get(pathKey(f.path));
        if (!gone) return [f];
        const lines = f.lines.filter((l) => !gone.includes(l.line));
        return lines.length > 0 ? [{ ...f, lines }] : [];
      });
      if (again.length > 0) void this.refresh(again);
    }
    this.remember();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const touched = [...new Set([...plan.disk.map((f) => f.path), ...plan.editors.map((e) => e.path)])];
    const undo =
      backs.length > 0 || undoDisk.length > 0
        ? async () => {
            let conflicts = 0;
            for (const back of [...backs].reverse()) if (!back()) conflicts++;
            for (const part of [...undoDisk].reverse()) {
              const r = await this.#deps.api.wsReplaceUndo(part.id).catch(() => null);
              if (r?.status === 'ok') conflicts += r.data.filter((o) => o.error).length;
              else conflicts += part.files;
            }
            if (conflicts > 0) this.#deps.undone({ conflicts });
            // What came back is found again.
            if (this.ran === ran) await this.refresh(touched);
          }
        : null;
    this.#deps.replaced({ replaced, files: done.size, conflicts: again.length, failed, undo });
  }
}

/** Two versions of a file are the same bytes: by their hashes when both have one, else by size and time. */
export function sameVersion(a: FileVersion | null, b: FileVersion): boolean {
  if (!a) return false;
  return a.sha256 && b.sha256 ? a.sha256 === b.sha256 : a.tag === b.tag;
}
