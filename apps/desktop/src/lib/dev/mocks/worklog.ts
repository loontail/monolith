// DEV ONLY. The turn the picture of the journal draws (flag `worklog`, with `ref`, in "Clamp
// terminal resize"): a restart line, thoughts in words and one without, reads and searches, a
// search that exits 1, a command with its output, edits and a long test run, each a message of its
// own, an answer with its reply's tokens. With `worklog-live` the test run still goes on. Nothing
// here is real data; paths use placeholders.

import type { Script } from './script';

const GREP_OUT = [
  'src/session.rs:88:    pub fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {',
  'src/session.rs:91:        self.pty.set_size(cols, rows)?;',
  'src/session.rs:142:            Event::Resize { cols, rows } => self.resize(cols, rows)?,',
  'src/pty/conpty.rs:57:    pub fn set_size(&self, cols: u16, rows: u16) -> io::Result<()> {',
  'src/pty/conpty.rs:58:        let size = COORD { X: cols as i16, Y: rows as i16 };',
  'src/pty/conpty.rs:59:        unsafe { ResizePseudoConsole(self.handle, size) }.ok()?;',
  'src/lifecycle.rs:203:    // Replays the last frame after a resize.',
  'src/lifecycle.rs:211:        session.resize(state.cols, state.rows)?;',
  '---TESTS---',
  'tests/session.rs:14:fn resize_keeps_the_last_size() {',
  'tests/session.rs:22:    session.resize(120, 40).unwrap();',
].join('\n');

/** `lines` numbered lines of a file's new text. */
const added = (what: string, lines: number): string =>
  Array.from({ length: lines }, (_, i) => `        // ${what} ${i + 1}`).join('\n');

/** The turn; `file` makes a path of the project from a relative one. */
export function worklogTurn(s: Script, file: (rel: string) => string, live: boolean): void {
  s.user('Clamp resize in the runtime crate too, and keep the last size.');
  s.add(
    'notification',
    {
      message:
        'Restarting this chat: Bypass permissions was turned on. Approvals you gave in this chat will be asked again.',
      level: 'notice',
      source: 'monolith',
      code: 'bypassRestart',
    },
    200,
  );
  s.status('working', 30);
  s.thinking(
    'The limits are in the runtime crate. Before I clamp anything I want to see every place the size reaches the pseudo console.',
    6_000,
  );
  s.text('I’ll find every caller of `resize` first.');
  s.output(1_104);
  for (const rel of ['src/session.rs', 'src/pty/conpty.rs', 'src/lifecycle.rs'])
    s.tool('Read', 'read', { file_path: file(`crates/runtime/${rel}`) }, 'pub fn resize() {}', { ms: 60 });
  for (const pattern of ['ResizePseudoConsole', 'size_for'])
    s.tool('Grep', 'search', { pattern, path: file('crates/runtime') }, 'src\\session.rs:88:', { ms: 80 });
  s.tool(
    'Bash',
    'bash',
    { command: 'rg -n "MAX_COLS|MAX_ROWS|fn size_for" crates/runtime/src crates/runtime/tests' },
    { error: 'Exit code 1' },
    { ms: 300 },
  );
  s.thinking(
    'No `MAX_COLS` in the runtime crate: the limits live in the PTY crate only. A wider search over the sources and the tests shows who passes a size.',
    3_000,
  );
  s.tool(
    'Bash',
    'bash',
    {
      command:
        "cd crates/runtime && git grep -n -E '(resize|set_size|ResizePseudoConsole|COORD\\s*\\{)' -- 'src/**/*.rs' ':!src/bin' | head -40; echo ---TESTS---; git grep -n resize -- tests",
    },
    GREP_OUT,
    { ms: 1_200 },
  );
  s.thinking('', 12_000);
  s.tool(
    'Edit',
    'edit',
    {
      file_path: file('crates/runtime/src/session.rs'),
      old_string: '        self.pty.set_size(cols, rows)?;\n        Ok(())',
      new_string: added('clamp', 12),
    },
    'The file was updated.',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: file('crates/runtime/src/lifecycle.rs'),
      old_string: '        session.resize(state.cols, state.rows)?;',
      new_string: added('replay', 6),
    },
    'The file was updated.',
  );
  const test = { command: 'cargo test -p runtime resize', description: 'Run the resize tests' };
  if (live) {
    s.tool('Bash', 'bash', test, null);
    // The test run began 14 s ago.
    s.status('working', 14_000);
    return;
  }
  s.tool('Bash', 'bash', test, 'test session::resize_keeps_the_last_size ... ok', { ms: 42_000 });
  s.thinking('Tests pass. The replay starts from the kept size, so nothing else needs the clamp.', 4_000);
  s.text(
    'Resize now goes through `size_for`, so the terminal never gets more than 1000 × 500. The last size is kept, so a replay after re-attach starts at the right width.',
  );
  s.output(1_131);
  // The line says the 6k the model wrote; its tooltip the input and the cache besides.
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
