// DEV ONLY. W3-06a's workspace commands in the dev mocks (W3-13 phase B): the projects'
// folders as roots, a small fake tree for the Files view, file texts for file tabs, and
// path resolution inside the roots for the chat's path links. Nothing here touches a disk;
// paths use the mocks' placeholder folders.

import type { FsEntry, RootInfo, RootPath, TextFile, WsScope } from '$lib/ipc/bindings';
import type { WorkspaceApi } from '$lib/workspace';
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
const TREES: Readonly<Record<string, Readonly<Record<string, string | null>>>> = {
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

const treeOf = (rootId: string) => TREES[rootId.replace(/^root-/u, '')] ?? {};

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
            ? { stat: { size: treeOf(root)[p]?.length ?? 0 } as never, error: null }
            : { stat: null, error: 'notFound' as const },
        ),
      ) as never,
    fsReadText: async (root: string, path: string) => {
      const text = treeOf(root)[path];
      if (typeof text !== 'string')
        return {
          status: 'error' as const,
          error: { kind: 'notFound', code: 'notFound', message: 'no such file' },
        } as never;
      const file = {
        text,
        meta: {
          encoding: 'UTF-8',
          source: 'detected',
          bom: false,
          eol: 'lf',
          finalNewline: true,
          lossy: false,
        },
        version: { size: text.length, mtimeNs: 0, sha256: '' },
      } as unknown as TextFile;
      return okData(file) as never;
    },
  };
}

export const workspace: MockArea = {
  flags: {
    'keep-layout': 'keep the tab sets of an earlier load (each dev-mock load starts fresh otherwise)',
  },
  workspace: workspaceApi,
};
