// DEV ONLY. The workspace commands in the dev mocks: the projects'
// folders as roots, a small fake tree for the Files view, file texts for file tabs, and
// path resolution inside the roots for the chat's path links. Nothing here touches a disk;
// paths use the mocks' placeholder folders.
//
// The preview viewers' reads (byte ranges, line indexes, table pages) over the
// files of previewFiles.ts, the chat's `@` matches, and data addresses for mock images.
//
// The editor's read (`fs_open_text`), writes and file operations on the in-memory
// tree, with change batches for the watcher (`watchRoot`).
//
// Quick open (subsequence matches), and find and replace in files over the same tree
// (find.ts).
//
// Guarded files written only with the user's own save, the save of an unsaved new file (the
// suggested name in the project's folder, as if the dialog took it), and drafts in memory.
//
// Archive operations on the same tree: extracting the mock archive's entries (taken names and
// entries that unpack to far more than they take up are asked about), adding, compressing, Stop and
// Undo, with progress events a few at a time.

import type {
  ArchiveDone,
  ArchiveEvent,
  Draft,
  DraftPut,
  FileAccess,
  FsChangeBatch,
  FsEntry,
  QuickOpenItem,
  ReplaceFile,
  RootInfo,
  RootPath,
  SearchEvent_Serialize,
  SearchOptions,
  SearchOverlay,
  TextFile,
  WsScope,
} from '$lib/ipc/bindings';
import { extensionOf, viewerOf } from '$lib/workspace/preview';
import { type ArchiveJob, type ArchiveOutcome, openedTextBody, type WorkspaceApi } from '$lib/workspace';
import { mockImageUrl, PREVIEW_FILES } from './previewFiles';
import { mockMediaUrl } from './previewMedia';
import { mockArchive, mockEdit, mockLocked, mockRelock, mockSnapshot, PREVIEW_DOCS } from './previewDocs';
import { REFERENCE_TREES } from './referenceFiles';
import { mockFind } from './find';
import { okData, type MockArea } from './registry';
import { worktreeProject } from './worktrees';
import type { MockWorld } from './world';

const SESSION_RS = `//! One pseudo console with its child process (brief 4.2).

use std::sync::atomic::{AtomicU32, Ordering};
use windows::Win32::System::Console::{ResizePseudoConsole, COORD, HPCON};

use crate::{pack, Result};

/// The widest console the runtime accepts.
pub const MAX_COLS: u16 = 1000;
/// The tallest console the runtime accepts.
pub const MAX_ROWS: u16 = 500;

pub struct Session {
    handle: HPCON,
    size: AtomicU32,
}

impl Session {
    /// Resizes the console; a size outside the limits is clamped.
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        let cols = cols.clamp(2, MAX_COLS);
        let rows = rows.clamp(1, MAX_ROWS);
        let size = COORD { X: cols as i16, Y: rows as i16 };
        unsafe { ResizePseudoConsole(self.handle, size) }?;
        self.size.store(pack(cols, rows), Ordering::Relaxed);
        Ok(())
    }

    /// The last size set, so a replay after re-attach starts at the right width.
    pub fn size(&self) -> (u16, u16) {
        let packed = self.size.load(Ordering::Relaxed);
        ((packed >> 16) as u16, packed as u16)
    }
}
`;

const RESIZE_RS = `use monolith_pty::{MAX_COLS, MAX_ROWS};

#[test]
fn clamps_zero_to_the_minimum() {
    assert_eq!(clamp(0, 0), (2, 1));
}

#[test]
fn keeps_the_maximum() {
    assert_eq!(clamp(MAX_COLS, MAX_ROWS), (MAX_COLS, MAX_ROWS));
}
`;

const LIB_RS = `//! Windows pseudo consoles (brief 4.2).

pub mod replay;
pub mod session;

pub use session::{Session, MAX_COLS, MAX_ROWS};

pub type Result<T> = std::result::Result<T, Error>;
`;

const CARGO = `[package]
name = "monolith-pty"
version = "0.1.0"
edition = "2021"

[dependencies]
windows = { version = "0.61", features = ["Win32_System_Console"] }
`;

/** The fake folders, by project: relative path → text (a file) or null (a folder). */
const TREES: Record<string, Record<string, string | null>> = {
  mockp1: {
    '.github': null,
    apps: null,
    'apps/desktop': null,
    'apps/desktop/src-tauri': null,
    'apps/desktop/src-tauri/src': null,
    'apps/desktop/src-tauri/src/ipc.rs': '// Tauri commands (placeholder).\n',
    'apps/desktop/src-tauri/src/login.rs': '// The sign-in console (placeholder).\n',
    crates: null,
    'crates/monolith-core': null,
    'crates/monolith-core/src': null,
    'crates/monolith-core/src/lib.rs': '//! Core types (placeholder).\n',
    'crates/monolith-pty': null,
    'crates/monolith-pty/Cargo.toml': CARGO,
    'crates/monolith-pty/src': null,
    'crates/monolith-pty/src/lib.rs': LIB_RS,
    'crates/monolith-pty/src/replay.rs': '//! ResizePseudoConsole is called after a replay.\n',
    'crates/monolith-pty/src/session.rs': SESSION_RS,
    'crates/monolith-pty/tests': null,
    'crates/monolith-pty/tests/conpty.rs': '// ResizePseudoConsole smoke test (placeholder).\n',
    'crates/monolith-pty/tests/resize.rs': RESIZE_RS,
    'crates/monolith-store': null,
    docs: null,
    'docs/brief.md': '# Brief\n\nPlaceholder.\n',
    scripts: null,
    target: null,
    '.gitignore': 'target/\n',
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n',
    'README.md': '# monolith\n\nPlaceholder readme of the dev mocks.\n',
    ...PREVIEW_FILES,
  },
  mockp2: {
    src: null,
    'src/main.ts': 'console.log("launcher");\n',
    'README.md': '# loontail-launcher\n',
  },
  // The app's licences (Settings › About, ./settings.ts): a read-only root that is one file.
  licenses: {
    '':
      'Monolith includes the following third-party software.\n\n' +
      '== serde 1.0.219 ==\nLicense: MIT OR Apache-2.0\n\n' +
      '== svelte 5.38.6 ==\nLicense: MIT\n\n' +
      '== xterm 5.5.0 ==\nLicense: MIT\n',
  },
};

const IGNORED = new Set(['target']);
/** Files that are no text by their name. */
const BINARY_NAME = /\.(png|jpe?g|gif|webp|avif|bmp|ico|bin|exe|dll)$/iu;
/** The size of every file under `file-large`: over the editor's limit. */
const LARGE_BYTES = 48 * 1024 * 1024;

/** A project's root, as the mocks' workspace lists it. */
export function rootOf(world: MockWorld, projectId: string): RootInfo | null {
  const project = world.project(projectId);
  if (!project) return null;
  return {
    id: `root-${projectId}`,
    kind: 'project',
    name: project.name,
    path: project.path,
    readOnly: false,
    isFile: false,
    fileBase: `mock-fs://${projectId}/`,
    thumbBase: `mock-fs://${projectId}/`,
  } as RootInfo;
}

function projectOfScope(world: MockWorld, scope: WsScope): string | null {
  if (scope.kind === 'project') return scope.id;
  if (scope.kind === 'worktree') return worktreeProject(world, scope.id);
  return world.chats.find((c) => c.id === scope.id)?.projectId ?? null;
}

const treeOf = (rootId: string): Record<string, string | null> => {
  const key = rootId.replace(/^root-/u, '');
  TREES[key] ??= {};
  return TREES[key];
};

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
/** The folder of `file-deep`'s file. */
export const DEEP_FOLDER = 'docs/ai/modules/packages';

/** Each file's version (a counter per write) and the root watchers. */
const versions = new Map<string, number>();
const watchers = new Map<number, { root: string; on: (batch: FsChangeBatch) => void }>();
let nextWatch = 1;

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(16)}-${text.length}`;
}

function versionOf(root: string, path: string, text: string) {
  const n = versions.get(`${root}|${path}`) ?? 0;
  return { size: text.length, mtimeMs: n, tag: `v${n}-${text.length}`, sha256: hash(text) };
}

function changed(root: string, path: string, kind: 'created' | 'removed' | 'changed'): void {
  for (const w of watchers.values())
    if (w.root === root) w.on({ root, changes: [{ path, kind }], folders: [], rescan: false, git: false });
}

const fail = (code: string) =>
  ({ status: 'error' as const, error: { kind: 'refused', code, message: code } }) as never;

/** What another program does to a file a while after it was read (`file-changes`, `file-deleted`). */
const touchedOnce = new Set<string>();
function later(world: MockWorld, root: string, path: string): void {
  const change = world.flags.has('file-changes');
  if ((!change && !world.flags.has('file-deleted')) || touchedOnce.has(`${root}|${path}`)) return;
  touchedOnce.add(`${root}|${path}`);
  setTimeout(() => {
    const tree = treeOf(root);
    if (change) {
      tree[path] = `// Changed by another program.\n${tree[path] ?? ''}`;
      versions.set(`${root}|${path}`, (versions.get(`${root}|${path}`) ?? 0) + 1);
    } else Reflect.deleteProperty(tree, path);
    changed(root, path, change ? 'changed' : 'removed');
  }, 1500);
}

/** Agents read these as they start: only the user's own save writes them. */
const GUARDED = /(^|\/)(\.mcp\.json|\.claude\/settings(\.local)?\.json)$/iu;

/** How a file may be written: managed ones never, agents' own by the user, linked ones neither. */
function accessOf(world: MockWorld, path: string): FileAccess {
  if (path.endsWith('managed-settings.json')) return 'viewOnly';
  if (GUARDED.test(path)) return 'guarded';
  if (world.flags.has('file-linked')) return 'linked';
  return world.flags.has('file-readonly') ? 'readOnlyAttribute' : 'writable';
}

/** No file operation renames, moves or deletes it (the core's `is_view_only`). */
const fixed = (world: MockWorld, path: string): boolean => {
  const access = accessOf(world, path);
  return access === 'guarded' || access === 'viewOnly';
};

/** The drafts of this world, by id. */
const DRAFTS = new Map<string, Draft>();
let nextDraft = 1;

/** A kept draft of `<project>/<path>` (`draft:` flag): its text with a line typed last time. */
export function seedDraft(world: MockWorld, arg: string): void {
  const [project = '', ...rest] = arg.split('/');
  const path = rest.join('/');
  const root = `root-${project}`;
  const base = world.project(project)?.path;
  if (!base) return;
  const id = (nextDraft++).toString(16).padStart(16, '0');
  const now = Date.now();
  if (path === 'untitled') {
    const text = 'Notes from last time.' + CRLF;
    DRAFTS.set(id, {
      info: {
        id,
        savedAt: now,
        bytes: text.length,
        of: { project, chat: null, untitled: 1, name: '', base: null, path: null, merge: false },
      },
      encoding: 'UTF-8',
      bom: false,
      baseVersion: null,
      text,
    });
    return;
  }
  const disk = treeOf(root)[path];
  if (typeof disk !== 'string') return;
  const version = versionOf(root, path, disk);
  const text = `${disk}// Typed last time, not saved yet.${LF}`;
  const stale = world.flags.has('draft-stale');
  DRAFTS.set(id, {
    info: {
      id,
      savedAt: now,
      bytes: text.length,
      of: {
        project,
        chat: null,
        untitled: null,
        name: path.split('/').pop() ?? path,
        base,
        path,
        merge: false,
      },
    },
    encoding: 'UTF-8',
    bom: false,
    baseVersion: stale ? { ...version, tag: 'v-old', sha256: 'old' } : version,
    text,
  });
}

function putDraft(world: MockWorld, put: DraftPut) {
  if (world.flags.has('drafts-full')) return fail('full');
  if (put.id && !DRAFTS.has(put.id)) return fail('notFound');
  const id = put.id ?? (nextDraft++).toString(16).padStart(16, '0');
  const draft: Draft = {
    info: { id, savedAt: Date.now(), bytes: put.text.length, of: put.of },
    encoding: put.encoding,
    bom: put.bom,
    baseVersion: put.baseVersion ?? null,
    text: put.text,
  };
  DRAFTS.set(id, draft);
  return okData(draft.info) as never;
}

/** Writes a file as another program would (the dev mocks' "agent" edits, for scenarios). */
export function mockDiskWrite(projectId: string, path: string, text: string): void {
  const root = `root-${projectId}`;
  const tree = treeOf(root);
  const created = !(path in tree);
  tree[path] = text;
  versions.set(`${root}|${path}`, (versions.get(`${root}|${path}`) ?? 0) + 1);
  changed(root, path, created ? 'created' : 'changed');
}

function entriesOf(rootId: string, folder: string): FsEntry[] {
  const tree = treeOf(rootId);
  const prefix = folder ? `${folder}/` : '';
  return Object.entries(tree)
    .filter(
      ([path]) => path.startsWith(prefix) && path !== folder && !path.slice(prefix.length).includes('/'),
    )
    .map(([path, text]) => {
      const name = path.slice(prefix.length);
      return {
        name,
        isDir: text === null,
        size: text?.length ?? 0,
        mtimeMs: 0,
        kind: text === null ? 'dir' : kindOf(path),
        link: null,
        ignored: IGNORED.has(path),
        hidden: name.startsWith('.'),
      } as unknown as FsEntry;
    });
}

/** The core's file kind of a mock file, by its name (and, where the core looks, its first bytes). */
function kindOf(path: string): string {
  const ext = extensionOf(path);
  // A FreeCAD file is a ZIP; a capture is bytes of no kind the core knows.
  if (ext === 'fcstd') return 'archive';
  if (ext === 'dat') return 'binary';
  const viewer = viewerOf(path);
  if (viewer === 'image' || viewer === 'svg') return 'image';
  if (viewer === 'hex') return 'binary';
  if (viewer === 'markdown') return 'markdown';
  if (viewer === 'table') return 'table';
  return ext === 'log' ? 'text' : 'code';
}

const MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  svg: 'image/svg+xml',
  json: 'application/json',
  md: 'text/plain; charset=utf-8',
  csv: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  bin: 'application/octet-stream',
};

function statOf(path: string, text: string | null) {
  return {
    name: path.split('/').pop() ?? path,
    isDir: text === null,
    size: text?.length ?? 0,
    mtimeMs: Date.UTC(2026, 10, 24, 9, 30),
    kind: text === null ? 'binary' : kindOf(path),
    mime: text === null ? '' : (MIME[extensionOf(path)] ?? 'text/plain; charset=utf-8'),
    link: null,
    readOnly: false,
    version: { size: text?.length ?? 0, mtimeMs: 0, tag: `mock-${text?.length ?? 0}`, sha256: null },
  };
}

const lines = (text: string) => text.split(/\r\n|\n/u);

/** A path from tool output (absolute, or relative to the root) as the root's relative path. */
function relativeTo(root: RootInfo, raw: string): string | null {
  const path = raw.replaceAll('/', '\\');
  const base = root.path.toLowerCase();
  if (/^[A-Za-z]:\\/u.test(path)) {
    if (path.toLowerCase() === base) return '';
    return path.toLowerCase().startsWith(`${base}\\`)
      ? path.slice(root.path.length + 1).replaceAll('\\', '/')
      : null;
  }
  return path.replace(/^\.\\/u, '').replaceAll('\\', '/');
}

/** Files (and folders) of the tree whose path holds the query's characters in order. */
function quickMatches(root: string, query: string, limit: number, dirs: boolean): QuickOpenItem[] {
  const want = [...query.toLowerCase()];
  return Object.entries(treeOf(root))
    .filter(([path, text]) => (dirs || text !== null) && !IGNORED.has(path.split('/')[0] ?? ''))
    .map(([path, text]) => {
      const positions: number[] = [];
      const lower = path.toLowerCase();
      let at = query.includes('/') ? 0 : Math.max(0, lower.lastIndexOf('/') + 1);
      for (const c of want) {
        const i = lower.indexOf(c, at);
        if (i < 0) return { path, isDir: text === null, positions: [], hit: want.length === 0 };
        positions.push(i);
        at = i + 1;
      }
      return { path, isDir: text === null, positions, hit: true };
    })
    .filter((m) => m.hit)
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(({ path, isDir, positions }) => ({ path, isDir, positions }));
}

/** Find in files over a root's tree (find.ts). */
const finders = new Map<string, ReturnType<typeof mockFind>>();
let undoFinder: ReturnType<typeof mockFind> = mockFind(
  { files: () => ({}), version: (_p, t) => versionOf('', '', t), write: () => {}, ignored: () => false },
  () => ({ perf: false, delay: 0, fails: false, large: () => false }),
);

function finder(world: MockWorld, root: string): ReturnType<typeof mockFind> {
  let f = finders.get(root);
  if (!f) {
    f = mockFind(
      {
        files: () => treeOf(root),
        version: (path, text) => versionOf(root, path, text),
        write: (path, text) => {
          treeOf(root)[path] = text;
          versions.set(`${root}|${path}`, (versions.get(`${root}|${path}`) ?? 0) + 1);
          queueMicrotask(() => changed(root, path, 'changed'));
        },
        ignored: (path) => IGNORED.has(path.split('/')[0] ?? ''),
      },
      () => ({
        perf: world.flags.has('find-perf'),
        delay: world.flags.has('find-slow') ? 2500 : 60,
        fails: world.flags.has('find-fails'),
        large: (path) => world.flags.has('find-large') && path.endsWith('.log'),
      }),
    );
    finders.set(root, f);
  }
  // The undo and the replace of a text are the last folder's.
  undoFinder = f;
  return f;
}

// ---- Archive operations ----

/** Stop flags and what Undo takes away, by operation. */
const archiveStops = new Map<number, boolean>();
const archiveMade = new Map<number, { root: string; paths: string[] }>();
/** What brings an archive back as it was before a change inside it or of its password, by operation. */
const archiveBefore = new Map<number, () => void>();
let nextArchiveOp = 1;

const parentPath = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** `name`, or the next free `name (n).ext` in a folder of the tree. */
function freeName(tree: Record<string, string | null>, dir: string, name: string): string {
  if (!(joinPath(dir, name) in tree)) return name;
  const m = /^(.*?)((?:\.tar)?\.[^.]+)?$/u.exec(name);
  const stem = m?.[1] ?? name;
  const ext = m?.[2] ?? '';
  for (let n = 1; ; n++) if (!(joinPath(dir, `${stem} (${n})${ext}`) in tree)) return `${stem} (${n})${ext}`;
}

/** Writes `path` with its folders, as the core's write does. */
function put(root: string, path: string, text: string): void {
  const tree = treeOf(root);
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join('/');
    if (!(dir in tree)) {
      tree[dir] = null;
      changed(root, dir, 'created');
    }
  }
  const created = !(path in tree);
  tree[path] = text;
  versions.set(`${root}|${path}`, (versions.get(`${root}|${path}`) ?? 0) + 1);
  changed(root, path, created ? 'created' : 'changed');
}

/** Progress in steps, a few hundred milliseconds each; false when stopped. */
async function steps(
  world: MockWorld,
  op: number,
  names: string[],
  on: (e: ArchiveEvent) => void,
  bytes: number,
) {
  const total = names.length;
  const n = Math.max(3, Math.min(total, 8));
  const wait = world.flags.has('archive-slow') ? 1500 : 160;
  for (let i = 0; i <= n; i++) {
    if (archiveStops.get(op)) return false;
    const done = Math.round((total * i) / n);
    on({
      kind: 'progress',
      done,
      total,
      bytes: Math.round((bytes * i) / n),
      totalBytes: bytes,
      name: names[Math.max(0, done - 1)] ?? '',
    });
    await new Promise((r) => setTimeout(r, wait));
  }
  return !archiveStops.get(op);
}

const ok = (done: Omit<ArchiveDone, 'skipped' | 'skippedCount'> & Partial<ArchiveDone>): ArchiveOutcome => ({
  ok: true,
  run: { kind: 'done', done: { skipped: [], skippedCount: 0, ...done } },
});

async function runArchiveMock(
  world: MockWorld,
  job: ArchiveJob,
  on: (e: ArchiveEvent) => void,
): Promise<ArchiveOutcome> {
  const op = nextArchiveOp++;
  archiveStops.set(op, false);
  on({ kind: 'started', op });
  if (world.flags.has('archive-fails')) return { ok: false, code: 'inUse' };
  if (job.kind === 'create') {
    const tree = treeOf(job.root);
    const first = job.paths[0] ?? '';
    const dir = parentPath(first);
    const own = first.slice(first.lastIndexOf('/') + 1);
    const isDir = tree[first] === null;
    const stem =
      job.paths.length > 1
        ? dir.slice(dir.lastIndexOf('/') + 1) || 'project'
        : !isDir && own.lastIndexOf('.') > 0
          ? own.slice(0, own.lastIndexOf('.'))
          : own;
    const ext = { zip: 'zip', tarGz: 'tar.gz', sevenZ: '7z', tarZst: 'tar.zst' }[job.format];
    const inside = Object.keys(tree).filter(
      (p) => job.paths.some((s) => p === s || p.startsWith(`${s}/`)) && tree[p] !== null,
    );
    const bytes = inside.reduce((n, p) => n + (tree[p]?.length ?? 0), 0);
    if (!(await steps(world, op, inside, on, bytes))) return { ok: false, code: 'stopped' };
    const path = joinPath(dir, freeName(tree, dir, `${stem}.${ext}`));
    put(job.root, path, 'PK mock archive'.padEnd(Math.max(16, Math.round(bytes / 3)), ' '));
    archiveMade.set(op, { root: job.root, paths: [path] });
    return ok({
      op,
      files: inside.length,
      replaced: 0,
      renamed: 0,
      top: [path],
      bytes,
      undo: 'full',
      complete: true,
    });
  }
  if (job.kind === 'edit') {
    const listing = mockArchive(job.path);
    if (listing.write !== 'inPlace' && listing.write !== 'rewrite') return { ok: false, code: 'unsupported' };
    // A 7z's blocks may be packed again: its password first. A zip's entries move as they are.
    if (job.path.endsWith('.7z') && mockLocked(job.path)) return { ok: false, code: 'encrypted' };
    const plan = mockEdit(job.path, job.edits, job.clash === 'replace', false);
    if ('code' in plan) return { ok: false, code: plan.code };
    if ('clashes' in plan)
      return {
        ok: true,
        run: {
          kind: 'ask',
          plan: {
            files: plan.changed,
            bytes: 0,
            clashes: plan.clashes,
            clashCount: plan.clashes.length,
            kept: plan.kept,
            large: [],
            rewrite: listing.write === 'rewrite' ? 124_000_000 : null,
          },
        },
      };
    if (!(await steps(world, op, [], on, 0))) return { ok: false, code: 'stopped' };
    const before = mockSnapshot(job.path);
    const made = mockEdit(job.path, job.edits, job.clash === 'replace');
    if (!('replaced' in made)) return { ok: false, code: 'other' };
    archiveBefore.set(op, before);
    put(job.root, job.path, treeOf(job.root)[job.path] ?? '');
    return ok({
      op,
      files: made.changed - made.replaced,
      replaced: made.replaced,
      renamed: 0,
      top: [job.path],
      bytes: 0,
      undo: 'full',
      complete: true,
    });
  }
  if (job.kind === 'password') {
    if (mockLocked(job.path)) return { ok: false, code: 'encrypted' };
    const files = mockArchive(job.path).entries.filter((e) => !e.isDir);
    if (
      !(await steps(
        world,
        op,
        files.map((e) => e.path),
        on,
        0,
      ))
    )
      return { ok: false, code: 'stopped' };
    archiveBefore.set(op, mockSnapshot(job.path));
    mockRelock(job.path, job.password === null ? null : { names: job.names });
    put(job.root, job.path, treeOf(job.root)[job.path] ?? '');
    return ok({
      op,
      files: files.length,
      replaced: 0,
      renamed: 0,
      top: [job.path],
      bytes: 0,
      undo: 'full',
      complete: true,
    });
  }
  if (job.kind === 'add') {
    const listing = mockArchive(job.path);
    if (listing.write !== 'inPlace' && listing.write !== 'rewrite') return { ok: false, code: 'unsupported' };
    if (mockLocked(job.path)) return { ok: false, code: 'encrypted' };
    const held = new Set(listing.entries.filter((e) => !e.isDir).map((e) => e.path));
    const names = job.sources.map((s) => joinPath(job.into, s.slice(s.lastIndexOf('/') + 1)));
    const taken = names.filter((n) => held.has(n));
    if (job.clash === 'ask' && taken.length > 0)
      return {
        ok: true,
        run: {
          kind: 'ask',
          plan: {
            files: names.length,
            bytes: 0,
            clashes: taken,
            clashCount: taken.length,
            kept: [],
            large: [],
            rewrite: listing.write === 'rewrite' ? 124_000_000 : null,
          },
        },
      };
    if (!(await steps(world, op, names, on, 0))) return { ok: false, code: 'stopped' };
    return ok({
      op,
      files: names.length,
      replaced: job.clash === 'replace' ? taken.length : 0,
      renamed: 0,
      top: [job.path],
      bytes: 0,
      undo: 'full',
      complete: true,
    });
  }
  // Extract.
  const { spec } = job;
  const tree = treeOf(spec.to);
  const listing = mockArchive(spec.path);
  if (mockLocked(spec.path)) return { ok: false, code: 'encrypted' };
  let into = spec.into;
  if (spec.fresh && into)
    into = joinPath(
      parentPath(into),
      freeName(tree, parentPath(into), into.slice(into.lastIndexOf('/') + 1)),
    );
  const wanted = spec.entries.length ? new Set(spec.entries) : null;
  const skipped: ArchiveDone['skipped'] = [];
  const targets: { rel: string; path: string; size: number; index: number }[] = [];
  const large: string[] = [];
  for (const e of listing.entries) {
    if (wanted && !wanted.has(e.index)) continue;
    if (e.isDir) continue;
    if (e.unsafePath) skipped.push({ path: e.path, why: 'unsafePath' });
    else if (e.encrypted) skipped.push({ path: e.path, why: 'encrypted' });
    else if (e.link !== null && e.link !== undefined) skipped.push({ path: e.path, why: 'link' });
    else if (e.packed > 0 && e.size > 10 << 20 && e.size / e.packed > 200) {
      large.push(e.path);
      if (!spec.large) skipped.push({ path: e.path, why: 'large' });
      else targets.push({ rel: '', path: e.path, size: e.size, index: e.index });
    } else targets.push({ rel: '', path: e.path, size: e.size, index: e.index });
  }
  for (const t of targets) {
    const rest =
      spec.strip && t.path.startsWith(`${spec.strip}/`) ? t.path.slice(spec.strip.length + 1) : t.path;
    t.rel = joinPath(into, rest);
  }
  // A file open with unsaved edits stays as it is; a folder of a file's name is never replaced.
  const edited = new Set(spec.keep.map((p) => p.toLowerCase()));
  const kept = targets.filter((t) => typeof tree[t.rel] === 'string' && edited.has(t.rel.toLowerCase()));
  const taken = targets.filter((t) => typeof tree[t.rel] === 'string' && !kept.includes(t));
  if (spec.clash === 'ask' && (taken.length > 0 || (large.length > 0 && !spec.large)))
    return {
      ok: true,
      run: {
        kind: 'ask',
        plan: {
          files: targets.length,
          bytes: targets.reduce((n, t) => n + t.size, 0),
          clashes: taken.map((t) => t.rel),
          clashCount: taken.length,
          kept: kept.map((t) => t.rel),
          large,
          rewrite: null,
        },
      },
    };
  const bytes = targets.reduce((n, t) => n + Math.min(t.size, 1 << 20), 0);
  if (
    !(await steps(
      world,
      op,
      targets.map((t) => (into && t.rel.startsWith(`${into}/`) ? t.rel.slice(into.length + 1) : t.rel)),
      on,
      bytes,
    ))
  )
    return { ok: false, code: 'stopped' };
  const made: string[] = [];
  let renamed = 0;
  let files = 0;
  for (const t of targets) {
    let rel = t.rel;
    if (kept.includes(t)) {
      skipped.push({ path: rel, why: 'unsaved' });
      continue;
    }
    if (tree[rel] !== undefined && typeof tree[rel] !== 'string') {
      rel = joinPath(parentPath(rel), freeName(tree, parentPath(rel), rel.slice(rel.lastIndexOf('/') + 1)));
      renamed += 1;
    }
    if (typeof tree[rel] !== 'string') made.push(rel);
    put(spec.to, rel, `// ${t.path}, extracted from the archive\n`);
    files += 1;
  }
  archiveMade.set(op, { root: spec.to, paths: made });
  const top = [
    ...new Set(
      targets.map((t) =>
        joinPath(
          into,
          (spec.strip && t.path.startsWith(`${spec.strip}/`)
            ? t.path.slice(spec.strip.length + 1)
            : t.path
          ).split('/')[0] ?? '',
        ),
      ),
    ),
  ];
  return ok({
    op,
    files,
    replaced: spec.clash === 'replace' ? taken.length : 0,
    renamed,
    skipped,
    skippedCount: skipped.length,
    top,
    bytes,
    undo: 'full',
    complete: true,
  });
}

function workspaceApi(world: MockWorld): Partial<WorkspaceApi> {
  return {
    runArchive: (job: ArchiveJob, on: (e: ArchiveEvent) => void) => runArchiveMock(world, job, on),
    archiveStop: async (op: number) => {
      archiveStops.set(op, true);
      return okData(null) as never;
    },
    archiveUndo: async (op: number) => {
      const back = archiveBefore.get(op);
      if (back) {
        archiveBefore.delete(op);
        back();
        return okData({ removed: 0, restored: 1, kept: 0 }) as never;
      }
      const made = archiveMade.get(op);
      if (!made) return fail('notFound');
      archiveMade.delete(op);
      const tree = treeOf(made.root);
      for (const p of made.paths) {
        Reflect.deleteProperty(tree, p);
        changed(made.root, p, 'removed');
      }
      return okData({ removed: made.paths.length, restored: 0, kept: 0 }) as never;
    },
    archivePickFolder: async (near: string) => {
      if (world.flags.has('archive-pick-cancel')) return okData(null) as never;
      const project = near.replace(/^root-/u, '');
      const root = rootOf(world, project);
      return root ? (okData({ root, path: 'docs' }) as never) : fail('outside');
    },
    wsQuickOpen: async (root: string, query: string, limit: number, dirs: boolean) =>
      okData({
        items: quickMatches(root, query, limit, dirs),
        indexed: Object.keys(treeOf(root)).length,
        complete: true,
        truncated: false,
      }),
    searchRoot: (
      root: string,
      options: SearchOptions,
      overlays: SearchOverlay[],
      on: (e: SearchEvent_Serialize) => void,
    ) => finder(world, root).searchRoot(root, options, overlays, on),
    wsSearchCancel: async () => okData(null) as never,
    wsReplace: (
      root: string,
      options: SearchOptions,
      replacement: string,
      preserve: boolean,
      files: ReplaceFile[],
    ) => finder(world, root).wsReplace(root, options, replacement, preserve, files),
    wsReplaceUndo: (undo: number) => undoFinder.wsReplaceUndo(undo),
    wsReplaceText: (
      options: SearchOptions,
      replacement: string,
      preserve: boolean,
      text: string,
      lines: number[],
    ) => undoFinder.wsReplaceText(options, replacement, preserve, text, lines),
    wsRoots: async (scope: WsScope) => {
      if (world.flags.has('files-slow')) await new Promise((done) => setTimeout(done, 120));
      const project = projectOfScope(world, scope);
      const root = project && !world.flags.has('files-refused') ? rootOf(world, project) : null;
      return okData(root ? [root] : []);
    },
    // Every mock project's folder is a root, but where the system refuses it.
    wsRefusedRoots: async (scope: WsScope) =>
      okData(
        world.flags.has('files-refused') && scope.kind === 'project'
          ? [{ kind: 'project' as const, reason: 'denied' as const }]
          : [],
      ),
    fsList: async (root: string, path: string) => {
      // A slow disk: a folder answers later the deeper it is.
      if (world.flags.has('files-slow'))
        await new Promise((done) => setTimeout(done, 90 + 70 * (path === '' ? 0 : path.split('/').length)));
      if (world.flags.has('files-fail') && (path === '' || path === 'crates')) return fail('unavailable');
      if (world.flags.has('files-empty')) return okData({ entries: [], truncated: false }) as never;
      return okData({ entries: entriesOf(root, path), truncated: false }) as never;
    },
    fsResolve: async (scope: WsScope, paths: string[]) => {
      const project = projectOfScope(world, scope);
      const root = project ? rootOf(world, project) : null;
      return okData(
        paths.map((p): RootPath | null => {
          const rel = root ? relativeTo(root, p) : null;
          if (!root || rel === null) return null;
          return { root: root.id, path: rel, isDir: treeOf(root.id)[rel] === null };
        }),
      );
    },
    fsStat: async (root: string, paths: string[]) =>
      okData(
        paths.map((p) =>
          p in treeOf(root)
            ? {
                stat: {
                  ...statOf(p, treeOf(root)[p] ?? null),
                  ...(world.flags.has('file-large') && treeOf(root)[p] !== null ? { size: LARGE_BYTES } : {}),
                  version: versionOf(root, p, treeOf(root)[p] ?? ''),
                } as never,
                error: null,
              }
            : { stat: null, error: 'notFound' as const },
        ),
      ) as never,
    fsReadRange: async (root: string, path: string, offset: number, len: number) => {
      const text = treeOf(root)[path] ?? '';
      const part = text.slice(offset, offset + len);
      const bytes = new Uint8Array(part.length);
      for (let i = 0; i < part.length; i++) bytes[i] = part.charCodeAt(i) & 0xff;
      return okData(bytes.buffer) as never;
    },
    fsLineIndex: async (root: string, path: string) => {
      const text = treeOf(root)[path] ?? '';
      const all = lines(text);
      return okData({
        lines: all.length,
        bytes: text.length,
        longestLine: Math.max(0, ...all.map((l) => l.length)),
        encoding: 'UTF-8',
        version: statOf(path, text).version,
      }) as never;
    },
    fsReadLines: async (root: string, path: string, start: number, count: number) => {
      const all = lines(treeOf(root)[path] ?? '');
      return okData({ start, lines: all.slice(start, start + count), total: all.length }) as never;
    },
    fsTablePage: async (root: string, path: string, start: number, count: number) => {
      const [head, ...rest] = lines(treeOf(root)[path] ?? '').filter((l) => l !== '');
      const rows = rest.slice(start, start + count).map((l) => l.split(','));
      return okData({
        delimiter: ',',
        header: head ? head.split(',') : null,
        start,
        rows,
        totalRows: rest.length,
        truncated: false,
        encoding: 'UTF-8',
      }) as never;
    },
    wsWatch: async () => okData(1) as never,
    ...PREVIEW_DOCS,
    fsReadText: async (root: string, path: string) => {
      const text = treeOf(root)[path];
      if (typeof text !== 'string') return fail('notFound');
      const file = {
        text,
        meta: {
          encoding: 'UTF-8',
          source: 'utf8',
          bom: false,
          eol: text.includes(CRLF) ? 'crlf' : text.includes(LF) ? 'lf' : 'none',
          finalNewline: text.endsWith(LF),
          lossy: false,
        },
        version: versionOf(root, path, text),
      } as unknown as TextFile;
      return okData(file) as never;
    },
    fsOpenText: async (root: string, path: string) => {
      const text = treeOf(root)[path];
      // The pictures and builds the Git mocks list are no text, as the core reads them.
      if (typeof text !== 'string' && BINARY_NAME.test(path)) return fail('binary');
      if (typeof text !== 'string') return fail('notFound');
      if (world.flags.has('file-unreadable')) return fail('unavailable');
      if (world.flags.has('file-large')) return fail('tooLarge');
      later(world, root, path);
      return okData(
        openedTextBody({
          text,
          meta: {
            encoding: 'UTF-8',
            source: 'utf8',
            bom: false,
            eol: text.includes(CRLF) ? 'crlf' : text.includes(LF) ? 'lf' : 'none',
            finalNewline: text.endsWith(LF),
            lossy: world.flags.has('file-lossy'),
          },
          version: versionOf(root, path, text),
          access: accessOf(world, path),
        }),
      ) as never;
    },
    fsAccess: async (root: string, path: string) =>
      path in treeOf(root) ? (okData(accessOf(world, path)) as never) : fail('notFound'),
    fsWriteText: async (
      root: string,
      path: string,
      text: string,
      _encoding: unknown,
      expected: { tag: string } | null,
      _overwrite?: boolean,
      guardedOk?: boolean,
    ) => {
      const tree = treeOf(root);
      const now = tree[path];
      const access = accessOf(world, path);
      if (access === 'viewOnly' || (access === 'guarded' && (!guardedOk || expected === null)))
        return fail('denied');
      if (world.flags.has('write-fails')) return fail('inUse');
      if (world.flags.has('file-readonly') && !_overwrite) return fail('readOnly');
      if (
        expected === null
          ? typeof now === 'string'
          : typeof now !== 'string' || versionOf(root, path, now).tag !== expected.tag
      )
        return fail('conflict');
      tree[path] = text;
      versions.set(`${root}|${path}`, (versions.get(`${root}|${path}`) ?? 0) + 1);
      queueMicrotask(() => changed(root, path, 'changed'));
      return okData(versionOf(root, path, text)) as never;
    },
    // The dialog takes the suggested name in the folder it opens in.
    wsSaveAs: async (project: string, _root: string, name: string, text: string) => {
      if (world.flags.has('save-as-outside')) return fail('outside');
      if (world.flags.has('save-as-cancel')) return okData(null) as never;
      const root = rootOf(world, project);
      if (!root) return fail('outside');
      const path = name.trim() || 'Untitled.txt';
      if (GUARDED.test(path)) return fail('denied');
      const tree = treeOf(root.id);
      const created = !(path in tree);
      tree[path] = text;
      versions.set(`${root.id}|${path}`, (versions.get(`${root.id}|${path}`) ?? 0) + 1);
      queueMicrotask(() => changed(root.id, path, created ? 'created' : 'changed'));
      return okData({ root, path, version: versionOf(root.id, path, text) }) as never;
    },
    draftPut: async (put: DraftPut) => putDraft(world, put),
    draftList: async () => okData([...DRAFTS.values()].map((d) => d.info)) as never,
    draftRead: async (id: string) => {
      const draft = DRAFTS.get(id);
      return draft ? (okData(draft) as never) : fail('notFound');
    },
    draftDelete: async (ids: string[]) => {
      for (const id of ids) DRAFTS.delete(id);
      return okData(null) as never;
    },
    fsCreate: async (root: string, path: string, isDir: boolean) => {
      const tree = treeOf(root);
      if (path in tree) return fail('exists');
      tree[path] = isDir ? null : '';
      queueMicrotask(() => changed(root, path, 'created'));
      return okData(null) as never;
    },
    fsRename: async (root: string, from: string, to: string) => {
      const tree = treeOf(root);
      // What agents read as they start, or what is managed, is never moved here, nor made by a move.
      if (fixed(world, from) || fixed(world, to)) return fail('denied');
      if (!(from in tree)) return fail('notFound');
      if (to in tree && to.toLowerCase() !== from.toLowerCase()) return fail('exists');
      for (const key of Object.keys(tree)) {
        if (key === from || key.startsWith(`${from}/`)) {
          tree[to + key.slice(from.length)] = tree[key] ?? null;
          Reflect.deleteProperty(tree, key);
        }
      }
      queueMicrotask(() => {
        changed(root, from, 'removed');
        changed(root, to, 'created');
      });
      return okData(null) as never;
    },
    fsCopy: async (root: string, from: string, to: string) => {
      const tree = treeOf(root);
      const text = tree[from];
      if (typeof text !== 'string') return fail('invalid');
      if (to in tree) return fail('exists');
      tree[to] = text;
      queueMicrotask(() => changed(root, to, 'created'));
      return okData(null) as never;
    },
    fsTrash: async (root: string, paths: string[]) => {
      const tree = treeOf(root);
      if (paths.some((p) => fixed(world, p))) return fail('denied');
      for (const p of paths)
        for (const key of Object.keys(tree))
          if (key === p || key.startsWith(`${p}/`)) Reflect.deleteProperty(tree, key);
      queueMicrotask(() => paths.forEach((p) => changed(root, p, 'removed')));
      return okData(null) as never;
    },
    // The folders a merge emptied: each inside what moved, removed only while it holds nothing.
    fsRemoveEmptied: async (root: string, moved: string[], folders: string[]) => {
      const tree = treeOf(root);
      const inside = (f: string) => moved.some((m) => f === m || f.startsWith(`${m}/`));
      if (folders.some((f) => !f || !inside(f))) return fail('invalid');
      let gone = 0;
      for (const f of [...folders].sort((a, b) => b.length - a.length)) {
        if (tree[f] !== null || Object.keys(tree).some((k) => k.startsWith(`${f}/`))) continue;
        Reflect.deleteProperty(tree, f);
        queueMicrotask(() => changed(root, f, 'removed'));
        gone += 1;
      }
      return okData(gone) as never;
    },
    watchRoot: async (root: string, on: (batch: FsChangeBatch) => void) => {
      const id = nextWatch++;
      watchers.set(id, { root, on });
      return id;
    },
    wsUnwatch: async (id: number) => {
      watchers.delete(id);
      return okData(null) as never;
    },
    fsReveal: async () => okData(null) as never,
  };
}

/** The mock images as data addresses (the real app serves `monolith-fs` ones). */
export function mockFileUrls(root: { id: string }, path: string): string | null {
  return root.id.startsWith('root-') ? (mockImageUrl(path) ?? mockMediaUrl(path)) : null;
}

export const workspace: MockArea = {
  flags: {
    'write-fails': 'saving a file fails (another program holds it)',
    'file-readonly': 'files have the read-only attribute: a save asks first',
    'file-lossy': 'files read with decode errors, so they are read-only',
    'file-linked': 'files are reached through a link, so they are read-only',
    'file-large': 'files are over the 20 MB the editor takes: they are read line by line',
    'file-unreadable': 'files cannot be read as text (the system call fails)',
    'file-changes': 'another program changes a file 1.5 s after it was read',
    'file-deleted': 'another program deletes a file 1.5 s after it was read',
    'save-as-outside': 'the save dialog of an unsaved new file names a place outside the project',
    'save-as-cancel': 'the save dialog of an unsaved new file is cancelled',
    'draft-stale': 'a seeded draft was made on another version of its file (it opens as a conflict)',
    'drafts-full': 'no draft can be kept (the folder is full)',
    'mcp-file': 'the reference project has a .mcp.json (a guarded file)',
    'files-empty': 'every folder is empty',
    'files-fail': 'the top folder and crates cannot be listed',
    'files-refused': "the system refuses a project's folder as a root (Files says why)",
    'files-slow': 'the roots answer after 120 ms, a folder after 90 ms and 70 more for each level down',
    'find-slow': 'find in files answers after 2.5 s',
    'find-fails': 'find in files cannot run to its end',
    'find-large': 'find in files skips the .log files as too large',
    'find-many': 'the reference project has a trace of 25,000 lines that match "resize"',
    'file-deep': 'the reference project has a file with a long name four folders down (its header gives way)',
    'files-many': 'the reference project has a folder of 1,500 files (a long tree)',
    'find-perf': 'find in files streams 20,000 lines in 2,000 files, as the core does on 200,000 files',
    'archive-slow': 'archive operations take about ten seconds (their card shows how far they are)',
    'archive-fails': 'archive operations fail (another program holds a file)',
    'archive-pick-cancel': 'the folder dialog of Extract to… is cancelled',
  },
  // Each load is a fresh start: no draft of another world comes back.
  init: () => {
    DRAFTS.clear();
    nextDraft = 1;
  },
  reference: (world) => {
    for (const [id, tree] of Object.entries(REFERENCE_TREES)) TREES[id] = { ...tree };
    const atlas = TREES.atlas;
    if (atlas && !world.flags.has('mcp-file')) Reflect.deleteProperty(atlas, '.mcp.json');
    if (atlas && world.flags.has('find-many'))
      atlas['docs/trace.txt'] = Array.from({ length: 25_000 }, (_, i) => `resize ${i + 1} to 120 x 40`).join(
        LF,
      );
    if (atlas && world.flags.has('file-deep'))
      atlas[`${DEEP_FOLDER}/hermes-booking-calendar-integration.md`] = '# Booking calendar\n\nPlaceholder.\n';
    if (atlas && world.flags.has('files-many')) {
      atlas.fixtures = null;
      for (let i = 1; i <= 1_500; i++) atlas[`fixtures/frame_${String(i).padStart(4, '0')}.json`] = '{}\n';
    }
  },
  workspace: workspaceApi,
};
