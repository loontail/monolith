// Edits from a language server (W4-10: rename, code actions, `workspace/applyEdit`). A server
// never writes: its `WorkspaceEdit` becomes a plan, the user sees the plan as a preview list,
// and only their Apply click writes it.
//
// - Planning maps every URI into the folder's roots through the core's guard (`fs_resolve`).
//   One URI outside them, a file operation (create, rename, delete), a read-only or lossy file
//   or a malformed edit list refuses the whole edit: nothing of it is applied.
// - Open files get the edits as one undoable change in their buffer (saved by W3-14's
//   version-checked save, or autosave). Other files are read when the plan is made and
//   written with `fs_write_text` against that version: a file that changed since the preview
//   is not written (`conflict`).
// - Before anything is applied, every buffer and every file is checked against what the
//   preview showed; one change refuses the whole apply.

import type { Text } from '@codemirror/state';
import type { FileVersion, TextMeta } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import {
  applyTextEdits,
  type FileOperation,
  type Position,
  type TextDocumentEdit,
  type TextEdit,
  type WorkspaceEdit,
} from './protocol';
import { uriKey, uriPath } from './uri';

/** An open buffer, as the plan needs it. */
export interface EditBuffer {
  /** The buffer's current document. */
  readonly text: Text;
  readonly writable: boolean;
  /** Applies one change set as a user edit (undoable). */
  change(changes: readonly { from: number; to: number; insert: string }[], userEvent: string): void;
}

/** A file on disk, as read for the plan. */
export interface DiskFile {
  text: string;
  version: FileVersion;
  meta: TextMeta;
  writable: boolean;
}

export interface Resolved {
  target: TabTarget;
  rootId: string;
  /** The path as the preview shows it (relative to the root). */
  display: string;
}

/** What planning and applying need from the app (the real stores, or the tests' fakes). */
export interface EditHost {
  /** The URI in the folder's roots (the guard's `fs_resolve`), or null outside them. */
  resolve(uri: string): Promise<Resolved | null>;
  /** The loaded buffer of a target, if its tab has one. */
  buffer(target: TabTarget): EditBuffer | null;
  /** The version of an open document the client last sent the server (documentChanges). */
  syncedVersion(uri: string): number | null;
  read(rootId: string, path: string): Promise<DiskFile | null>;
  /** The files' current version tags (null for a file that is gone). */
  tags(rootId: string, paths: string[]): Promise<(string | null)[]>;
  /** Writes `text` if the file is still at `expected`; returns an error code otherwise. */
  write(
    rootId: string,
    path: string,
    text: string,
    meta: TextMeta,
    expected: FileVersion,
  ): Promise<string | null>;
}

export interface PreviewLine {
  /** 1-based. */
  line: number;
  before: string;
  after: string;
}

export interface PlannedFile {
  uri: string;
  resolved: Resolved;
  edits: TextEdit[];
  preview: PreviewLine[];
  source: { kind: 'buffer'; doc: Text } | { kind: 'disk'; file: DiskFile };
}

export interface EditPlan {
  label: string;
  files: PlannedFile[];
  /** Edits over all files. */
  count: number;
}

export type Refusal =
  'empty' | 'outsideRoots' | 'fileOperations' | 'readOnly' | 'unreadable' | 'badEdits' | 'versionMismatch';

export type PlanResult = { ok: true; plan: EditPlan } | { ok: false; reason: Refusal; uri?: string };

/** Preview rows per file and in all (the rest is counted, not listed). */
export const PREVIEW_ROWS = 200;

function isFileOperation(c: TextDocumentEdit | FileOperation): c is FileOperation {
  return 'kind' in c && typeof (c as FileOperation).kind === 'string';
}

/** The edits per file (by URI key), from `changes` and `documentChanges`. */
function collect(
  edit: WorkspaceEdit,
):
  | { ok: true; files: Map<string, { uri: string; edits: TextEdit[]; version: number | null }> }
  | { ok: false } {
  const files = new Map<string, { uri: string; edits: TextEdit[]; version: number | null }>();
  const add = (uri: string, edits: readonly TextEdit[], version: number | null) => {
    const key = uriKey(uri);
    const f = files.get(key) ?? { uri, edits: [], version };
    f.edits.push(...edits);
    if (version !== null) f.version = version;
    files.set(key, f);
  };
  if (edit.documentChanges) {
    for (const c of edit.documentChanges) {
      if (isFileOperation(c)) return { ok: false };
      add(c.textDocument.uri, c.edits ?? [], c.textDocument.version ?? null);
    }
  } else if (edit.changes) {
    for (const [uri, edits] of Object.entries(edit.changes)) add(uri, edits ?? [], null);
  }
  for (const [key, f] of files) if (f.edits.length === 0) files.delete(key);
  return { ok: true, files };
}

/** An offset in a CodeMirror document (the editor's text has `\n` breaks only). */
export function docOffset(doc: Text, pos: Position): number {
  if (pos.line + 1 > doc.lines) return doc.length;
  const line = doc.line(pos.line + 1);
  return line.from + Math.min(Math.max(0, pos.character), line.length);
}

function sortedSpans(spans: { from: number; to: number; insert: string }[]): boolean {
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    const prev = spans[i - 1];
    if (!s || s.to < s.from || (prev && s.from < prev.to)) return false;
  }
  return true;
}

const isPosition = (p: Position | undefined): boolean =>
  !!p && Number.isInteger(p.line) && p.line >= 0 && Number.isInteger(p.character);

/** A text edit as the protocol has it: whatever a server sent in its place is not one. */
const isTextEdit = (e: TextEdit | null | undefined): boolean =>
  !!e && typeof e.newText === 'string' && isPosition(e.range?.start) && isPosition(e.range?.end);

/** The buffer changes of `edits` (null for a malformed list). */
export function bufferChanges(
  doc: Text,
  edits: readonly TextEdit[],
): { from: number; to: number; insert: string }[] | null {
  if (!Array.isArray(edits) || !edits.every(isTextEdit)) return null;
  const spans = edits.map((e) => ({
    from: docOffset(doc, e.range.start),
    to: docOffset(doc, e.range.end),
    insert: e.newText.replace(/\r\n?/gu, '\n'),
  }));
  return sortedSpans(spans) ? spans : null;
}

/** Before and after for the lines the edits start on. */
function previewLines(
  lines: (n: number) => string,
  after: string[],
  edits: readonly TextEdit[],
): PreviewLine[] {
  const seen = new Set<number>();
  const out: PreviewLine[] = [];
  const sorted = [...edits].sort((a, b) => a.range.start.line - b.range.start.line);
  // Lines shift by what earlier multi-line edits added or removed.
  let shift = 0;
  let lastLine = -1;
  for (const e of sorted) {
    const n = e.range.start.line;
    if (n !== lastLine) {
      lastLine = n;
      if (!seen.has(n) && out.length < PREVIEW_ROWS) {
        seen.add(n);
        out.push({ line: n + 1, before: lines(n), after: after[n + shift] ?? '' });
      }
    }
    shift += e.newText.split(/\r\n?|\n/u).length - 1 - (e.range.end.line - e.range.start.line);
  }
  return out;
}

/** Turns a server's edit into a plan, or says why it is refused. Reads; never writes. */
export async function planEdit(edit: WorkspaceEdit, label: string, host: EditHost): Promise<PlanResult> {
  const collected = collect(edit);
  if (!collected.ok) return { ok: false, reason: 'fileOperations' };
  if (collected.files.size === 0) return { ok: false, reason: 'empty' };
  const files: PlannedFile[] = [];
  let count = 0;
  for (const { uri, edits, version } of collected.files.values()) {
    if (uriPath(uri) === null) return { ok: false, reason: 'outsideRoots', uri };
    const resolved = await host.resolve(uri);
    if (!resolved) return { ok: false, reason: 'outsideRoots', uri };
    const buffer = host.buffer(resolved.target);
    if (buffer) {
      if (!buffer.writable) return { ok: false, reason: 'readOnly', uri };
      if (version !== null && host.syncedVersion(uri) !== null && host.syncedVersion(uri) !== version)
        return { ok: false, reason: 'versionMismatch', uri };
      const doc = buffer.text;
      const changes = bufferChanges(doc, edits);
      if (!changes) return { ok: false, reason: 'badEdits', uri };
      let afterText: string;
      try {
        afterText = applyTextEdits(doc.toString(), edits);
      } catch {
        return { ok: false, reason: 'badEdits', uri };
      }
      const preview = previewLines(
        (n) => (n < doc.lines ? doc.line(n + 1).text : ''),
        afterText.split('\n'),
        edits,
      );
      files.push({ uri, resolved, edits, preview, source: { kind: 'buffer', doc } });
    } else {
      const file = await host.read(resolved.rootId, resolved.target.path);
      if (!file) return { ok: false, reason: 'unreadable', uri };
      if (!file.writable || file.meta.lossy) return { ok: false, reason: 'readOnly', uri };
      let afterText: string;
      try {
        afterText = applyTextEdits(file.text, edits);
      } catch {
        return { ok: false, reason: 'badEdits', uri };
      }
      const before = file.text.split(/\r\n?|\n/u);
      const preview = previewLines((n) => before[n] ?? '', afterText.split(/\r\n?|\n/u), edits);
      files.push({ uri, resolved, edits, preview, source: { kind: 'disk', file } });
    }
    count += edits.length;
  }
  files.sort((a, b) => a.resolved.display.localeCompare(b.resolved.display));
  return { ok: true, plan: { label, files, count } };
}

export interface ApplyResult {
  /** Files changed (buffers edited, files written). */
  applied: number;
  /** Why the apply stopped before changing anything, if it did. */
  refused: 'changed' | null;
  failed: { display: string; code: string }[];
}

/**
 * Applies a plan the user confirmed. Every source is checked first (an open buffer must be
 * unchanged, a file on disk at the version read for the preview); one difference refuses the
 * whole apply.
 */
export async function applyPlan(plan: EditPlan, host: EditHost, userEvent: string): Promise<ApplyResult> {
  const fresh: { file: PlannedFile; buffer: EditBuffer | null }[] = [];
  for (const file of plan.files) {
    if (file.source.kind === 'buffer') {
      const buffer = host.buffer(file.resolved.target);
      if (!buffer || !buffer.writable || !buffer.text.eq(file.source.doc))
        return { applied: 0, refused: 'changed', failed: [] };
      fresh.push({ file, buffer });
    } else {
      // A tab may have loaded the file since the preview: its buffer now holds the text.
      if (host.buffer(file.resolved.target)) return { applied: 0, refused: 'changed', failed: [] };
      const [tag] = await host.tags(file.resolved.rootId, [file.resolved.target.path]);
      if (tag !== file.source.file.version.tag) return { applied: 0, refused: 'changed', failed: [] };
      fresh.push({ file, buffer: null });
    }
  }
  let applied = 0;
  const failed: ApplyResult['failed'] = [];
  for (const { file, buffer } of fresh) {
    if (buffer && file.source.kind === 'buffer') {
      const changes = bufferChanges(buffer.text, file.edits);
      if (!changes) {
        failed.push({ display: file.resolved.display, code: 'badEdits' });
        continue;
      }
      buffer.change(changes, userEvent);
      applied++;
    } else if (file.source.kind === 'disk') {
      const disk = file.source.file;
      const text = applyTextEdits(disk.text, file.edits);
      const code = await host.write(
        file.resolved.rootId,
        file.resolved.target.path,
        text,
        disk.meta,
        disk.version,
      );
      if (code) failed.push({ display: file.resolved.display, code });
      else applied++;
    }
  }
  return { applied, refused: null, failed };
}
