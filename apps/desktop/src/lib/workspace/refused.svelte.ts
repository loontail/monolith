// Why a project's own folder shows no files: the core refuses some folders as workspace roots
// (Monolith's data folder, protected places; ADR 0012) and leaves out one that is gone. The
// project views ask here and say it, instead of showing nothing.

import type { RootRefusal } from '$lib/ipc/bindings';
import { workspace } from './index';

export class Refusals {
  /** By project: the reason, or null while its folder is a root. Missing: not asked yet. */
  #reasons = $state<Record<string, RootRefusal | null>>({});

  /** Why the project's folder is not a root; null when it is one, or when not asked yet. */
  of(projectId: string | null | undefined): RootRefusal | null {
    return projectId ? (this.#reasons[projectId] ?? null) : null;
  }

  /** Asks the core (again). What was known stays when the core does not answer. */
  async check(projectId: string): Promise<void> {
    try {
      const r = await workspace.wsRefusedRoots({ kind: 'project', id: projectId });
      if (r.status !== 'ok') return;
      this.#reasons[projectId] = r.data.find((folder) => folder.kind === 'project')?.reason ?? null;
    } catch {
      // No core (a test): nothing to say.
    }
  }
}

export const refusals = new Refusals();
