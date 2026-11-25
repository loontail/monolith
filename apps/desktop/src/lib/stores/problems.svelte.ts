// What is wrong with the app itself (docs/design/redesign/shell.md 2.16), in one list: what the core
// said at its start, what the runtime warns of, a core that does not answer, a setting that was not
// saved. `strip`: the user's work is affected; it stands over the content, until it is closed.
// `about`: Settings, About, "Problems". `dev`: the same, in development builds.

import { SvelteSet } from 'svelte/reactivity';
import type { AppInfo, SettingKey, WarningCode } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { RuntimeWarning } from '$lib/runtime/types';

export type ProblemLevel = 'strip' | 'about' | 'dev';

export interface Problem {
  readonly id: string;
  readonly level: ProblemLevel;
  readonly text: MessageKey;
  readonly params: Readonly<Record<string, string>>;
  /** What can be done about it: read the logs, try again. */
  readonly action: 'logs' | 'again' | null;
}

const APP: Readonly<Record<WarningCode, Pick<Problem, 'level' | 'text' | 'action'>>> = {
  settingsNotSaved: { level: 'strip', text: 'shell.problem.settingsNotSaved', action: 'logs' },
  storageFailed: { level: 'strip', text: 'shell.problem.storageFailed', action: 'logs' },
  foldersNotProtected: { level: 'about', text: 'shell.problem.foldersNotProtected', action: 'logs' },
  loggingDegraded: { level: 'about', text: 'shell.problem.loggingDegraded', action: null },
};

const RUNTIME: Readonly<Record<string, Pick<Problem, 'level' | 'text' | 'action'>>> = {
  bridgeUnavailable: { level: 'about', text: 'shell.problem.bridgeUnavailable', action: 'logs' },
  bundledConptyMissing: { level: 'about', text: 'shell.problem.bundledConptyMissing', action: null },
  providerVariablesIgnored: {
    level: 'about',
    text: 'shell.problem.providerVariablesIgnored',
    action: null,
  },
  parentSessionMarkers: { level: 'about', text: 'shell.problem.parentSessionMarkers', action: null },
  databaseUnavailable: { level: 'strip', text: 'shell.problem.storageFailed', action: 'logs' },
  devCliOverride: { level: 'dev', text: 'shell.problem.devCliOverride', action: null },
  devCliOverrideRefused: { level: 'dev', text: 'shell.problem.devCliOverrideRefused', action: null },
  devFakeKnobs: { level: 'dev', text: 'shell.problem.devFakeKnobs', action: null },
  devElicitationHookOff: { level: 'dev', text: 'shell.problem.devElicitationHookOff', action: null },
};

export interface ProblemDeps {
  info(): AppInfo | null;
  unreachable(): boolean;
  runtime(): readonly RuntimeWarning[];
  /** Why settings were not saved. */
  notSaved(): ReadonlyMap<SettingKey, string>;
  /** How many changes were not saved so far. */
  failures(): number;
}

/** The core kept nothing: what the runtime says of it then is the same fact. */
const NOT_KEPT: readonly WarningCode[] = ['storageFailed', 'settingsNotSaved'];

export class ProblemStore {
  readonly #deps: ProblemDeps;

  constructor(deps: ProblemDeps) {
    this.#deps = deps;
  }

  readonly list: readonly Problem[] = $derived.by(() => {
    const info = this.#deps.info();
    const list: Problem[] = (info?.warnings ?? []).map((w) => ({ id: w.code, params: {}, ...APP[w.code] }));
    const told = info?.warnings.some((w) => NOT_KEPT.includes(w.code)) ?? false;
    for (const w of this.#deps.runtime()) {
      if (told && w.code === 'databaseUnavailable') continue;
      const known = RUNTIME[w.code];
      list.push({
        id: `runtime-${w.code}`,
        params: { code: w.code, detail: w.detail ?? '' },
        ...(known ?? { level: 'about', text: 'shell.problem.other', action: null }),
      });
    }
    if (this.#deps.unreachable())
      list.push({
        id: 'unreachable',
        level: 'strip',
        text: 'shell.problem.unreachable',
        params: {},
        action: 'again',
      });
    const reason = [...this.#deps.notSaved().values()].at(-1);
    if (reason !== undefined)
      list.push({
        // The next change that is not saved is a problem of its own.
        id: `notSaved:${this.#deps.failures()}`,
        level: 'strip',
        text: 'shell.problem.notSaved',
        params: { message: reason },
        action: 'again',
      });
    return list.filter((p) => p.level !== 'dev' || info?.debug === true);
  });

  of(...levels: readonly ProblemLevel[]): readonly Problem[] {
    return this.list.filter((p) => levels.includes(p.level));
  }

  // ---- The strip ----

  readonly #closed = new SvelteSet<string>();

  /** What the strip says: the problems of its level that were not closed. */
  get shown(): readonly Problem[] {
    return this.of('strip').filter((p) => !this.#closed.has(p.id));
  }

  /** Closed for this run, unless it goes and comes back (`follow`). */
  close(id: string): void {
    this.#closed.add(id);
  }

  /** What is no problem any more is news when it is one again. */
  follow(): void {
    const ids = this.list.map((p) => p.id);
    for (const id of this.#closed) if (!ids.includes(id)) this.#closed.delete(id);
  }
}
