// The account Settings, Tools and Permissions are about (docs/design/redesign/context-tools.md 2.7): the
// open chat's when Settings opens, else the one picked last in this window, else the first. Picking
// one changes what both pages show and nothing else.

import type { ProfileId, ProfileView } from '$lib/runtime/types';

export interface SettingsAccountDeps {
  /** The accounts there are. */
  accounts: () => readonly ProfileView[];
  /** The account of the open chat. */
  chat: () => ProfileId | null;
}

export class SettingsAccountStore {
  readonly #deps: SettingsAccountDeps;
  /** Picked since Settings opened. */
  #picked = $state<ProfileId | null>(null);
  #last = $state<ProfileId | null>(null);

  constructor(deps: SettingsAccountDeps) {
    this.#deps = deps;
  }

  /** The account the pages show; null without accounts. */
  get current(): ProfileView | null {
    const all = this.#deps.accounts();
    for (const id of [this.#picked, this.#deps.chat(), this.#last]) {
      const found = all.find((v) => v.profile.id === id);
      if (found) return found;
    }
    return all[0] ?? null;
  }

  pick(id: ProfileId): void {
    this.#picked = id;
    this.#last = id;
  }

  /** Settings closed. */
  closed(): void {
    this.#picked = null;
  }
}
