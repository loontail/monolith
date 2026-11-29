// DEV ONLY. The files of the approved picture's projects (flag `ref`, reference.ts): relative
// path to text, or null for a folder. `session.rs` has its drawn lines at 86 to 97, and ends there
// (no line break after the last).

const SESSION_RS = `//! One pseudo console with the process in it.
//! Every size goes through here, whoever asks.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use atlas_pty::{Pty, Ring};

use crate::lifecycle::{Exit, Phase};
use crate::replay::Replay;

/// The widest console the runtime accepts.
pub const MAX_COLS: u16 = 1000;
/// The tallest console the runtime accepts.
pub const MAX_ROWS: u16 = 500;
/// What a console without a window gets.
const FALLBACK: (u16, u16) = (80, 24);
/// How much output a replay keeps.
/// Past it the oldest goes first.
const RING: usize = 256 * 1024;

/// A size inside the runtime limits.
pub fn size_for(cols: u16, rows: u16) -> (u16, u16) {
    if cols == 0 || rows == 0 {
        return FALLBACK;
    }
    (cols.min(MAX_COLS), rows.min(MAX_ROWS))
}

/// Both numbers in one, so a reader never sees half a resize.
fn pack(cols: u16, rows: u16) -> u32 {
    u32::from(cols) << 16 | u32::from(rows)
}

fn unpack(size: u32) -> (u16, u16) {
    ((size >> 16) as u16, size as u16)
}

/// The last size set, as one number.
#[derive(Default)]
struct LastSize(AtomicU32);

impl LastSize {
    fn store(&self, size: u32) {
        self.0.store(size, Ordering::Release);
    }

    fn load(&self) -> (u16, u16) {
        unpack(self.0.load(Ordering::Acquire))
    }
}

pub struct Session {
    pty: Pty,
    ring: Arc<Ring>,
    last_size: LastSize,
    phase: Mutex<Phase>,
}

impl Session {
    /// Starts the program in a console of the given size.
    pub fn start(program: &str, cols: u16, rows: u16) -> std::io::Result<Session> {
        let (cols, rows) = size_for(cols, rows);
        let ring = Arc::new(Ring::with_capacity(RING));
        let pty = Pty::spawn(program, cols, rows, Arc::clone(&ring))?;
        let session = Session {
            pty,
            ring,
            last_size: LastSize::default(),
            phase: Mutex::new(Phase::Starting),
        };
        session.last_size.store(pack(cols, rows));
        Ok(session)
    }

    /// Ends the program and waits for it.
    pub fn end(&self) -> Exit {
        let mut phase = self.phase.lock().expect("phase");
        *phase = Phase::Ending;
        let exit = self.pty.end();
        *phase = Phase::Ended(exit);
        exit
    }
}

impl Session {
    /// Applies the window size, inside the runtime limits.
    pub fn resize(&self, cols: u16, rows: u16) {
        let (cols, rows) = size_for(cols, rows);
        self.last_size.store(pack(cols, rows));
        self.pty.resize(cols, rows);
    }

    pub fn replay(&self) -> Replay {
        Replay::sized(&self.ring, self.last_size.load())
    }
}`;

const LIFECYCLE_RS = `//! How a session starts, runs and ends.

use std::time::Duration;

/// How long a program may take to end by itself.
pub const GRACE: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Exit {
    pub code: i32,
    pub forced: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Starting,
    Running,
    Ending,
    Ended(Exit),
}
`;

const RESIZE_RS = `use atlas_runtime::session::{size_for, MAX_COLS, MAX_ROWS};

#[test]
fn clamps_to_limits() {
    assert_eq!(size_for(4000, 900), (MAX_COLS, MAX_ROWS));
    assert_eq!(size_for(120, 40), (120, 40));
}

#[test]
fn a_console_without_a_window_gets_the_fallback() {
    assert_eq!(size_for(0, 40), (80, 24));
    assert_eq!(size_for(120, 0), (80, 24));
}
`;

const LIB_RS = `//! Windows pseudo consoles.

mod ring;

pub use ring::Ring;

pub type Result<T> = std::result::Result<T, Error>;
`;

const REPORT_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sessions</title>
  </head>
  <body>
    <h1>Sessions</h1>
    <p>How every session started, resized and ended this week.</p>
  </body>
</html>
`;

/** A Svelte file: no grammar of its own, HTML's colours it (the status line says both). */
const USAGE_PANE = `<script lang="ts">
  // The usage pane: the context the chat holds and the plan's limits.
  import { usage } from '$lib/stores';
  import UsageBar from './UsageBar.svelte';
  import LimitRow from './LimitRow.svelte';

  let { chat }: { chat: ChatId } = $props();
  let view = $derived(usage.of(chat));
</script>

<section class="grid gap-4" aria-label="Usage">
  <UsageBar used={view.used} limit={view.window} />
  {#each view.limits as limit (limit.id)}
    <LimitRow {limit} />
  {/each}
</section>
`;

/** A script with Windows line breaks. */
const DEPLOY_PS1 = `${[
  '# Builds the admin site.',
  "$ErrorActionPreference = 'Stop'",
  'pnpm install --frozen-lockfile',
  'pnpm build',
].join('\r\n')}\r\n`;

type Tree = Record<string, string | null>;

export const REFERENCE_TREES: Readonly<Record<string, Tree>> = {
  atlas: {
    apps: null,
    'apps/desktop': null,
    'apps/desktop/main.ts': 'console.log("atlas");\n',
    crates: null,
    'crates/bridge': null,
    'crates/bridge/Cargo.toml': '[package]\nname = "atlas-bridge"\nversion = "0.4.0"\nedition = "2024"\n',
    'crates/bridge/src': null,
    'crates/bridge/src/lib.rs': '//! Hook responses.\n',
    'crates/pty': null,
    'crates/pty/src': null,
    'crates/pty/src/lib.rs': LIB_RS,
    'crates/runtime': null,
    'crates/runtime/src': null,
    'crates/runtime/src/lifecycle.rs': LIFECYCLE_RS,
    'crates/runtime/src/session.rs': SESSION_RS,
    'crates/runtime/tests': null,
    'crates/runtime/tests/resize.rs': RESIZE_RS,
    docs: null,
    'docs/report.html': REPORT_HTML,
    scripts: null,
    'scripts/check.ps1': 'cargo test\n',
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\nresolver = "3"\n',
    'README.md': '# atlas\n\nA desktop host for agent sessions.\n',
    '.mcp.json': '{\n  "mcpServers": {}\n}\n',
  },
  'loontail-launcher': {
    src: null,
    'src/main.ts': 'console.log("launcher");\n',
    'src/tray.ts': 'export function menu(): string[] {\n  return ["Open", "Quit"];\n}\n',
    'README.md': '# loontail-launcher\n',
  },
  'billing-api': {
    src: null,
    'src/round.ts': 'export const round = (n: number): number => Math.round(n * 100) / 100;\n',
    'README.md': '# billing-api\n',
  },
  'web-admin': {
    scripts: null,
    'scripts/deploy.ps1': DEPLOY_PS1,
    src: null,
    'src/app.ts': 'export const title = "Admin";\n',
    'src/lib': null,
    'src/lib/UsagePane.svelte': USAGE_PANE,
    'README.md': '# web-admin\n',
  },
};

/** What the + menu and quick open offered before: the files the picture lists, in its order. */
export const REFERENCE_PICKED: readonly string[] = [
  'crates/runtime/src/session.rs',
  'crates/runtime/tests/resize.rs',
  'crates/pty/src/lib.rs',
  'docs/report.html',
  'README.md',
  'Cargo.toml',
];
