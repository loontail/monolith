// DEV ONLY. The workspace commands in the dev mocks (W3-13 phase B): the projects'
// folders as roots, a small fake tree for the Files view, file texts for file tabs, and
// path resolution inside the roots for the chat's path links. Nothing here touches a disk;
// paths use the mocks' placeholder folders.
//
// W3-06b: the preview viewers' reads (byte ranges, line indexes, table pages) over the
// files of previewFiles.ts, the chat's `@` matches, and data addresses for mock images.
//
// W3-14: the editor's read (`fs_open_text`), writes and file operations on the in-memory
// tree, with change batches for the watcher (`watchRoot`).
//
// W4-05: quick open (subsequence matches), find in files (literal, case-insensitive unless
// asked; include and exclude globs as plain substrings) and replace over the same tree.
//
// FE-3: guarded files written only with the user's own save, the save of an unsaved new file (the
// suggested name in the project's folder, as if the dialog took it), and drafts in memory.

import type {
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
  SearchFile_Serialize,
  SearchOptions,
  TextFile,
  WsScope,
} from '$lib/ipc/bindings';
import { extensionOf, viewerOf } from '$lib/workspace/preview';
import { openedTextBody, type WorkspaceApi } from '$lib/workspace';
import { mockImageUrl, PREVIEW_FILES } from './previewFiles';
import { PREVIEW_DOCS } from './previewDocs';
import { REFERENCE_TREES } from './referenceFiles';
import { okData, type MockArea } from './registry';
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
  return world.chats.find((c) => c.id === scope.id)?.projectId ?? null;
}

const treeOf = (rootId: string): Record<string, string | null> => {
  const key = rootId.replace(/^root-/u, '');
  TREES[key] ??= {};
  return TREES[key];
};

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);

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

/** The core's file kind of a mock file, by its name. */
function kindOf(path: string): string {
  const viewer = viewerOf(path);
  if (viewer === 'image' || viewer === 'svg') return 'image';
  if (viewer === 'hex') return 'binary';
  if (viewer === 'markdown') return 'markdown';
  if (viewer === 'table') return 'table';
  return extensionOf(path) === 'log' ? 'text' : 'code';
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

function searchTree(root: string, o: SearchOptions): SearchFile_Serialize[] {
  const needle = o.caseSensitive ? o.pattern : o.pattern.toLowerCase();
  const matches = (globs: string[], path: string) =>
    globs.some((g) => path.includes(g.replaceAll('*', '').replaceAll('/', '')));
  return Object.entries(treeOf(root)).flatMap(([path, text]): SearchFile_Serialize[] => {
    if (typeof text !== 'string' || IGNORED.has(path.split('/')[0] ?? '')) return [];
    if (o.include.length > 0 && !matches(o.include, path)) return [];
    if (matches(o.exclude, path)) return [];
    const found = lines(text).flatMap((line, i) => {
      const hay = o.caseSensitive ? line : line.toLowerCase();
      const hits: { start: number; end: number }[] = [];
      for (let at = hay.indexOf(needle); at >= 0 && needle; at = hay.indexOf(needle, at + needle.length))
        hits.push({ start: at, end: at + needle.length });
      const trimmed = line.trimStart();
      return hits.length
        ? [
            {
              line: i + 1,
              preview: trimmed,
              previewStart: line.length - trimmed.length,
              cutBefore: false,
              matches: hits,
            },
          ]
        : [];
    });
    return found.length
      ? [
          {
            path,
            version: versionOf(root, path, text),
            lines: found,
            viewOnly: path.endsWith('.mcp.json'),
            lossy: false,
          },
        ]
      : [];
  });
}

function workspaceApi(world: MockWorld): Partial<WorkspaceApi> {
  return {
    wsQuickOpen: async (root: string, query: string, limit: number, dirs: boolean) =>
      okData({
        items: quickMatches(root, query, limit, dirs),
        indexed: Object.keys(treeOf(root)).length,
        complete: true,
        truncated: false,
      }),
    searchRoot: async (root: string, options: SearchOptions, on: (event: SearchEvent_Serialize) => void) => {
      const found = searchTree(root, options);
      setTimeout(() => {
        if (found.length) on({ kind: 'files', files: found });
        const summary = {
          files: found.length,
          lines: found.reduce((n, f) => n + f.lines.length, 0),
          matches: found.reduce((n, f) => n + f.lines.reduce((m, l) => m + l.matches.length, 0), 0),
          searched: Object.keys(treeOf(root)).length,
          skippedLarge: 0,
          limitHit: false,
          cancelled: false,
          elapsedMs: 1,
          firstMs: 1,
          error: null,
        };
        on({ kind: 'done', summary });
      }, 60);
      return { id: 1 };
    },
    wsSearchCancel: async () => okData(null) as never,
    wsReplace: async (root: string, options: SearchOptions, replacement: string, files: ReplaceFile[]) => {
      const tree = treeOf(root);
      return okData(
        files.map((f) => {
          const text = tree[f.path];
          if (typeof text !== 'string' || versionOf(root, f.path, text).tag !== f.version.tag)
            return { path: f.path, replaced: 0, error: 'conflict', version: null };
          let replaced = 0;
          const next = lines(text)
            .map((line, i) => {
              if (!f.lines.includes(i + 1)) return line;
              const parts = line.split(options.pattern);
              replaced += parts.length - 1;
              return parts.join(replacement);
            })
            .join(LF);
          tree[f.path] = next;
          versions.set(`${root}|${f.path}`, (versions.get(`${root}|${f.path}`) ?? 0) + 1);
          queueMicrotask(() => changed(root, f.path, 'changed'));
          return { path: f.path, replaced, error: null, version: versionOf(root, f.path, next) };
        }),
      ) as never;
    },
    wsRoots: async (scope: WsScope) => {
      const project = projectOfScope(world, scope);
      const root = project ? rootOf(world, project) : null;
      return okData(root ? [root] : []);
    },
    // Every mock project's folder is a root.
    wsRefusedRoots: async () => okData([]),
    fsList: async (root: string, path: string) =>
      okData({ entries: entriesOf(root, path), truncated: false }) as never,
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
    wsPickFile: async () => okData(null) as never,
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
      for (const p of paths)
        for (const key of Object.keys(tree))
          if (key === p || key.startsWith(`${p}/`)) Reflect.deleteProperty(tree, key);
      queueMicrotask(() => paths.forEach((p) => changed(root, p, 'removed')));
      return okData(null) as never;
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
    openExternal: async () => okData(null) as never,
    externalApps: async () =>
      okData([
        { target: 'vscode', installed: true },
        { target: 'cursor', installed: false },
        { target: 'zed', installed: false },
      ]) as never,
    // The core's rule, for the names the mocks hold: programs and scripts never.
    defaultAppAllowed: async (names: string[]) =>
      okData(
        names.map(
          (n) =>
            !/\.(?:exe|dll|msi|bat|cmd|ps1|psm1|js|mjs|cjs|vbs|lnk|reg|jar|py|pyw|sh|bash)[. ]*$/iu.test(n),
        ),
      ) as never,
    cadStatus: async () => okData({ installed: true, version: '1.0' }) as never,
  };
}

/** The mock images as data addresses (the real app serves `monolith-fs` ones). */
export function mockFileUrls(root: { id: string }, path: string): string | null {
  return root.id.startsWith('root-') ? mockImageUrl(path) : null;
}

export const workspace: MockArea = {
  flags: {
    'write-fails': 'saving a file fails (another program holds it)',
    'file-readonly': 'files have the read-only attribute: a save asks first',
    'file-lossy': 'files read with decode errors, so they are read-only',
    'file-linked': 'files are reached through a link, so they are read-only',
    'file-changes': 'another program changes a file 1.5 s after it was read',
    'file-deleted': 'another program deletes a file 1.5 s after it was read',
    'save-as-outside': 'the save dialog of an unsaved new file names a place outside the project',
    'save-as-cancel': 'the save dialog of an unsaved new file is cancelled',
    'draft-stale': 'a seeded draft was made on another version of its file (it opens as a conflict)',
    'drafts-full': 'no draft can be kept (the folder is full)',
  },
  // Each load is a fresh start: no draft of another world comes back.
  init: () => {
    DRAFTS.clear();
    nextDraft = 1;
  },
  reference: () => {
    for (const [id, tree] of Object.entries(REFERENCE_TREES)) TREES[id] = { ...tree };
  },
  workspace: workspaceApi,
};
