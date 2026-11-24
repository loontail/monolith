// The Search view's state, one per project (W4-05): the boxes and toggles, the results as
// they stream in, what the user dismissed, and the run in flight. It outlives the view (the
// context panel unmounts a view it hides), so switching to Files and back keeps the results.
// A new run cancels the old one; the core stops it within milliseconds.

import { SvelteSet } from 'svelte/reactivity';
import type { RootInfo, SearchOptions, SearchSummary_Serialize } from '$lib/ipc/bindings';
import { shortcutFor } from '$lib/keys';
import { workspace } from '$lib/workspace';
import { mergeFiles, type SearchFile, splitGlobs } from './search';

export class SearchSession {
  query = $state('');
  replacement = $state('');
  showReplace = $state(false);
  showDetails = $state(false);
  regex = $state(false);
  caseSensitive = $state(false);
  wholeWord = $state(false);
  includeIgnored = $state(false);
  include = $state('');
  exclude = $state('');
  /** The folder picked in the view's switcher (by path), or null for the default one. */
  rootPath = $state<string | null>(null);

  files = $state.raw<SearchFile[]>([]);
  summary = $state.raw<SearchSummary_Serialize | null>(null);
  running = $state(false);
  /** `invalidPattern`, or another code the run failed with. */
  error = $state<string | null>(null);
  /** What the results on screen came from: a replace uses it, not the boxes' current text. */
  ran = $state.raw<{ root: RootInfo; options: SearchOptions } | null>(null);
  readonly collapsed = new SvelteSet<string>();
  /** Dismissed files (`path`) and lines (`lineKey`). */
  readonly dismissed = new SvelteSet<string>();

  #id: number | null = null;
  #run = 0;

  options(): SearchOptions {
    return {
      pattern: this.query,
      regex: this.regex,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      include: splitGlobs(this.include),
      exclude: splitGlobs(this.exclude),
      includeIgnored: this.includeIgnored,
    };
  }

  /** Stops the run in flight, if any (its results stop arriving at once). */
  cancel(): void {
    this.#run++;
    if (this.#id !== null) void workspace.wsSearchCancel(this.#id).catch(() => undefined);
    this.#id = null;
    this.running = false;
  }

  /** Forgets the results (an empty search box). */
  clear(): void {
    this.cancel();
    this.files = [];
    this.summary = null;
    this.error = null;
    this.ran = null;
    this.dismissed.clear();
    this.collapsed.clear();
  }

  /** Searches `root` with the boxes' current options. */
  async run(root: RootInfo): Promise<void> {
    const options = this.options();
    this.clear();
    if (!options.pattern) return;
    const run = this.#run;
    this.running = true;
    this.ran = { root, options };
    let r: { id: number } | { error: string };
    try {
      r = await workspace.searchRoot(root.id, options, (event) => {
        if (run !== this.#run) return;
        if (event.kind === 'files') {
          this.files = mergeFiles(this.files, event.files);
        } else {
          this.summary = event.summary;
          this.error = event.summary.error ?? null;
          this.running = false;
          this.#id = null;
        }
      });
    } catch {
      r = { error: 'unavailable' };
    }
    if (run !== this.#run) {
      if ('id' in r) void workspace.wsSearchCancel(r.id).catch(() => undefined);
      return;
    }
    if ('error' in r) {
      this.running = false;
      this.error = r.error;
    } else if (this.running) {
      this.#id = r.id;
    }
  }
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
const sessions = new Map<string, SearchSession>();

/** The project's search (made on first use). */
export function searchSession(projectId: string): SearchSession {
  let s = sessions.get(projectId);
  if (!s) {
    s = new SearchSession();
    sessions.set(projectId, s);
  }
  return s;
}

/** Ctrl+Shift+F was pressed: the Search view focuses its box when it mounts. */
let focusRequested = false;

/** Whether the view should take the focus as it mounts (once per request). */
export function takeFocusRequest(): boolean {
  const asked = focusRequested;
  focusRequested = false;
  return asked;
}

if (typeof window !== 'undefined')
  window.addEventListener(
    'keydown',
    (event) => {
      if (shortcutFor(event, false) === 'search') focusRequested = true;
    },
    true,
  );
