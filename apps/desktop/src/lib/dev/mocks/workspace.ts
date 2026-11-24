// DEV ONLY. The workspace commands in the dev mocks (W3-13 phase B, W3-14): the projects'
// folders as roots, a small fake tree for the Files view, file texts for file tabs, path
// resolution inside the roots for the chat's path links, and W3-14's writes and file
// operations on that in-memory tree, with change batches for the watcher. Nothing here
// touches a disk; paths use the mocks' placeholder folders.

import type { FsChangeBatch, FsEntry, RootInfo, RootPath, TextFile, WsScope } from '$lib/ipc/bindings';
import { openedTextBody, type WorkspaceApi } from '$lib/workspace';
import { okData, type MockArea } from './registry';
import { PROJECTS } from './sidebar';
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

const RESIZE_RS = `use dardanus_pty::{MAX_COLS, MAX_ROWS};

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
name = "dardanus-pty"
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
    'crates/dardanus-core': null,
    'crates/dardanus-core/src': null,
    'crates/dardanus-core/src/lib.rs': '//! Core types (placeholder).\n',
    'crates/dardanus-pty': null,
    'crates/dardanus-pty/Cargo.toml': CARGO,
    'crates/dardanus-pty/src': null,
    'crates/dardanus-pty/src/lib.rs': LIB_RS,
    'crates/dardanus-pty/src/replay.rs': '//! ResizePseudoConsole is called after a replay.\n',
    'crates/dardanus-pty/src/session.rs': SESSION_RS,
    'crates/dardanus-pty/tests': null,
    'crates/dardanus-pty/tests/conpty.rs': '// ResizePseudoConsole smoke test (placeholder).\n',
    'crates/dardanus-pty/tests/resize.rs': RESIZE_RS,
    'crates/dardanus-store': null,
    docs: null,
    'docs/brief.md': '# Brief\n\nPlaceholder.\n',
    scripts: null,
    target: null,
    '.gitignore': 'target/\n',
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n',
    'README.md': '# dardanus\n\nPlaceholder readme of the dev mocks.\n',
  },
  mockp2: {
    src: null,
    'src/main.ts': 'console.log("launcher");\n',
    'README.md': '# loontail-launcher\n',
  },
};

const IGNORED = new Set(['target']);

function rootOf(projectId: string): RootInfo | null {
  const project = PROJECTS.find((p) => p.id === projectId);
  if (!project) return null;
  return {
    id: `root-${projectId}`,
    kind: 'project',
    name: project.name,
    path: project.path,
    readOnly: false,
    isFile: false,
    fileBase: '',
    thumbBase: '',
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
        kind: text === null ? 'dir' : 'file',
        link: null,
        ignored: IGNORED.has(path),
        hidden: name.startsWith('.'),
      } as unknown as FsEntry;
    });
}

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

function workspaceApi(world: MockWorld): Partial<WorkspaceApi> {
  return {
    wsRoots: async (scope: WsScope) => {
      const project = projectOfScope(world, scope);
      const root = project ? rootOf(project) : null;
      return okData(root ? [root] : []);
    },
    fsList: async (root: string, path: string) =>
      okData({ entries: entriesOf(root, path), truncated: false }) as never,
    fsResolve: async (scope: WsScope, paths: string[]) => {
      const project = projectOfScope(world, scope);
      const root = project ? rootOf(project) : null;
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
                  name: p.split('/').pop() ?? p,
                  isDir: treeOf(root)[p] === null,
                  size: treeOf(root)[p]?.length ?? 0,
                  readOnly: false,
                  version: versionOf(root, p, treeOf(root)[p] ?? ''),
                } as never,
                error: null,
              }
            : { stat: null, error: 'notFound' as const },
        ),
      ) as never,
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
      if (typeof text !== 'string') return fail('notFound');
      return okData(
        openedTextBody({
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
          access: path.endsWith('.mcp.json') ? 'viewOnly' : 'writable',
        }),
      ) as never;
    },
    fsAccess: async (root: string, path: string) =>
      path in treeOf(root)
        ? (okData(path.endsWith('.mcp.json') ? 'viewOnly' : 'writable') as never)
        : fail('notFound'),
    fsWriteText: async (
      root: string,
      path: string,
      text: string,
      _encoding: unknown,
      expected: { tag: string } | null,
    ) => {
      const tree = treeOf(root);
      const now = tree[path];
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
  };
}

export const workspace: MockArea = {
  flags: {
    'keep-layout': 'keep the tab sets of an earlier load (each dev-mock load starts fresh otherwise)',
  },
  workspace: workspaceApi,
};
