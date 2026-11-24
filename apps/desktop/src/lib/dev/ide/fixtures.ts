// DEV ONLY (W3-13 phase A). Fake files, tree, git log, problems and shell output for the
// IDE layout mock. They follow the dev mocks' demo chat m1 ("Wire the PTY host into the
// session view"), which clamps the PTY resize and adds a test. Nothing here is real data;
// paths use the dev mocks' placeholder project at C:\src\dardanus.

export interface MockFile {
  /** Relative to the project root. */
  path: string;
  lang: string;
  text: string;
  /** 1-based lines a chat changed and nobody reviewed yet. */
  agentLines?: readonly number[];
  /** The caret: 1-based line and column. */
  cursor?: { line: number; col: number };
}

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

const RESIZE_RS = `use dardanus_pty::{clamp, MAX_COLS, MAX_ROWS};

#[test]
fn clamps_zero_to_the_minimum() {
    assert_eq!(clamp(0, 0), (2, 1));
}

#[test]
fn keeps_the_maximum() {
    assert_eq!(clamp(MAX_COLS, MAX_ROWS), (MAX_COLS, MAX_ROWS));
}

#[test]
fn clamps_one_past_the_maximum() {
    assert_eq!(clamp(MAX_COLS + 1, MAX_ROWS + 1), (MAX_COLS, MAX_ROWS));
}
`;

export const FILES: Readonly<Record<string, MockFile>> = {
  session: {
    path: 'crates/dardanus-pty/src/session.rs',
    lang: 'rust',
    text: SESSION_RS,
    agentLines: [21, 22, 25],
    cursor: { line: 21, col: 26 },
  },
  resize: {
    path: 'crates/dardanus-pty/tests/resize.rs',
    lang: 'rust',
    text: RESIZE_RS,
    agentLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    cursor: { line: 5, col: 5 },
  },
};

/** The diff tab: the working tree against HEAD. */
export const LIB_DIFF = {
  path: 'crates/dardanus-pty/src/lib.rs',
  old: `//! Windows pseudo consoles (brief 4.2).

pub mod replay;
pub mod session;

pub use session::Session;

pub type Result<T> = std::result::Result<T, Error>;
`,
  new: `//! Windows pseudo consoles (brief 4.2).

pub mod replay;
pub mod session;

pub use session::{Session, MAX_COLS, MAX_ROWS};

pub type Result<T> = std::result::Result<T, Error>;

/// Packs a console size into one atomic word.
pub const fn pack(cols: u16, rows: u16) -> u32 {
    (cols as u32) << 16 | rows as u32
}
`,
};

export interface TreeNode {
  name: string;
  depth: number;
  dir?: boolean;
  open?: boolean;
  /** Changed by a chat, not reviewed. */
  agent?: boolean;
  /** Git status letter (W4-04): M modified, A added, U untracked. */
  git?: 'M' | 'A' | 'U';
  selected?: boolean;
  /** Dimmed: ignored by .gitignore. */
  ignored?: boolean;
  /** The root of a nested repository (badged; its own entry in the Git view). */
  repo?: boolean;
}

export const TREE: readonly TreeNode[] = [
  { name: '.github', depth: 0, dir: true },
  { name: 'apps', depth: 0, dir: true },
  { name: 'crates', depth: 0, dir: true, open: true },
  { name: 'dardanus-core', depth: 1, dir: true },
  { name: 'dardanus-pty', depth: 1, dir: true, open: true },
  { name: 'src', depth: 2, dir: true, open: true },
  { name: 'lib.rs', depth: 3, agent: true, git: 'M' },
  { name: 'replay.rs', depth: 3 },
  { name: 'session.rs', depth: 3, agent: true, git: 'M', selected: true },
  { name: 'tests', depth: 2, dir: true, open: true },
  { name: 'conpty.rs', depth: 3 },
  { name: 'replay.rs', depth: 3 },
  { name: 'resize.rs', depth: 3, agent: true, git: 'A' },
  { name: 'Cargo.toml', depth: 2 },
  { name: 'dardanus-store', depth: 1, dir: true },
  { name: 'fake-claude', depth: 1, dir: true },
  { name: 'docs', depth: 0, dir: true },
  { name: 'scripts', depth: 0, dir: true },
  { name: 'target', depth: 0, dir: true, ignored: true },
  { name: 'vendor', depth: 0, dir: true, open: true },
  { name: 'conpty-sys', depth: 1, dir: true, repo: true },
  { name: '.gitignore', depth: 0 },
  { name: 'Cargo.toml', depth: 0 },
  { name: 'README.md', depth: 0 },
];

export interface GitChange {
  name: string;
  dir: string;
  status: 'M' | 'A';
  agent?: boolean;
}

export const GIT_CHANGES: readonly GitChange[] = [
  { name: 'lib.rs', dir: 'crates/dardanus-pty/src', status: 'M', agent: true },
  { name: 'session.rs', dir: 'crates/dardanus-pty/src', status: 'M', agent: true },
  { name: 'resize.rs', dir: 'crates/dardanus-pty/tests', status: 'A', agent: true },
];

/** A repository found in the project's folder (W4-04 discovers them; no network). */
export interface Repo {
  name: string;
  /** Relative to the project's folder ('' for the folder itself). */
  path: string;
  kind: 'root' | 'nested' | 'submodule';
  branch: string;
  ahead?: number;
  behind?: number;
  changes: readonly GitChange[];
  /** Its worktrees: Dardanus's own name the chat that runs there. */
  worktrees?: readonly { branch: string; chat?: string; changes: number }[];
  /** Expanded in the Git view. */
  open?: boolean;
}

export const REPOS: readonly Repo[] = [
  {
    name: 'dardanus',
    path: '',
    kind: 'root',
    branch: 'main',
    ahead: 2,
    changes: GIT_CHANGES,
    open: true,
    worktrees: [
      { branch: 'task/bridge-hooks', chat: "Review the bridge plugin's hook responses", changes: 1 },
    ],
  },
  {
    name: 'conpty-sys',
    path: 'vendor/conpty-sys',
    kind: 'nested',
    branch: 'v0.4.2',
    behind: 3,
    changes: [{ name: 'build.rs', dir: '', status: 'M' }],
  },
];

export interface Commit {
  subject: string;
  hash: string;
  when: string;
  refs?: readonly string[];
  /** Lane of the dot (0 main line, 1 a side branch) and whether it merges here. */
  lane: 0 | 1;
  merge?: boolean;
}

export const COMMITS: readonly Commit[] = [
  {
    subject: 'feat(pty): keep the last console size',
    hash: '4c1e9a2',
    when: '2 h ago',
    refs: ['task/resize-clamp'],
    lane: 0,
  },
  { subject: 'test(pty): conpty smoke test on a narrow console', hash: '9b07d3f', when: '3 h ago', lane: 0 },
  {
    subject: 'Merge task/replay-size: replay starts at the attach size',
    hash: '1f6a0c4',
    when: '5 h ago',
    refs: ['main'],
    lane: 0,
    merge: true,
  },
  { subject: 'fix(pty): replay starts at the attach size', hash: '7d2b8e1', when: '6 h ago', lane: 1 },
  { subject: 'docs: pty notes after the resize review', hash: 'e3c4f90', when: 'yesterday', lane: 0 },
  { subject: 'refactor(pty): one session type per console', hash: '0a9d5b7', when: 'yesterday', lane: 1 },
  { subject: 'chore: bump the windows crate', hash: 'b58e21c', when: '2 days ago', lane: 0 },
  { subject: 'feat(store): archive chats per project', hash: '6e7f014', when: '2 days ago', lane: 0 },
  { subject: 'fix(ui): keep the sidebar width on reload', hash: 'c2d9a33', when: '3 days ago', lane: 0 },
  { subject: 'test(store): migration order', hash: '5a10be8', when: '3 days ago', lane: 0 },
];

export interface Problem {
  file: string;
  dir: string;
  severity: 'warning' | 'error';
  message: string;
  source: string;
  at: string;
}

export const PROBLEMS: readonly Problem[] = [
  {
    file: 'session.rs',
    dir: 'crates/dardanus-pty/src',
    severity: 'warning',
    message: 'casting `u16` to `i16` may wrap around the value',
    source: 'clippy',
    at: '23, 29',
  },
  {
    file: 'resize.rs',
    dir: 'crates/dardanus-pty/tests',
    severity: 'error',
    message: 'unresolved import `dardanus_pty::clamp`',
    source: 'rustc',
    at: '1, 20',
  },
];

/** One line of shell output: runs of text, each with an optional colour role. */
export type ShellRun = { text: string; tone?: 'prompt' | 'command' | 'ok' | 'dim' | 'bold' };

export const SHELL: readonly (readonly ShellRun[])[] = [
  [
    { text: 'PS C:\\src\\dardanus> ', tone: 'prompt' },
    { text: 'cargo test -p dardanus-pty --test resize', tone: 'command' },
  ],
  [
    { text: '   Compiling', tone: 'ok' },
    { text: ' dardanus-pty v0.1.0 (C:\\src\\dardanus\\crates\\dardanus-pty)' },
  ],
  [
    { text: '    Finished', tone: 'ok' },
    { text: ' `test` profile [unoptimized + debuginfo] target(s) in 6.84s' },
  ],
  [
    { text: '     Running', tone: 'ok' },
    { text: ' tests\\resize.rs (target\\debug\\deps\\resize-3f2c.exe)' },
  ],
  [{ text: 'running 3 tests' }],
  [{ text: 'test clamps_zero_to_the_minimum ... ' }, { text: 'ok', tone: 'ok' }],
  [{ text: 'test keeps_the_maximum ... ' }, { text: 'ok', tone: 'ok' }],
  [{ text: 'test clamps_one_past_the_maximum ... ' }, { text: 'ok', tone: 'ok' }],
  [],
  [
    { text: 'test result: ' },
    { text: 'ok', tone: 'ok' },
    { text: '. 3 passed; 0 failed; 0 ignored; finished in 0.02s' },
  ],
  [{ text: 'PS C:\\src\\dardanus> ', tone: 'prompt' }],
];
