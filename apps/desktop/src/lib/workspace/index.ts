// The UI's way to the workspace commands (roots, listings, path resolution and
// text; writes and file operations): the generated bindings behind a swappable
// target, like `api` in $lib/ipc/client, so the dev mocks and tests can stand in. Every
// call goes through the core's guard; nothing here builds a path the core did not hand out.
//
// The previews' reads (ranges, line indexes, table pages, watching), the picked
// file, Show in Explorer (`fs_reveal`), and the `monolith-fs` address of a root's file.
//
// Quick open over the root's file index, find in files streamed over a channel
// (`searchRoot`, with the unsaved text of open editors), its cancel, and replace on the user's
// click with its undo, in files or in a text the editor holds.
//
// Archives on the user's action: extract, add, compress (with a password), changes inside an
// archive and its password, with their progress over a channel (`runArchive`), Stop, Undo, and the
// folder dialog of Extract to….

import { Channel } from '@tauri-apps/api/core';
import { schemeOrigin } from '$lib/platform';
import {
  type ArchiveDone,
  type ArchiveEdit,
  type ArchiveEvent,
  type ArchiveRun_Serialize,
  type Clash,
  commands,
  type CreateFormat,
  type ExtractSpec,
  type FileAccess,
  type FileVersion,
  type FsChangeBatch,
  type NewLock,
  type RootId,
  type RootInfo,
  type SearchEvent_Serialize,
  type SearchOptions,
  type SearchOverlay,
  type TextMeta,
} from '$lib/ipc/bindings';

export type WorkspaceApi = Pick<
  typeof commands,
  | 'wsRoots'
  | 'wsRefusedRoots'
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
  // Show in Explorer.
  | 'fsReveal'
  | 'fsOpenText'
  | 'fsAccess'
  | 'fsWriteText'
  // An unsaved new file into a folder of its project, and the drafts of unsaved text.
  | 'wsSaveAs'
  | 'draftPut'
  | 'draftList'
  | 'draftRead'
  | 'draftDelete'
  | 'fsCreate'
  | 'fsRename'
  | 'fsCopy'
  | 'fsTrash'
  // The folders a merge emptied, removed while empty.
  | 'fsRemoveEmptied'
  | 'wsQuickOpen'
  | 'wsSearchCancel'
  | 'wsReplace'
  | 'wsReplaceUndo'
  | 'wsReplaceText'
  // Capability URLs for viewer frames, and whether those frames can show.
  | 'fsCapabilityUrl'
  | 'fsCapabilityRevoke'
  | 'viewerStatus'
  // Previews of spreadsheets, databases, documents, books, notebooks, archives and
  // fonts, and the user's LibreOffice (on a click).
  | 'previewTables'
  | 'previewTablePage'
  | 'previewArchive'
  | 'previewArchiveEntry'
  | 'previewDocument'
  | 'previewPart'
  | 'previewEpub'
  | 'previewEpubChapter'
  | 'previewNotebook'
  | 'previewFont'
  | 'previewTree'
  | 'previewRelease'
  | 'officeStatus'
  | 'officeConvert'
  | 'officeDiscard'
  // Archive operations: Stop, Undo, and the folder dialog of Extract to…; an encrypted archive's
  // password, kept in the core's memory while its tab is open.
  | 'archiveStop'
  | 'archiveUndo'
  | 'archivePickFolder'
  | 'archiveUnlock'
  | 'archiveLock'
> & {
  /**
   * An archive operation with its progress: `onEvent` hears `started` (the id Stop takes) and
   * the progress. The result, or the error's code.
   */
  runArchive(job: ArchiveJob, onEvent: (event: ArchiveEvent) => void): Promise<ArchiveOutcome>;
  /** `ws_watch` with its channel: `onBatch` hears the root's changes; the watch id, or null. */
  watchRoot(root: RootId, onBatch: (batch: FsChangeBatch) => void): Promise<number | null>;
  /**
   * `ws_search` with its channel: `onEvent` hears the batches and then `done`. The search id, or
   * the error's code (`invalidPattern`, `multiline`, `invalidInclude`, `invalidExclude`, ...) and
   * its reason (the regex engine's words, never the pattern).
   */
  searchRoot(
    root: RootId,
    options: SearchOptions,
    overlays: SearchOverlay[],
    onEvent: (event: SearchEvent_Serialize) => void,
  ): Promise<{ id: number } | { error: string; reason: string }>;
};

/** What an archive operation does. */
export type ArchiveJob =
  | { kind: 'extract'; spec: ExtractSpec }
  | { kind: 'add'; root: RootId; path: string; from: RootId; sources: string[]; into: string; clash: Clash }
  | { kind: 'create'; root: RootId; paths: string[]; format: CreateFormat; lock: NewLock | null }
  | { kind: 'edit'; root: RootId; path: string; edits: ArchiveEdit[]; clash: Clash }
  /** A password set or changed (`password`), or removed (null). */
  | { kind: 'password'; root: RootId; path: string; password: string | null; names: boolean };

/** How an archive operation ended: its run (a plan to ask about, or what it did), or an error code. */
export type ArchiveOutcome = { ok: true; run: ArchiveRun_Serialize } | { ok: false; code: string };

async function runArchive(job: ArchiveJob, onEvent: (event: ArchiveEvent) => void): Promise<ArchiveOutcome> {
  const channel = new Channel<ArchiveEvent>();
  channel.onmessage = onEvent;
  const fail = (e: { code: string | null; kind: string }) => ({ ok: false as const, code: e.code ?? e.kind });
  if (job.kind === 'create' || job.kind === 'password') {
    const r =
      job.kind === 'create'
        ? await commands.archiveCreate(job.root, job.paths, job.format, job.lock, channel)
        : await commands.archivePassword(job.root, job.path, job.password, job.names, channel);
    return r.status === 'ok'
      ? { ok: true, run: { kind: 'done', done: r.data as ArchiveDone } }
      : fail(r.error);
  }
  const r =
    job.kind === 'extract'
      ? await commands.archiveExtract(job.spec, channel)
      : job.kind === 'edit'
        ? await commands.archiveEdit(job.root, job.path, job.edits, job.clash, channel)
        : await commands.archiveAdd(job.root, job.path, job.from, job.sources, job.into, job.clash, channel);
  return r.status === 'ok' ? { ok: true, run: r.data } : fail(r.error);
}

async function watchRoot(root: RootId, onBatch: (batch: FsChangeBatch) => void): Promise<number | null> {
  const channel = new Channel<FsChangeBatch>();
  channel.onmessage = onBatch;
  const r = await commands.wsWatch(root, channel);
  return r.status === 'ok' ? r.data : null;
}

async function searchRoot(
  root: RootId,
  options: SearchOptions,
  overlays: SearchOverlay[],
  onEvent: (event: SearchEvent_Serialize) => void,
): Promise<{ id: number } | { error: string; reason: string }> {
  const channel = new Channel<SearchEvent_Serialize>();
  channel.onmessage = onEvent;
  const r = await commands.wsSearch(root, options, overlays, channel as never);
  return r.status === 'ok'
    ? { id: r.data }
    : { error: r.error.code ?? r.error.kind, reason: r.error.message };
}

/** What `fs_open_text` returns: the editor's file in one raw body. */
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
export const workspaceBindings: WorkspaceApi = { ...commands, watchRoot, searchRoot, runArchive };

let target: WorkspaceApi = workspaceBindings;

/** Forwards every call to the current target (the bindings, or the dev mocks). */
export const workspace: WorkspaceApi = new Proxy({} as WorkspaceApi, {
  get: (_, key) => target[key as keyof WorkspaceApi],
});

/** Replaces what `workspace` calls (the dev mocks and tests only). */
export function useWorkspace(next: WorkspaceApi): void {
  target = next;
}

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

/** Builds a file's `monolith-fs` address (the dev mocks swap it for data addresses). */
type FileUrls = (root: FileRoot, path: string, thumbWidth: number | null) => string | null;

const protocolUrls: FileUrls = (root, path, width) => {
  const base = width === null ? root.fileBase : root.thumbBase;
  if (!base.startsWith(`${schemeOrigin('monolith-fs')}/`)) return null;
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

/**
 * A picture the webview does not draw itself (TIFF, TGA, DDS, QOI, PNM, HDR, EXR, PSD), drawn by
 * the core as PNG, no side above 4096.
 */
export function pictureUrl(root: FileRoot, path: string): string | null {
  return urls(root, path, 4096);
}

/** A PNG thumbnail of an image in a root (`/t/`, 16-1024 px wide). */
export function thumbUrl(root: FileRoot, path: string, width = 320): string | null {
  return urls(root, path, Math.min(1024, Math.max(16, Math.round(width))));
}
