// The problems of the app (docs/design/redesign/shell.md 2.16): what keeps it from working as it
// should, each worded and given its place. What needs the user now stands in the strip over the
// content; the rest is listed in Settings › About, the debug overrides of a debug build there too.
// Each has at most one action. A strip that is closed stays closed for this run, unless what it says
// goes and comes back. A setting that was not saved has its strip only while Settings is closed: in
// Settings its row says so (accounts-settings.md 5.1).

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import type { AppWarning, WarningCode } from '$lib/ipc/client';
import type { RuntimeWarning } from '$lib/runtime/types';

/** `strip` over the content; `about` and `dev` (debug builds only) in Settings › About. */
export type ProblemLevel = 'strip' | 'about' | 'dev';
/**
 * "Open logs"; or "Try again", which reads everything the core did not answer again (`again`), or
 * saves the settings that were not saved again (`save`).
 */
export type ProblemAction = 'logs' | 'again' | 'save';

export interface Problem {
  /** The same for the run, so a closed strip stays closed. */
  readonly id: string;
  readonly level: ProblemLevel;
  readonly key: MessageKey;
  readonly params?: Params;
  readonly action: ProblemAction | null;
}

interface Place {
  readonly level: ProblemLevel;
  readonly key: MessageKey;
  readonly action: ProblemAction | null;
}

/** The startup warnings of the core (`AppInfo.warnings`). */
export const APP_PROBLEMS: Readonly<Record<WarningCode, Place>> = {
  settingsNotSaved: { level: 'strip', key: 'shell.problem.settingsNotSaved', action: null },
  storageFailed: { level: 'strip', key: 'shell.problem.storageFailed', action: 'logs' },
  foldersNotProtected: { level: 'about', key: 'shell.problem.foldersNotProtected', action: 'logs' },
  loggingDegraded: { level: 'about', key: 'shell.problem.loggingDegraded', action: null },
};

/** The runtime's warnings (`cli_runtime`, src-tauri/src/runtime.rs), by their code. */
export const RUNTIME_PROBLEMS: Readonly<Record<string, Place>> = {
  databaseUnavailable: { level: 'strip', key: 'shell.problem.databaseUnavailable', action: 'logs' },
  bridgeUnavailable: { level: 'about', key: 'shell.problem.bridgeUnavailable', action: 'logs' },
  identityUnavailable: { level: 'about', key: 'shell.problem.identityUnavailable', action: 'logs' },
  bundledConptyMissing: { level: 'about', key: 'shell.problem.bundledConptyMissing', action: null },
  relayMissing: { level: 'about', key: 'shell.problem.relayMissing', action: null },
  relayNotInstalled: { level: 'about', key: 'shell.problem.relayNotInstalled', action: 'logs' },
  providerVariablesIgnored: { level: 'about', key: 'shell.problem.providerVariablesIgnored', action: null },
  parentSessionMarkers: { level: 'about', key: 'shell.problem.parentSessionMarkers', action: null },
  devCliOverride: { level: 'dev', key: 'shell.problem.devCliOverride', action: null },
  devCliOverrideRefused: { level: 'dev', key: 'shell.problem.devCliOverrideRefused', action: null },
  devFakeKnobs: { level: 'dev', key: 'shell.problem.devFakeKnobs', action: null },
  devElicitationHookOff: { level: 'dev', key: 'shell.problem.devElicitationHookOff', action: null },
};

/** What the problems are made of. */
export interface ProblemFacts {
  readonly warnings: readonly AppWarning[];
  readonly runtime: readonly RuntimeWarning[];
  /** The core did not answer at all. */
  readonly unreachable: boolean;
  /** Why the last setting that could not be saved was not. */
  readonly saveError: string | null;
  /** How many changes were not saved so far: the next one is news of its own. */
  readonly saveFailures: number;
  /** The Settings window is open. */
  readonly settingsOpen: boolean;
  readonly debugBuild: boolean;
}

/** Every problem, the strip's first; one the window cannot word still has its place in About. */
export function problemsOf(facts: ProblemFacts): Problem[] {
  const list: Problem[] = [];
  if (facts.unreachable)
    list.push({ id: 'unreachable', level: 'strip', key: 'shell.problem.unreachable', action: 'again' });
  for (const { code } of facts.warnings) {
    const place = APP_PROBLEMS[code];
    // An unknown code of a newer core says nothing the window could word.
    if (place) list.push({ id: code, ...place });
  }
  for (const { code, detail } of facts.runtime) {
    const place = RUNTIME_PROBLEMS[code];
    const params = { code, detail: detail ?? '' };
    list.push(
      place
        ? { id: `runtime:${code}`, ...place, params }
        : { id: `runtime:${code}`, level: 'about', key: 'shell.problem.other', params, action: null },
    );
  }
  if (facts.saveError !== null && !facts.settingsOpen)
    list.push({
      id: `setting:${facts.saveFailures}`,
      level: 'strip',
      key: 'shell.problem.notSaved',
      params: { message: facts.saveError },
      action: 'save',
    });
  // The database's own problem says the same as the memory store's: only the first is shown.
  const stored = ['storageFailed', 'runtime:databaseUnavailable', 'settingsNotSaved'];
  const first = stored.find((id) => list.some((p) => p.id === id));
  const shown = list.filter((p) => !stored.includes(p.id) || p.id === first);
  const levels: readonly ProblemLevel[] = ['strip', 'about', 'dev'];
  return shown
    .filter((p) => p.level !== 'dev' || facts.debugBuild)
    .sort((a, b) => levels.indexOf(a.level) - levels.indexOf(b.level));
}

export class ProblemsStore {
  readonly #facts: () => ProblemFacts;
  /** The strips closed this run. */
  readonly #closed = new SvelteSet<string>();

  readonly all: readonly Problem[] = $derived.by(() => problemsOf(this.#facts()));
  /** Over the content, until closed. */
  readonly strip: readonly Problem[] = $derived(
    this.all.filter((p) => p.level === 'strip' && !this.#closed.has(p.id)),
  );
  /** Settings › About. */
  readonly about: readonly Problem[] = $derived(this.all.filter((p) => p.level !== 'strip'));

  constructor(facts: () => ProblemFacts) {
    this.#facts = facts;
  }

  /** The strip's x: gone for this run, unless it goes and comes back (`follow`). */
  close(id: string): void {
    this.#closed.add(id);
  }

  /**
   * What is no problem any more is news when it is one again: the strip forgets it was closed. A
   * setting's problem that Settings hides while it is open is still one.
   */
  follow(): void {
    const ids = problemsOf({ ...this.#facts(), settingsOpen: false }).map((p) => p.id);
    untrack(() => {
      for (const id of [...this.#closed]) if (!ids.includes(id)) this.#closed.delete(id);
    });
  }
}
