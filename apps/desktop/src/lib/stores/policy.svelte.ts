// The managed policy views the UI shows (docs/design/policy.md): one per profile, and per
// profile and project for an open chat or the home composer. A view is read on first use
// (`ensure`) and then follows the core's `policy-changed` events. Read-only: nothing here
// writes a setting or offers another account (C5, C8).

import { SvelteMap } from 'svelte/reactivity';
import { autoOff, rulesOff, viewKey } from '$lib/policy/model';
import type { Runtime } from '$lib/runtime/ports';
import type { PolicyView, ProfileId, ProjectId } from '$lib/runtime/types';

export class PolicyStore {
  readonly views = new SvelteMap<string, PolicyView>();
  /** Views already asked for (not shown, so not reactive). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #asked = new Set<string>();
  #stop: (() => void) | null = null;
  #rt: () => Runtime;

  constructor(rt: () => Runtime) {
    this.#rt = rt;
  }

  /** The view of a profile (and project), once read; null before. */
  view(profileId: ProfileId | null, projectId: ProjectId | null = null): PolicyView | null {
    return profileId ? (this.views.get(viewKey(profileId, projectId)) ?? null) : null;
  }

  /** Reads a view once (later changes arrive as events). */
  async ensure(profileId: ProfileId | null, projectId: ProjectId | null = null): Promise<void> {
    if (!profileId) return;
    const key = viewKey(profileId, projectId);
    if (this.#asked.has(key)) return;
    this.#asked.add(key);
    this.#listen();
    const result = await this.#rt().policy.view(profileId, projectId);
    if (result.status === 'ok') this.views.set(key, result.data);
    // Not readable now (no runtime, a removed profile): asked again on the next use.
    else this.#asked.delete(key);
  }

  /** A watched view changed (the `policy-changed` event). */
  apply(view: PolicyView): void {
    this.views.set(viewKey(view.profileId, view.projectId ?? null), view);
  }

  /** Auto is turned off by policy for this profile (and project). */
  autoOff(profileId: ProfileId | null, projectId: ProjectId | null = null): boolean {
    return autoOff(this.view(profileId, projectId)) || autoOff(this.view(profileId));
  }

  /** Cards offer no rule-saving options for this profile (and project). */
  rulesOff(profileId: ProfileId | null, projectId: ProjectId | null = null): boolean {
    return rulesOff(this.view(profileId, projectId)) || rulesOff(this.view(profileId));
  }

  #listen(): void {
    if (this.#stop) return;
    this.#stop = this.#rt().policy.onChanged((view) => this.apply(view));
  }
}
