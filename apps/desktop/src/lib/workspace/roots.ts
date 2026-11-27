// The root a tab's target is in (W3-06b): asked again from the core each time a view loads,
// since root ids last one run. A single file the core made a read-only root (the app's licences)
// is a root of its own for this run only; after a restart its tab says the file is gone.

import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { workspace } from './index';

/** Picked files by their path (this run only). */
const picked = new Map<string, RootInfo>();

/** The root of a picked file, while this run lasts; null for any other target. */
export function pickedRoot(target: TabTarget): RootInfo | null {
  return target.path === '' ? (picked.get(target.base.toLowerCase()) ?? null) : null;
}

/** The root that holds `target`, or null when it is no longer one of its scope's roots. */
export async function rootOf(target: TabTarget): Promise<RootInfo | null> {
  const pick = pickedRoot(target);
  if (pick) return pick;
  try {
    const roots = await workspace.wsRoots(target.scope);
    if (roots.status !== 'ok') return null;
    return roots.data.find((r) => r.path.toLowerCase() === target.base.toLowerCase()) ?? null;
  } catch {
    return null;
  }
}

/** A single file the core made a read-only root (the app's licences). */
export function pickedFile(scope: WsScope, root: RootInfo): TabTarget {
  picked.set(root.path.toLowerCase(), root);
  return { scope, base: root.path, path: '' };
}
