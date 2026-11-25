// What is wrong with the app itself (docs/design/redesign/shell.md 2.16), in one list: what the core
// said at its start, what the runtime warns of, a core that does not answer, a setting that was not
// saved. `strip`: the user's work is affected; it stands over the window while Settings is closed.
// `about`: Settings, About, "Problems". `dev`: the same, in development builds.

import type { AppInfo, SettingKey, WarningCode } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { RuntimeWarning } from '$lib/runtime/types';

export type ProblemLevel = 'strip' | 'about' | 'dev';

export interface Problem {
  readonly id: string;
  readonly level: ProblemLevel;
  readonly text: MessageKey;
  readonly params: Readonly<Record<string, string>>;
  /** What can be done about it. */
  readonly action: 'logs' | null;
}

const APP: Readonly<Record<WarningCode, Pick<Problem, 'level' | 'text' | 'action'>>> = {
  settingsNotSaved: { level: 'strip', text: 'warning.settingsNotSaved', action: null },
  storageFailed: { level: 'strip', text: 'warning.storageFailed', action: 'logs' },
  foldersNotProtected: { level: 'about', text: 'warning.foldersNotProtected', action: 'logs' },
  loggingDegraded: { level: 'about', text: 'warning.loggingDegraded', action: null },
};

const RUNTIME: Readonly<Record<string, Pick<Problem, 'level' | 'text' | 'action'>>> = {
  bridgeUnavailable: { level: 'about', text: 'warning.runtime.bridgeUnavailable', action: 'logs' },
  relayMissing: { level: 'about', text: 'warning.runtime.relayMissing', action: null },
  bundledConptyMissing: { level: 'about', text: 'warning.runtime.bundledConptyMissing', action: null },
  providerVariablesIgnored: {
    level: 'about',
    text: 'warning.runtime.providerVariablesIgnored',
    action: null,
  },
  parentSessionMarkers: { level: 'about', text: 'warning.runtime.parentSessionMarkers', action: null },
  databaseUnavailable: { level: 'about', text: 'warning.runtime.databaseUnavailable', action: 'logs' },
  devCliOverride: { level: 'dev', text: 'warning.runtime.devCliOverride', action: null },
  devCliOverrideRefused: { level: 'dev', text: 'warning.runtime.devCliOverrideRefused', action: null },
  devFakeKnobs: { level: 'dev', text: 'warning.runtime.devFakeKnobs', action: null },
  devElicitationHookOff: { level: 'dev', text: 'warning.runtime.devElicitationHookOff', action: null },
};

export interface ProblemDeps {
  info(): AppInfo | null;
  unreachable(): boolean;
  runtime(): readonly RuntimeWarning[];
  /** Why settings were not saved. */
  notSaved(): ReadonlyMap<SettingKey, string>;
}

export class ProblemStore {
  readonly #deps: ProblemDeps;

  constructor(deps: ProblemDeps) {
    this.#deps = deps;
  }

  readonly list: readonly Problem[] = $derived.by(() => {
    const info = this.#deps.info();
    const list: Problem[] = (info?.warnings ?? []).map((w) => ({ id: w.code, params: {}, ...APP[w.code] }));
    for (const w of this.#deps.runtime()) {
      const known = RUNTIME[w.code];
      list.push({
        id: `runtime-${w.code}`,
        params: { code: w.code, detail: w.detail ?? '' },
        ...(known ?? { level: 'about', text: 'warning.runtime.other', action: null }),
      });
    }
    if (this.#deps.unreachable())
      list.push({
        id: 'unreachable',
        level: 'strip',
        text: 'warning.backendUnavailable',
        params: {},
        action: null,
      });
    const reason = [...this.#deps.notSaved().values()].at(-1);
    if (reason !== undefined)
      list.push({
        id: 'notSaved',
        level: 'strip',
        text: 'warning.saveFailed',
        params: { message: reason },
        action: null,
      });
    return list.filter((p) => p.level !== 'dev' || info?.debug === true);
  });

  of(...levels: readonly ProblemLevel[]): readonly Problem[] {
    return this.list.filter((p) => levels.includes(p.level));
  }
}
