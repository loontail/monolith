// The UI's way to W3-06a's workspace commands (roots, listings, path resolution, text): the
// generated bindings behind a swappable target, like `api` in $lib/ipc/client, so the dev
// mocks and tests can stand in. Every call goes through the core's guard; nothing here
// builds a path the core did not hand out.
//
// W3-06b: the previews' reads (ranges, line indexes, table pages, watching), the picked
// file, `open_external`, and the `dardanus-fs` address of a root's file.

import type { RootInfo } from '$lib/ipc/bindings';
import { commands } from '$lib/ipc/bindings';

export type WorkspaceApi = Pick<
  typeof commands,
  | 'wsRoots'
  | 'fsList'
  | 'fsResolve'
  | 'fsStat'
  | 'fsReadText'
  | 'fsReadRange'
  | 'fsLineIndex'
  | 'fsReadLines'
  | 'fsTablePage'
  | 'wsWatch'
  | 'wsUnwatch'
  | 'wsPickFile'
  | 'openExternal'
  // W4-01: capability URLs for viewer frames, and whether those frames can show.
  | 'fsCapabilityUrl'
  | 'fsCapabilityRevoke'
  | 'viewerStatus'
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

/** A root as the file addresses need it. */
export type FileRoot = Pick<RootInfo, 'id' | 'fileBase' | 'thumbBase'>;

/** Each path segment percent-encoded, joined with `/` (the protocol decodes the whole path). */
export function encodePath(path: string): string {
  return path
    .split('/')
    .filter((part) => part !== '')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

/** Builds a file's `dardanus-fs` address (the dev mocks swap it for data addresses). */
type FileUrls = (root: FileRoot, path: string, thumbWidth: number | null) => string | null;

const protocolUrls: FileUrls = (root, path, width) => {
  const base = width === null ? root.fileBase : root.thumbBase;
  if (!base.startsWith('http://dardanus-fs.localhost/')) return null;
  return `${base}${encodePath(path)}${width === null ? '' : `?w=${width}`}`;
};

let urls: FileUrls = protocolUrls;

/** Replaces how file addresses are built (the dev mocks only). */
export function useFileUrls(next: FileUrls | null): void {
  urls = next ?? protocolUrls;
}

/**
 * The address the webview loads a root's file from (`/r/`, Range-capable): only for a root
 * the core handed out, never a path the page made up. Null when the root has no address.
 */
export function fileUrl(root: FileRoot, path: string): string | null {
  return urls(root, path, null);
}

/** A PNG thumbnail of an image in a root (`/t/`, 16-1024 px wide). */
export function thumbUrl(root: FileRoot, path: string, width = 320): string | null {
  return urls(root, path, Math.min(1024, Math.max(16, Math.round(width))));
}
