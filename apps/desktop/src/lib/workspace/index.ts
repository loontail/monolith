// The UI's way to W3-06a's workspace commands (roots, listings, path resolution, text): the
// generated bindings behind a swappable target, like `api` in $lib/ipc/client, so the dev
// mocks and tests can stand in. Every call goes through the core's guard; nothing here
// builds a path the core did not hand out.

import { commands } from '$lib/ipc/bindings';

export type WorkspaceApi = Pick<
  typeof commands,
  'wsRoots' | 'fsList' | 'fsResolve' | 'fsStat' | 'fsReadText'
>;

let target: WorkspaceApi = commands;

/** Forwards every call to the current target (the bindings, or the dev mocks). */
export const workspace: WorkspaceApi = new Proxy({} as WorkspaceApi, {
  get: (_, key) => target[key as keyof WorkspaceApi],
});

/** Replaces what `workspace` calls (the dev mocks and tests only). */
export function useWorkspace(next: WorkspaceApi): void {
  target = next;
}

/** The bindings themselves. */
export const workspaceBindings: WorkspaceApi = commands;
