// DEV ONLY. The turn the pictures of a turn's work draw (flag `worklog`, with `ref`, in "Clamp
// terminal resize"): a thought in words, two reads, an agent that checks the callers, another
// thought, an edit, a test run with its output, a last thought and the answer with its reply's
// tokens; its line says 1m 34s and 6,000 tokens. With `worklog-live` the test run still goes on;
// with `worklog-failed` a first test run fails before the edit. Nothing here is real data; paths
// use placeholders.

import type { Script } from './script';

/** A file of `total` lines as the CLI's Read returns it (each line after its number and a tab). */
function fileOf(first: readonly string[], total: number): string {
  return Array.from({ length: total }, (_, i) => `${i + 1}\t${first[i] ?? `    // ${i + 1}`}`).join('\n');
}

const SESSION_RS = [
  'use crate::pty::Pty;',
  'use crate::limits::size_for;',
  '',
  '/// A login console: its pseudo console and the size it was last given.',
  'pub struct Session {',
  '    pty: Pty,',
  '    last_size: (u16, u16),',
  '}',
  '',
  'impl Session {',
];
const LIFECYCLE_RS = [
  'use crate::session::Session;',
  '',
  '/// Starts a session and replays its last frame after a re-attach.',
  'pub fn launch(cfg: &Config) -> Result<Session> {',
  '    let mut session = Session::open(cfg)?;',
  '    session.resize(cfg.cols, cfg.rows)?;',
  '    Ok(session)',
  '}',
  '',
  'pub fn replay(session: &mut Session, state: &State) -> Result<()> {',
];

const CALLERS = [
  'crates/runtime/src/session.rs:142:            Event::Resize { cols, rows } => self.resize(cols, rows)?,',
  'crates/runtime/src/lifecycle.rs:211:        session.resize(state.cols, state.rows)?;',
].join('\n');

const AGENT_REPORT =
  'Two callers, both through `Session::resize`: the PTY’s `Event::Resize` handler in `session.rs` and the replay in `lifecycle.rs`. Neither clamps the size.';

/** The change of `session.rs`, as the CLI's patch has it: four lines in, one out, three around. */
const PATCH = {
  oldStart: 87,
  oldLines: 4,
  newStart: 87,
  newLines: 7,
  lines: [
    '     /// Resizes the pseudo console.',
    '+    /// Clamps to what the host accepts (1000 × 500) and keeps the size, so a replay after re-attach starts at the right width.',
    '     pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {',
    '-        self.pty.set_size(cols, rows)?;',
    '+        let (cols, rows) = size_for(cols, rows);',
    '+        self.last_size = (cols, rows);',
    '+        self.pty.set_size(cols, rows)?;',
    '         Ok(())',
  ],
};

const TEST_OUT = [
  '   Compiling runtime v0.4.0 (crates/runtime)',
  '    Finished `test` profile [unoptimized + debuginfo] target(s) in 38.12s',
  '     Running unittests src/lib.rs (target/debug/deps/runtime-3f2a9c1d)',
  '',
  'running 3 tests',
  'test limits::size_for_keeps_small_sizes ... ok',
  'test limits::size_for_clamps_wide_sizes ... ok',
  'test limits::size_for_clamps_tall_sizes ... ok',
  '',
  'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 9 filtered out; finished in 0.01s',
  '',
  '     Running tests/session.rs (target/debug/deps/session-8d41b07e)',
  '',
  'running 3 tests',
  'test session::resize_clamps_to_the_host_limits ... ok',
  'test session::resize_keeps_the_last_size ... ok',
  'test lifecycle::replay_uses_the_kept_size ... ok',
  'test result: ok. 3 passed; 0 failed; 0 ignored; finished in 0.04s',
].join('\n');

const TEST_FAILED = [
  'Exit code 101',
  '   Compiling runtime v0.4.0 (crates/runtime)',
  'error[E0609]: no field `last_size` on type `&mut Session`',
  '  --> crates/runtime/src/lifecycle.rs:214:24',
  '   |',
  '214 |     let (cols, rows) = session.last_size;',
  '   |                                ^^^^^^^^^ unknown field',
  '',
  'error: could not compile `runtime` (lib test) due to 1 previous error',
].join('\n');

/** The turn; `file` makes a path of the project from a relative one. */
export function worklogTurn(
  s: Script,
  file: (rel: string) => string,
  how: { live: boolean; failed: boolean },
): void {
  s.user('Clamp resize in the runtime crate too, and keep the last size.');
  s.status('working', 30);
  s.thinking(
    'The limits live in the runtime crate. Before I clamp anything I want to see every place the size reaches the pseudo console.',
    6_000,
  );
  for (const [rel, first, total] of [
    ['crates/runtime/src/session.rs', SESSION_RS, 212],
    ['crates/runtime/src/lifecycle.rs', LIFECYCLE_RS, 248],
  ] as const) {
    const path = file(rel);
    s.tool('Read', 'read', { file_path: path }, fileOf(first, total), {
      ms: 60,
      structured: {
        kind: 'read',
        tool: 'Read',
        type: 'text',
        filePath: path,
        startLine: 1,
        numLines: total,
        totalLines: total,
      },
    });
  }
  s.subagent(
    'Explore',
    'Check resize callers',
    (parent) => {
      s.tool('Grep', 'search', { pattern: '\\.resize\\(', path: file('crates') }, CALLERS, {
        parent,
        ms: 80,
      });
      s.tool(
        'Read',
        'read',
        { file_path: file('crates/runtime/src/lifecycle.rs') },
        fileOf(LIFECYCLE_RS, 248),
        {
          parent,
          ms: 60,
        },
      );
    },
    AGENT_REPORT,
    {
      prompt: 'Find every caller of Session::resize in the runtime crate and say whether it clamps the size.',
      structured: {
        agentType: 'Explore',
        totalToolUseCount: 4,
        totalDurationMs: 31_000,
        totalTokens: 18_400,
      },
    },
  );
  s.thinking(
    'Both callers go through `Session::resize`, so the clamp belongs there. The replay should start from the size it keeps.',
    3_000,
  );
  const test = { command: 'cargo test -p runtime resize', description: 'Run the resize tests' };
  if (how.failed) s.tool('Bash', 'bash', test, { error: TEST_FAILED }, { ms: 9_000 });
  const session = file('crates/runtime/src/session.rs');
  s.tool(
    'Edit',
    'edit',
    {
      file_path: session,
      old_string:
        '    /// Resizes the pseudo console.\n    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {\n        self.pty.set_size(cols, rows)?;',
      new_string:
        '    /// Resizes the pseudo console.\n    /// Clamps to what the host accepts (1000 × 500) and keeps the size, so a replay after re-attach starts at the right width.\n    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {\n        let (cols, rows) = size_for(cols, rows);\n        self.last_size = (cols, rows);\n        self.pty.set_size(cols, rows)?;',
    },
    'The file was updated.',
    {
      structured: {
        kind: 'edit',
        tool: 'Edit',
        filePath: session,
        userModified: false,
        replaceAll: false,
        patchBytes: PATCH.lines.reduce((n, l) => n + l.length + 1, 0),
        patch: [PATCH],
      },
    },
  );
  if (how.live) {
    // What the model wrote in the turn so far, said on its line.
    s.output(2_140, 40, 41_800);
    s.tool('Bash', 'bash', test, null);
    // The test run began 16 s ago.
    s.status('working', 16_000);
    return;
  }
  s.tool('Bash', 'bash', test, TEST_OUT, { ms: 42_000 });
  s.thinking('Tests pass. The replay starts from the kept size, so nothing else needs the clamp.', 4_000);
  s.text(
    'Resize now goes through `size_for`, so the terminal never gets more than 1000 × 500. The last size is kept, so a replay after re-attach starts at the right width.',
  );
  s.output(1_131);
  // The line says the 6,000 the model wrote in the turn.
  s.add('turnCompleted', {
    durationMs: 94_000,
    numTurns: 9,
    costUsd: 0.21,
    usage: { input: 4_000, output: 6_000, cacheRead: 40_000, cacheWrite: 38_000, thinking: 2_000 },
    contextTokens: 44_000,
    contextWindow: 200_000,
  });
  s.status('idle', 30);
}
