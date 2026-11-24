// Where a path of a chat row is (W3-06b): what the chat's resolver already knows, at once
// (also when rendered on the server in tests), else its answer once the batch that holds
// this path came back. Called while a component is set up.

import type { Resolved } from '$lib/workspace/links';
import type { ChatPaths } from './paths';

export interface ResolvedPath {
  /** Undefined while asking; null when the path is not in the chat's roots. */
  readonly value: Resolved | null | undefined;
}

export function resolvedPath(paths: ChatPaths | undefined, path: () => string | null): ResolvedPath {
  const peeked = $derived.by(() => {
    const p = path();
    return paths && p ? paths.peek(p) : undefined;
  });
  let asked = $state.raw<{ path: string; value: Resolved | null } | null>(null);
  $effect(() => {
    const p = path();
    if (!paths || !p || peeked !== undefined) return;
    let alive = true;
    void paths.resolve(p).then((value) => {
      if (alive) asked = { path: p, value };
    });
    return () => {
      alive = false;
    };
  });
  return {
    get value() {
      if (peeked !== undefined) return peeked;
      const p = path();
      return asked && asked.path === p ? asked.value : undefined;
    },
  };
}
