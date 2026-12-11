// DEV ONLY. Conversations in the dev mocks (the chat view): stored histories to replay (m1's
// demo with every kind of row, a long one, older chats), the replies that stream after a
// send, and the session controls. Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import { BYPASS_MODE, type InteractionRequest, type ChatSendResult } from '$lib/runtime/types';
import { bypassPolicyOff, bypassStartRefusal } from './bypass';
import { permissionCard } from './cards';
import { fail, later, ok, wait, type MockArea } from './registry';
import { p, Script } from './script';
import { initLive, initScript } from './session';
import type { MockChat } from './sidebar';
import type { MockSession } from './world';

/** A first message's first line as the core keeps it for a title (`title_from`). */
function firstLine(text: string): string {
  const line =
    text
      .split(/\r?\n/u)
      .find((l) => l.trim() !== '')
      ?.trim() ?? '';
  const chars = [...line.replace(/\p{Cc}/gu, '')];
  return chars.slice(0, 80).join('') + (chars.length > 80 ? '…' : '');
}

/** The title the CLI makes of a first message, as fake-claude makes it: its first five words. */
function madeTitle(text: string): string {
  const words = firstLine(text).replace(/…$/u, '').split(/\s+/u).filter(Boolean).slice(0, 5).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const SESSION_RS_OLD = [
  'pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {',
  '    let size = COORD { X: cols as i16, Y: rows as i16 };',
  '    unsafe { ResizePseudoConsole(self.handle, size) }?;',
  '    Ok(())',
  '}',
].join('\n');

const SESSION_RS_NEW = [
  'pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {',
  '    let cols = cols.clamp(2, MAX_COLS);',
  '    let rows = rows.clamp(1, MAX_ROWS);',
  '    let size = COORD { X: cols as i16, Y: rows as i16 };',
  '    unsafe { ResizePseudoConsole(self.handle, size) }?;',
  '    self.size.store(pack(cols, rows), Ordering::Relaxed);',
  '    Ok(())',
  '}',
].join('\n');

const READ_SESSION = [
  '     1\t//! One pseudo console with its child process (brief 4.2).',
  '     2\t',
  '     3\tuse std::sync::atomic::{AtomicU32, Ordering};',
  '     4\tuse windows::Win32::System::Console::{ResizePseudoConsole, COORD, HPCON};',
  '     5\t',
  '     6\tpub struct Session {',
  '     7\t    handle: HPCON,',
  '     8\t    size: AtomicU32,',
  '     9\t}',
  '    10\t',
  ...Array.from({ length: 30 }, (_, i) => `    ${String(i + 11).padStart(2, ' ')}\t    // …`),
].join('\n');

const TEST_FAIL = [
  '   Compiling monolith-pty v0.1.0 (C:\\src\\monolith\\crates\\monolith-pty)',
  'error[E0432]: unresolved import `monolith_pty::MAX_ROWS`',
  ' --> crates\\monolith-pty\\tests\\resize.rs:3:30',
  '  |',
  '3 | use monolith_pty::{MAX_COLS, MAX_ROWS};',
  '  |                              ^^^^^^^^ no `MAX_ROWS` in the root',
  '',
  'error: could not compile `monolith-pty` (test "resize") due to 1 previous error',
].join('\n');

const TEST_OK = [
  '   Compiling monolith-pty v0.1.0 (C:\\src\\monolith\\crates\\monolith-pty)',
  '    Finished `test` profile [unoptimized + debuginfo] target(s) in 6.84s',
  '     Running tests\\resize.rs',
  '',
  'running 3 tests',
  'test clamps_zero_to_the_minimum ... ok',
  'test keeps_the_maximum ... ok',
  'test clamps_one_past_the_maximum ... ok',
  '',
  'test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.02s',
].join('\n');

export const DEMO_ANSWER = [
  'Done — the resize path is clamped and covered by a test.',
  '',
  '**What changed**',
  '',
  '- `resize` clamps to `MAX_COLS` × `MAX_ROWS` (1000 × 500), the same limits the runtime enforces.',
  '- The last size is kept in an atomic, so a replay after re-attach starts at the right width.',
  '- A new test covers the edges: `0 × 0`, the maximum, and one past it.',
  '',
  '```rust',
  SESSION_RS_NEW,
  '```',
  '',
  '| File | Change |',
  '|---|---|',
  '| `src/session.rs` | Clamp and keep the size |',
  '| `src/lib.rs` | Export the limits |',
  '| `tests/resize.rs` | New edge-case test |',
  '',
  '> The two other callers (`terminal_resize` and the login console) already pass sizes through `sizeFor`, so nothing else had to change.',
].join('\n');

/** Every kind of Markdown an answer can have, once: what the transcript's prose has to show. */
export const EVERY_MARKDOWN = [
  '# Resize clamp',
  '',
  'The clamp keeps the size the host accepts. It lives in `size_for`, see [the session](https://example.com/session) and **both** callers; *nothing else* changes.',
  '',
  '## What changed',
  '',
  '1. `resize` clamps to `MAX_COLS` × `MAX_ROWS`.',
  '2. The last size is kept:',
  '   - in an atomic,',
  '   - read on re-attach.',
  '3. A new test covers the edges.',
  '',
  '### Checks',
  '',
  '- [x] The unit tests pass',
  '- [x] Clippy is clean',
  '- [ ] Tried on macOS',
  '',
  '#### The limit',
  '',
  'The area is $w \\times h \\le 500\\,000$ cells, so:',
  '',
  '$$',
  '\\mathrm{cells}(w, h) = \\min(w, 1000) \\cdot \\min(h, 500)',
  '$$',
  '',
  '```rust',
  'pub fn size_for(cols: u16, rows: u16) -> (u16, u16) { (cols.min(MAX_COLS), rows.min(MAX_ROWS)) } // one long line that runs past the column',
  '```',
  '',
  '| Size | Before | After |',
  '|:---|:---:|---:|',
  '| 80 × 24 | 80 × 24 | 80 × 24 |',
  '| 4000 × 900 | refused | 1000 × 500 |',
  '',
  '---',
  '',
  '> The login console passes its size through `sizeFor` already.',
  '>',
  '> - so it needs nothing',
].join('\n');

/** An exchange whose answer is `EVERY_MARKDOWN` (flag `md`). */
function markdownTurn(id: string): Script {
  const s = new Script(id);
  s.status('working', 0).user('Show me the clamp as a short write-up.');
  s.text(EVERY_MARKDOWN);
  s.turn(2_400, 300, 420, 9_000, 0.02);
  return s.status('idle');
}

/** The rich history of m1: every kind of row once. */
export function demoHistory(id: string, cards: { permission: InteractionRequest }): Script {
  const s = new Script(id);
  s.status('idle', 0);
  s.user('Add a resize clamp to the PTY session and cover it with a test. Keep the public API as it is.');
  s.status('working');
  s.thinking(
    'The resize path is in crates/monolith-pty/src/session.rs. Before changing it I want to see where the size comes from and whether the runtime already clamps it, so I do not clamp twice with different limits.',
    8200,
  );
  s.tool('Read', 'read', { file_path: p('crates/monolith-pty/src/session.rs') }, READ_SESSION);
  s.tool(
    'Read',
    'read',
    { file_path: p('crates/monolith-pty/src/lib.rs') },
    'pub mod session;\npub use session::Session;',
  );
  s.tool(
    'Grep',
    'search',
    { pattern: 'ResizePseudoConsole', path: p('crates') },
    'crates\\monolith-pty\\src\\session.rs:48:    unsafe { ResizePseudoConsole(self.handle, size) }?;\ncrates\\monolith-pty\\src\\replay.rs:12://! ResizePseudoConsole is called\ncrates\\monolith-pty\\tests\\conpty.rs:77:    // ResizePseudoConsole',
  );
  s.tool(
    'Glob',
    'search',
    { pattern: 'crates/monolith-pty/tests/*.rs' },
    'crates\\monolith-pty\\tests\\conpty.rs\ncrates\\monolith-pty\\tests\\replay.rs',
  );
  s.text(
    'The resize goes straight to `ResizePseudoConsole` with no bounds. I’ll clamp it to the limits the runtime already uses and keep the last size for the replay.',
  );
  s.todos([
    ['Clamp sizes in resize', 'Clamping sizes in resize', 'in_progress'],
    ['Keep the last size', 'Keeping the last size', 'pending'],
    ['Add an edge-case test', 'Adding an edge-case test', 'pending'],
    ['Run the PTY tests', 'Running the PTY tests', 'pending'],
  ]);
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/monolith-pty/src/session.rs'),
      old_string: SESSION_RS_OLD,
      new_string: SESSION_RS_NEW,
    },
    'The file was updated.',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/monolith-pty/src/lib.rs'),
      old_string: 'pub use session::Session;',
      new_string: 'pub use session::{Session, MAX_COLS};',
    },
    'The file was updated.',
  );
  s.tool(
    'Write',
    'write',
    {
      file_path: p('crates/monolith-pty/tests/resize.rs'),
      content:
        'use monolith_pty::{MAX_COLS, MAX_ROWS};\n\n#[test]\nfn clamps_zero_to_the_minimum() {\n    assert_eq!(clamp(0, 0), (2, 1));\n}\n',
    },
    'File created.',
  );
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p monolith-pty --test resize', description: 'Run the resize test' },
    { error: TEST_FAIL },
    { ms: 7400 },
  );
  s.text('The test did not compile: `MAX_ROWS` is not exported from the crate root. Fixing the export.');
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/monolith-pty/src/lib.rs'),
      old_string: 'pub use session::{Session, MAX_COLS};',
      new_string: 'pub use session::{Session, MAX_COLS, MAX_ROWS};',
    },
    'The file was updated.',
  );
  s.tool('Bash', 'bash', { command: 'cargo test -p monolith-pty --test resize' }, TEST_OK, { ms: 6900 });
  s.subagent(
    'Explore',
    'Check the other callers of resize',
    (parent) => {
      s.tool(
        'Grep',
        'search',
        { pattern: '\\.resize\\(', path: p('apps') },
        'apps\\desktop\\src-tauri\\src\\ipc.rs:212:\napps\\desktop\\src-tauri\\src\\login.rs:88:',
        { parent },
      );
      s.tool('Read', 'read', { file_path: p('apps/desktop/src-tauri/src/ipc.rs') }, '…', { parent });
      s.tool('Read', 'read', { file_path: p('apps/desktop/src-tauri/src/login.rs') }, '…', { parent });
      s.text('Both callers pass sizes through `sizeFor`, which already caps them.', { parent });
    },
    '## Callers of `resize`\n\n1. `terminal_resize` in `ipc.rs` — sizes come from `sizeFor`.\n2. The login console in `login.rs` — same path.\n\nNeither needs a change.',
  );
  s.todos([
    ['Clamp sizes in resize', 'Clamping sizes in resize', 'completed'],
    ['Keep the last size', 'Keeping the last size', 'completed'],
    ['Add an edge-case test', 'Adding an edge-case test', 'completed'],
    ['Run the PTY tests', 'Running the PTY tests', 'completed'],
  ]);
  s.text(DEMO_ANSWER);
  // The response the answer came in reports its usage before the turn ends (`message_delta`).
  s.add(
    'usageUpdated',
    {
      messageId: s.messageId,
      usage: { input: 1_840, output: 960, cacheRead: 38_400, cacheWrite: 0 },
      contextTokens: 41_200,
      model: 'claude-opus-5-5',
    },
    10,
  );
  s.turn(48_200, 1_840, 1_212, 38_400, 0.31);
  // The plan's windows as `rate_limit_event` reports them (`utilization` a fraction, the
  // reset in ms after the runtime's mapping).
  s.add(
    'rateLimitUpdated',
    {
      status: 'allowed',
      resetsAt: Date.now() + 2 * 3_600_000,
      utilization: 0.34,
      rateLimitType: 'five_hour',
    },
    10,
  );
  s.add(
    'rateLimitUpdated',
    {
      status: 'allowed_warning',
      resetsAt: Date.now() + 3 * 86_400_000,
      utilization: 0.91,
      rateLimitType: 'seven_day',
    },
    10,
  );
  s.status('idle');

  s.user('Does the login console survive a resize while the sign-in screen is up? Here is what I see.', [
    { name: 'login-resize.png', mediaType: 'image/png' },
  ]);
  s.status('working');
  s.thinking(
    'A resize during sign-in goes through the same path; the screenshot shows the frame redrawn at the new width.',
    3600,
  );
  s.tool(
    'mcp__issue-tracker__search_issues',
    'mcp',
    { query: 'login console resize' },
    '2 issues: #41 "Login frame wraps after resize" (closed), #57 "Resize flicker" (open)',
    { mcpServer: 'issue-tracker' },
  );
  s.card(cards.permission, 200);
  s.status('needsYou', 10);
  s.answered(cards.permission.id, 'allow-once');
  s.status('working', 10);
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p monolith-bridge -- --nocapture' },
    'test result: ok. 41 passed; 0 failed; finished in 2.03s',
    { ms: 2100 },
  );
  s.text(
    'Yes. The frame redraws at the new width, and the bridge tests still pass.\n\n1. The console gets the new size from `sizeFor`, so it never exceeds the clamp.\n2. Issue **#57** (resize flicker) is a different problem: the WebGL context was dropped and rebuilt. The console uses the DOM renderer now, so it does not apply.',
  );
  s.turn(19_600, 920, 410, 41_000, 0.12);
  s.status('idle');
  return s;
}

/**
 * Turns of a question, a tool, an answer and a footer: four items each (1,000 turns are about 2,000
 * messages and 4,000 items).
 */
export function longHistory(id: string, turns = 1000): Script {
  const s = new Script(id);
  s.status('idle', 0);
  const topics = [
    'the PTY ring',
    'the bridge port',
    'session titles',
    'the trust gate',
    'usage limits',
    'the palette',
  ];
  for (let i = 0; i < turns; i++) {
    const topic = topics[i % topics.length] ?? 'it';
    s.user(`Step ${i + 1}: look at ${topic} again and tell me what changed.`, [], 60);
    s.tool('Read', 'read', { file_path: p(`crates/monolith-core/src/m${i % 40}.rs`) }, '…', { ms: 40 });
    const long = i % 9 === 0;
    s.text(
      long
        ? `Here is the change for ${topic}:\n\n\`\`\`ts\nexport function step${i}(value: number): number {\n  return value * ${(i % 7) + 2};\n}\n\`\`\`\n\nIt keeps the old behaviour for every input below ${i}.`
        : `For ${topic}, nothing changed since step ${Math.max(1, i)}; the tests still cover it. ${i % 3 === 0 ? 'One note: the fixture was renamed, so the snapshot paths moved.' : ''}`,
    );
    s.turn(1200 + (i % 13) * 300, 400 + i, 80 + (i % 50), 12_000 + i * 10, 0.01);
  }
  return s;
}

const REPLY_PLAN = [
  'Here is how I’d approach it:',
  '',
  '1. Read the current `status_line` handler and the tests around it.',
  '2. Move the parsing into `parse_status` so the handler only routes.',
  '3. Add a case for the new `rate_limits` field.',
  '',
  '```ts',
  'export function parseStatus(raw: unknown): Status | null {',
  "  if (typeof raw !== 'object' || raw === null) return null;",
  '  const { model, cost, rate_limits: limits } = raw as Record<string, unknown>;',
  '  return { model: String(model ?? ""), cost: Number(cost ?? 0), limits };',
  '}',
  '```',
  '',
  '| Step | Risk | Test |',
  '|---|---|---|',
  '| Move the parsing | Low | existing unit tests |',
  '| New field | Medium | a new fixture |',
  '',
  'I’ll start with the move, since it is safe on its own.',
].join('\n');

/** The new test the `live-tool` turn writes: about 5 KB of input, streamed. */
const CLAMP_TEST = Array.from(
  { length: 60 },
  (_, i) =>
    `#[test]\nfn clamps_size_${i}() {\n    assert_eq!(clamp(${i * 40}, ${i * 20}), (${Math.min(i * 40, 1000)}, ${Math.min(i * 20, 500)}));\n}\n`,
).join('\n');

/** What the mock streams after the user sends a message. */
export function reply(id: string, n: number, text: string, opts: { slow?: boolean } = {}): Script {
  const s = new Script(`${id}-r${n}`);
  s.status('working', 20);
  // Each API response ends with its exact output; the one that streams counts as it goes.
  s.thinkingLive(
    `The user asked: “${text.slice(0, 80)}”. I should look at the handler first, then decide whether the parsing belongs in its own function.`,
    opts.slow ? 6000 : 1600,
    opts.slow ? 1840 : 620,
  );
  s.output(opts.slow ? 1910 : 680);
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'in_progress'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'pending'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'pending'],
    ['Run the status-line tests', 'Running the status-line tests', 'pending'],
  ]);
  s.tool('Read', 'read', { file_path: p('apps/desktop/src-tauri/src/statusline.rs') }, '…', {
    ms: 260,
    output: 84,
  });
  s.tool('Grep', 'search', { pattern: 'rate_limits' }, 'src\\statusline.rs:40:\nsrc\\mapper.rs:512:', {
    ms: 220,
    output: 76,
  });
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'completed'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'in_progress'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'pending'],
    ['Run the status-line tests', 'Running the status-line tests', 'pending'],
  ]);
  s.text(REPLY_PLAN, { stream: true, pace: opts.slow ? 70 : 18 });
  s.output(opts.slow ? 290 : 270);
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('apps/desktop/src-tauri/src/statusline.rs'),
      old_string: 'let status = raw.parse()?;\nroute(status)',
      new_string: 'let status = parse_status(&raw)?;\nroute(status)',
    },
    'The file was updated.',
    { ms: 300, output: 142, inputMs: 400 },
  );
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p monolith-desktop statusline' },
    'test result: ok. 12 passed; 0 failed',
    { ms: 1400, output: 71 },
  );
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'completed'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'completed'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'completed'],
    ['Run the status-line tests', 'Running the status-line tests', 'completed'],
  ]);
  s.text('The parsing now lives in `parse_status`, and all 12 status-line tests pass.', { stream: true });
  s.output(22);
  s.turn(9_400, 1_220, opts.slow ? 2595 : 1345, 22_000, 0.07);
  s.status('idle', 20);
  return s;
}

/** Streams a reply to the user's message, at the CLI's pace. */
function respond(s: MockSession, text: string, slow = false): void {
  s.play(reply(s.chat.id, ++s.replies, text, { slow }));
}

/**
 * `attach-failed`: m1's events (with ref: the working chat's) cannot be read until the user asks
 * again. The reads the views make on their own fail (the start's, the chat's column's, its
 * panels', however many of them there are); one within a second of a click or a key works (Retry,
 * Try again).
 */
let inputAt = Number.NEGATIVE_INFINITY;
let hearing = false;
function hearInput(): void {
  if (hearing || typeof window === 'undefined') return;
  hearing = true;
  const heard = (event: Event) => {
    if (event.isTrusted) inputAt = performance.now();
  };
  window.addEventListener('pointerdown', heard, true);
  window.addEventListener('keydown', heard, true);
}
const askedAgain = (): boolean => performance.now() - inputAt < 1000;

export const chat: MockArea = {
  flags: {
    demo: 'm1 has a long, rich history (every kind of row)',
    long: 'm1 has about 2,000 messages',
    'long-5k': 'm1 has 5,000 items (chat.md 2.22: it opens under 150 ms of script)',
    'long-10k': 'm1 has 10,000 items (brief 11: it scrolls at 60 fps)',
    working: 'm1 streams a reply (slowly) when opened',
    'stop-hangs': 'an interrupt is taken, but the turn does not end (Stop now after 8 s)',
    starting: 'm1 has just started (no init event yet)',
    error: 'm5 stopped with an error (Retry)',
    thinking: 'm1 thinks for a while when opened (the live thinking row)',
    'live-tool':
      'm1 thinks, writes a file and runs a long command when opened (its line of work counts what it wrote)',
    perf: 'm1: long history plus a fast, endless stream (rAF budget)',
    'attach-failed':
      "m1's events (with ref: the working chat's) cannot be read until a click asks again (CU-20: the tail offers Reload)",
    'attach-slow': "with ref: the working chat's stored events never finish coming (it reads them)",
    md: 'm1 ends with an answer of every kind of Markdown (headings, lists, tasks, code, a table, math, a rule)',
  },
  seed: (world) => {
    const f = world.flags;
    const now = world.now;
    const byId = (id: string) => world.chat(id);

    const catalog = !f.has('no-catalog');
    const m1 = world.session(byId('m1'));
    m1.running = true;
    if (f.has('starting')) {
      m1.record(new Script('m1-start').add('processStarted', { pid: 4242 }, 0).status('starting'));
    } else {
      m1.record(initScript('m1', catalog));
      if (f.has('long-10k')) m1.record(longHistory('m1', 2500));
      else if (f.has('long-5k')) m1.record(longHistory('m1', 1250));
      else if (f.has('long') || f.has('perf')) m1.record(longHistory('m1'));
      else
        m1.record(
          demoHistory('m1', {
            permission: { ...permissionCard('m1', now), id: 'mr-demo-perm', expiresAt: null },
          }),
        );
      if (f.has('md')) m1.record(markdownTurn('m1-md'));
    }

    // m3: an old chat, not running (the next message resumes it).
    const m3 = world.session(byId('m3'));
    const s3 = new Script('m3');
    s3.status('idle', 0).user('Sketch the Usage pane: context, tokens and plan limits.');
    s3.text('A first sketch: context as a bar, tokens as a small table, plan limits with “as of” times.');
    s3.turn(6_100, 600, 300, 9_000, 0.03);
    s3.add('processExited', { exitCode: 0, stopRequested: false }, 60_000).status('exited');
    m3.record(s3);

    // m6: a short chat of the other project, stopped by the user.
    const m6 = world.session(byId('m6'));
    const s6 = new Script('m6');
    s6.status('idle', 0).user('Update the release checklist for 0.2.');
    s6.text('Updated: the checklist now lists the ConPTY pins and the licence report.');
    s6.turn(4_100, 400, 80, 6_000, 0.01);
    s6.add('processExited', { exitCode: 0, stopRequested: true }, 60_000).status('exited');
    m6.record(s6);

    // m4: exited cleanly; m5: stopped with an error.
    const m4 = world.session(byId('m4'));
    m4.record(
      new Script('m4')
        .status('idle', 0)
        .user('Fix the flaky store migration test.')
        .text('Fixed: the test now waits for the WAL checkpoint.')
        .turn(31_000, 900, 500, 14_000, 0.09)
        .add('processExited', { exitCode: 0, stopRequested: true }, 4000)
        .status('exited'),
    );
    const m5 = world.session(byId('m5'));
    const s5 = new Script('m5').status('idle', 0).user('Research how the profile sign-in flow works.');
    s5.tool('Bash', 'bash', { command: 'claude auth status --json' }, null);
    // An unclean exit carries the end of what the CLI printed (structured/lifecycle.rs).
    s5.add(
      'processExited',
      { exitCode: 1, stopRequested: false, error: 'SyntaxError: Unexpected end of JSON input' },
      2000,
    );
    s5.add(
      'statusChanged',
      {
        state: 'error',
        reason: 'exit 1: the CLI stopped while reading its settings (unexpected end of JSON)',
      },
      10,
    );
    m5.record(s5);
    if (!f.has('error')) {
      // Without the flag m5 reads as stopped, not failed.
      m5.chat.status = { state: 'failed' };
    }
  },
  afterAttach: (world, s) => {
    const f = world.flags;
    if (s.chat.id !== 'm1' || s.handlers.length !== 1) return;
    if (f.has('working')) {
      s.emit(
        'userPrompt',
        {
          text: 'Move the status-line parsing into its own function and add a case for rate_limits.',
          attachments: [],
        },
        { itemId: 'm1-live' },
      );
      respond(s, 'Move the status-line parsing', true);
    }
    if (f.has('thinking')) {
      s.emit(
        'userPrompt',
        { text: 'Why does the bridge drop the second hook response?', attachments: [] },
        { itemId: 'm1-think' },
      );
      s.emit('statusChanged', { state: 'working' });
      const think = new Script('m1-think').thinkingLive('', 60_000, 18_000);
      s.play(think);
    }
    if (f.has('live-tool')) {
      s.emit(
        'userPrompt',
        { text: 'Add a test for the clamp and run the PTY tests.', attachments: [] },
        { itemId: 'm1-tool' },
      );
      s.emit('statusChanged', { state: 'working' });
      const run = new Script('m1-tool').thinkingLive('', 1_200, 300, 60);
      run.output(338);
      run.tool(
        'Write',
        'write',
        { file_path: p('crates/monolith-pty/tests/clamp.rs'), content: CLAMP_TEST },
        'The file was written.',
        { ms: 200, output: 1_626, inputMs: 1_600 },
      );
      // The command runs on: the count stays while it does.
      run.tool('Bash', 'bash', { command: 'cargo test -p monolith-pty' }, null, { output: 64 });
      s.play(run);
    }
    if (f.has('perf')) {
      s.emit('userPrompt', { text: 'Stream something long.', attachments: [] }, { itemId: 'm1-perf' });
      s.emit('statusChanged', { state: 'working' });
      let n = 0;
      const pump = () => {
        if (!s.running) return;
        s.emit(
          'agentTextDelta',
          {
            messageId: 'perf',
            blockIndex: 1,
            delta:
              `Line ${n} of a long answer with \`code\` and **bold** text. ` + (n % 12 === 11 ? '\n\n' : ''),
          },
          { transient: true },
        );
        n++;
        later(8, pump);
      };
      later(200, pump);
    }
  },
  runtime: (world) => ({
    sessions: {
      start: async (projectId, profileId, options, onEvents, worktreeId, handoffFrom, bypass) => {
        await wait(200);
        const refused = world.gate(worktreeId ?? projectId);
        if (refused) return refused;
        // As the core: Bypass with the opt-in its dialog gave, where the policy allows it.
        if (options.permissionMode === BYPASS_MODE && bypass !== true)
          return fail(
            '',
            'a new chat starts in Bypass permissions only after its own dialog',
            'invalidValue',
          );
        if (bypass === true && bypassPolicyOff(world, profileId)) return bypassStartRefusal();
        const source = handoffFrom ? world.chats.find((c) => c.id === handoffFrom) : undefined;
        const chat: MockChat = {
          id: `mnew${world.nextId()}`,
          projectId,
          profileId,
          // A hand-off goes on under its source's name.
          title: source?.title ?? 'New chat',
          status: { state: 'starting' },
          minutesAgo: 0,
          ...(worktreeId ? { worktreeId } : {}),
          // A hand-off names its source only.
          ...(source
            ? {
                fork: {
                  parent: source.id,
                  parentProfile: source.profileId,
                  parentVendorSession: '',
                  forkPointSeq: 0,
                  parentTitle: source.title,
                  kind: 'handOff' as const,
                  at: Date.now(),
                  failed: false,
                },
              }
            : {}),
        };
        world.chats = [chat, ...world.chats];
        if (source) {
          const name = world.viewOf(profileId)?.profile.label ?? '';
          world.session(source).emit('handedOff', { to: { sessionId: chat.id, name } });
        }
        const s = world.session(chat);
        s.options = { ...options };
        s.bypassOptIn = bypass === true;
        chat.bypass = s.bypassOptIn && options.permissionMode === BYPASS_MODE;
        s.handlers.push(onEvents);
        s.boot();
        // The first chat of a worktree made while its project had a command: its setup is due, while
        // the project still has one (else it never is).
        const owed = worktreeId && world.setupsOwed.has(worktreeId) ? worktreeId : null;
        const due = owed && world.runs.has(projectId) ? owed : null;
        if (owed && !due) world.setupsOwed.delete(owed);
        if (due) world.setupsDue.push(due);
        return ok({ sessionId: chat.id, setup: due });
      },
      send: async (sessionId, message) => {
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'No such chat.', 'notFound');
        await wait(120);
        // As the core: an archived chat takes no message.
        if (s.chat.archived) return fail('chatArchived', 'this chat is archived; unarchive it to continue');
        const refused = world.gate(s.chat.worktreeId ?? s.chat.projectId);
        if (refused) return refused;
        const resumed = !s.running;
        if (resumed) s.boot();
        const queued = s.state === 'working' || s.state === 'needsYou';
        const itemId = `${sessionId}-live-${world.nextId()}`;
        s.emit(
          'userPrompt',
          {
            text: message.text,
            attachments: message.attachments.map((a) => ({
              kind: 'image',
              name: a.name,
              mediaType: a.mediaType,
            })),
            queued,
          },
          { itemId },
        );
        if (s.chat.title === 'New chat') {
          // As the core: the first line names the chat until the CLI's title comes (`name_chat`),
          // unless the user renames it meanwhile.
          const placeholder = firstLine(message.text);
          s.chat.title = placeholder || 'New chat';
          s.emit('chatRenamed', { title: s.chat.title });
          const made = madeTitle(message.text);
          if (placeholder && made)
            later(1200, () => {
              if (s.chat.title !== placeholder) return;
              s.chat.title = made;
              s.emit('chatRenamed', { title: made, source: 'generated', cli: true });
            });
        }
        if (!queued) {
          later(resumed ? 500 : 60, () => {
            if (resumed || s.state === 'starting') initLive(s);
            respond(s, message.text);
          });
        }
        return ok<ChatSendResult>({ queued, held: false, reason: null, itemId });
      },
      interrupt: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s || (s.state !== 'working' && s.state !== 'needsYou'))
          return fail('noTurnRunning', 'No turn is running.');
        if (world.flags.has('stop-hangs')) return ok(null);
        s.stopPlaying();
        // As an interrupted turn's result maps (b1-main): it says what started the turn.
        s.emit('turnFailed', {
          subtype: 'error_during_execution',
          message: '',
          interrupted: true,
          durationMs: 4_200,
          numTurns: 2,
          origin: { kind: 'human' },
          queuedTurns: 0,
          userMessageIds: [],
        });
        s.emit('statusChanged', { state: 'idle' });
        return ok(null);
      },
      stop: async (sessionId) => {
        const s = world.sessions.get(sessionId);
        if (!s?.running) return fail('notRunning', 'The chat is not running.');
        await wait(300);
        s.exit(0, true);
        return ok({ exited: true });
      },
      attachEvents: async (sessionId, afterSeq, onEvents) => {
        const s = world.sessions.get(sessionId);
        if (!s) return ok(false);
        const first = world.flags.has('ref') ? 'working' : 'm1';
        if (world.flags.has('attach-failed') && sessionId === first) {
          // Heard from the first read on, the start's, before any of the user's clicks.
          hearInput();
          if (!askedAgain()) return fail('storage', 'database is locked', 'storage');
        }
        // The stored events are being read, and the read does not end.
        if (world.flags.has('attach-slow') && world.flags.has('ref') && sessionId === 'working')
          return new Promise(() => {});
        const replay = s.events.filter((e) => e.seq > afterSeq);
        onEvents(replay);
        // The latest progress of each running task, as the core sends it with the history.
        const progress = [...s.progress.values()];
        if (progress.length > 0) onEvents(progress);
        // The end of the replay, as the runtime marks it.
        onEvents([
          {
            seq: 0,
            ts: Date.now(),
            sessionId,
            turnId: null,
            itemId: null,
            kind: { type: 'other', value: 'replayDone' },
            payload: {
              lastSeq: replay.at(-1)?.seq ?? afterSeq,
              running: s.running,
              options: s.options as unknown as Value,
              bypassOptIn: s.bypassOptIn,
            },
            source: 'app',
            raw: null,
          },
        ]);
        s.handlers.push(onEvents);
        world.attached(s);
        return ok(s.running);
      },
      rename: async (sessionId, title) => {
        const s = world.sessions.get(sessionId);
        if (s) s.chat.title = title;
        return ok(null);
      },
      removeFolder: async (sessionId, folder) => {
        const s = world.sessions.get(sessionId);
        if (!s) return fail('notFound', 'No such chat.', 'notFound');
        await wait(120);
        if (!(s.options.addDirs ?? []).includes(folder))
          return fail('invalidValue', 'Not one of this chat’s folders.');
        const folders = (s.options.addDirs ?? []).filter((d) => d !== folder);
        s.options = { ...s.options, addDirs: folders };
        s.emit('foldersChanged', { folders });
        return ok(folders);
      },
    },
  }),
};
