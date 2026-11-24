// The UI's way to the workspace commands (W3-06a's roots, listings, path resolution and
// text; W3-14's writes and file operations): the generated bindings behind a swappable
// target, like `api` in $lib/ipc/client, so the dev mocks and tests can stand in. Every
// call goes through the core's guard; nothing here builds a path the core did not hand out.

import { Channel } from '@tauri-apps/api/core';
import {
  commands,
  type FileAccess,
  type FileVersion,
  type FsChangeBatch,
  type RootId,
  type TextMeta,
} from '$lib/ipc/bindings';

export type WorkspaceApi = Pick<
  typeof commands,
  | 'wsRoots'
  | 'fsList'
  | 'fsResolve'
  | 'fsStat'
  | 'fsReadText'
  | 'fsOpenText'
  | 'fsAccess'
  | 'fsWriteText'
  | 'fsCreate'
  | 'fsRename'
  | 'fsCopy'
  | 'fsTrash'
  | 'wsUnwatch'
  | 'openExternal'
> & {
  /** `ws_watch` with its channel: `onBatch` hears the root's changes; the watch id, or null. */
  watchRoot(root: RootId, onBatch: (batch: FsChangeBatch) => void): Promise<number | null>;
};

async function watchRoot(root: RootId, onBatch: (batch: FsChangeBatch) => void): Promise<number | null> {
  const channel = new Channel<FsChangeBatch>();
  channel.onmessage = onBatch;
  const r = await commands.wsWatch(root, channel);
  return r.status === 'ok' ? r.data : null;
}

/** What `fs_open_text` returns: the editor's file in one raw body (W3-14). */
export interface OpenedText {
  text: string;
  meta: TextMeta;
  version: FileVersion;
  access: FileAccess;
}

/** Splits `fs_open_text`'s body: a little-endian u32 length, the JSON header, the UTF-8 text. */
export function parseOpenedText(body: ArrayBuffer): OpenedText {
  const view = new DataView(body);
  const length = view.getUint32(0, true);
  const decoder = new TextDecoder('utf-8');
  const header = JSON.parse(decoder.decode(new Uint8Array(body, 4, length))) as Omit<OpenedText, 'text'>;
  const text = decoder.decode(new Uint8Array(body, 4 + length));
  return { ...header, text };
}

/** Builds such a body (the dev mocks and tests). */
export function openedTextBody(file: OpenedText): ArrayBuffer {
  const encoder = new TextEncoder();
  const header = encoder.encode(
    JSON.stringify({ meta: file.meta, version: file.version, access: file.access }),
  );
  const text = encoder.encode(file.text);
  const out = new Uint8Array(4 + header.length + text.length);
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  out.set(text, 4 + header.length);
  return out.buffer;
}

/** The bindings themselves. */
export const workspaceBindings: WorkspaceApi = { ...commands, watchRoot };

let target: WorkspaceApi = workspaceBindings;

/** Forwards every call to the current target (the bindings, or the dev mocks). */
export const workspace: WorkspaceApi = new Proxy({} as WorkspaceApi, {
  get: (_, key) => target[key as keyof WorkspaceApi],
});

/** Replaces what `workspace` calls (the dev mocks and tests only). */
export function useWorkspace(next: WorkspaceApi): void {
  target = next;
}
