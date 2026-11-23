// DEV ONLY. Conversations for the dev mocks, as the structured transport would report them
// (docs/design/chat-structured.md 2): stored histories to replay, and replies that stream
// with the pace a CLI has. Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import type { InteractionRequest } from '$lib/runtime/types';

export interface MockEvent {
  kind: string;
  payload: Record<string, Value>;
  /** Live only (deltas): never stored, never replayed. */
  transient?: boolean;
  itemId?: string;
  /** Milliseconds after the event before it. */
  delay: number;
}

const ROOT = 'C:\\src\\dardanus';
const p = (rel: string) => `${ROOT}\\${rel.replace(/\//g, '\\')}`;

/** Builds an event list with the CLI's shapes; `stream` splits text into deltas. */
export class Script {
  readonly events: MockEvent[] = [];
  #msg = 0;
  #tool = 0;
  #user = 0;

  constructor(readonly id: string) {}

  add(kind: string, payload: Record<string, Value>, delay = 120, extra: Partial<MockEvent> = {}): this {
    this.events.push({ kind, payload, delay, ...extra });
    return this;
  }

  status(state: string, delay = 30): this {
    return this.add('statusChanged', { state }, delay);
  }

  user(text: string, attachments: { name: string; mediaType: string }[] = [], delay = 900): this {
    return this.add(
      'userPrompt',
      { text, attachments: attachments.map((a) => ({ kind: 'image', ...a })) },
      delay,
      { itemId: `${this.id}-u${++this.#user}` },
    );
  }

  #deltas(
    kind: 'agentTextDelta' | 'agentThinkingDelta',
    base: Record<string, Value>,
    text: string,
    pace: number,
  ) {
    let i = 0;
    let n = 0;
    while (i < text.length) {
      const size = 3 + ((n * 7) % 9);
      this.add(kind, { ...base, delta: text.slice(i, i + size) }, pace, { transient: true });
      i += size;
      n++;
    }
  }

  /**
   * Thinking as Opus 5.5 reports it in `-p`: the block starts, the CLI's token estimate
   * grows (live only), then the final block, whose text is often omitted.
   */
  thinkingLive(text: string, ms: number, tokens: number, lead = 120): this {
    const base = { messageId: `${this.id}-m${++this.#msg}`, blockIndex: 0, parentToolUseId: null };
    this.add(
      'agentThinkingProgress',
      { messageId: base.messageId, blockIndex: 0, estimatedTokens: 0, started: true },
      lead,
      { transient: true },
    );
    const steps = Math.max(2, Math.round(ms / 400));
    for (let i = 1; i <= steps; i++)
      this.add(
        'agentThinkingProgress',
        { messageId: base.messageId, blockIndex: 0, estimatedTokens: Math.round((tokens * i) / steps) },
        Math.round(ms / steps),
        { transient: true },
      );
    return this.add('agentThinking', { ...base, text, redacted: false }, 60);
  }

  /** The output count of the API response that streams now (live only). */
  output(tokens: number, delay = 40): this {
    return this.add(
      'outputProgress',
      { messageId: `${this.id}-m${this.#msg}`, outputTokens: tokens },
      delay,
      {
        transient: true,
      },
    );
  }

  thinking(text: string, ms: number, opts: { stream?: boolean; parent?: string } = {}): this {
    const base = {
      messageId: `${this.id}-m${++this.#msg}`,
      blockIndex: 0,
      parentToolUseId: opts.parent ?? null,
    };
    if (opts.stream) {
      const pace = Math.max(12, Math.round(ms / Math.max(1, text.length / 6)));
      this.#deltas('agentThinkingDelta', base, text, pace);
      return this.add('agentThinking', { ...base, text, redacted: false }, 60);
    }
    return this.add('agentThinking', { ...base, text, redacted: false }, ms);
  }

  text(md: string, opts: { stream?: boolean; parent?: string; pace?: number } = {}): this {
    const base = {
      messageId: `${this.id}-m${++this.#msg}`,
      blockIndex: 1,
      parentToolUseId: opts.parent ?? null,
    };
    if (opts.stream) {
      this.#deltas('agentTextDelta', base, md, opts.pace ?? 22);
      return this.add('agentText', { ...base, text: md }, 40);
    }
    return this.add('agentText', { ...base, text: md }, 600);
  }

  /** A tool call; `result` null leaves it running. Returns its id. */
  tool(
    name: string,
    kind: string,
    input: Record<string, Value>,
    result: string | { error: string } | null,
    opts: { ms?: number; parent?: string; truncated?: boolean; mcpServer?: string } = {},
  ): string {
    const toolUseId = `${this.id}-t${++this.#tool}`;
    this.add(
      'toolCallStarted',
      {
        toolUseId,
        name,
        kind,
        input,
        parentToolUseId: opts.parent ?? null,
        mcpServer: opts.mcpServer ?? null,
      },
      120,
    );
    const ms = opts.ms ?? 380;
    if (result === null) return toolUseId;
    if (typeof result === 'string')
      this.add(
        'toolCallFinished',
        {
          toolUseId,
          result: {
            text: result,
            truncated: opts.truncated === true,
            bytes: opts.truncated ? 189_440 : result.length,
          },
          durationMs: ms,
        },
        ms,
      );
    else this.add('toolCallFailed', { toolUseId, error: result.error }, ms);
    return toolUseId;
  }

  subagent(
    agentType: string,
    description: string,
    body: (parent: string) => void,
    report: string | null,
    opts: { prompt?: string } = {},
  ): string {
    const toolUseId = `${this.id}-t${++this.#tool}`;
    this.add('toolCallStarted', {
      toolUseId,
      name: 'Task',
      kind: 'task',
      input: { subagent_type: agentType, description, prompt: opts.prompt ?? description },
    });
    this.add('subagentStarted', { toolUseId, agentType, description }, 60);
    body(toolUseId);
    if (report !== null) {
      this.add(
        'toolCallFinished',
        { toolUseId, result: { text: report, truncated: false, bytes: report.length } },
        300,
      );
      this.add('subagentStopped', { toolUseId, agentType, description }, 20);
    }
    return toolUseId;
  }

  todos(list: [string, string, 'pending' | 'in_progress' | 'completed'][], delay = 200): this {
    const todos = list.map(([content, activeForm, status]) => ({ content, activeForm, status }));
    const toolUseId = `${this.id}-t${++this.#tool}`;
    this.add('toolCallStarted', { toolUseId, name: 'TodoWrite', kind: 'todo', input: { todos } }, delay);
    this.add('taskListChanged', { todos }, 10);
    return this.add(
      'toolCallFinished',
      { toolUseId, result: { text: 'Todos updated', truncated: false, bytes: 13 } },
      40,
    );
  }

  card(request: InteractionRequest, delay = 300): this {
    return this.add('interactionOpened', { request: request as unknown as Value }, delay);
  }

  answered(requestId: string, optionId: string, delay = 2400): this {
    return this.add('interactionAnswered', { requestId, optionId }, delay);
  }

  turn(
    durationMs: number,
    input: number,
    output: number,
    cacheRead: number,
    costUsd: number,
    delay = 60,
  ): this {
    return this.add(
      'turnCompleted',
      {
        durationMs,
        numTurns: 6,
        costUsd,
        usage: {
          input,
          output,
          cacheRead,
          cacheWrite: Math.round(cacheRead / 9),
          thinking: Math.round(output * 0.4),
        },
        contextTokens: cacheRead + input,
      },
      delay,
    );
  }
}

// ---------------------------------------------------------------------------------------
// Content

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
  '   Compiling dardanus-pty v0.1.0 (C:\\src\\dardanus\\crates\\dardanus-pty)',
  'error[E0432]: unresolved import `dardanus_pty::MAX_ROWS`',
  ' --> crates\\dardanus-pty\\tests\\resize.rs:3:30',
  '  |',
  '3 | use dardanus_pty::{MAX_COLS, MAX_ROWS};',
  '  |                              ^^^^^^^^ no `MAX_ROWS` in the root',
  '',
  'error: could not compile `dardanus-pty` (test "resize") due to 1 previous error',
].join('\n');

const TEST_OK = [
  '   Compiling dardanus-pty v0.1.0 (C:\\src\\dardanus\\crates\\dardanus-pty)',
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

/** The rich history of m1: every kind of row once. */
export function demoHistory(id: string, cards: { permission: InteractionRequest }): Script {
  const s = new Script(id);
  s.status('idle', 0);
  s.user('Add a resize clamp to the PTY session and cover it with a test. Keep the public API as it is.');
  s.status('working');
  s.thinking(
    'The resize path is in crates/dardanus-pty/src/session.rs. Before changing it I want to see where the size comes from and whether the runtime already clamps it, so I do not clamp twice with different limits.',
    8200,
  );
  s.tool('Read', 'read', { file_path: p('crates/dardanus-pty/src/session.rs') }, READ_SESSION);
  s.tool(
    'Read',
    'read',
    { file_path: p('crates/dardanus-pty/src/lib.rs') },
    'pub mod session;\npub use session::Session;',
  );
  s.tool(
    'Grep',
    'search',
    { pattern: 'ResizePseudoConsole', path: p('crates') },
    'crates\\dardanus-pty\\src\\session.rs:48:    unsafe { ResizePseudoConsole(self.handle, size) }?;\ncrates\\dardanus-pty\\src\\replay.rs:12://! ResizePseudoConsole is called\ncrates\\dardanus-pty\\tests\\conpty.rs:77:    // ResizePseudoConsole',
  );
  s.tool(
    'Glob',
    'search',
    { pattern: 'crates/dardanus-pty/tests/*.rs' },
    'crates\\dardanus-pty\\tests\\conpty.rs\ncrates\\dardanus-pty\\tests\\replay.rs',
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
      file_path: p('crates/dardanus-pty/src/session.rs'),
      old_string: SESSION_RS_OLD,
      new_string: SESSION_RS_NEW,
    },
    'The file was updated.',
  );
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/dardanus-pty/src/lib.rs'),
      old_string: 'pub use session::Session;',
      new_string: 'pub use session::{Session, MAX_COLS};',
    },
    'The file was updated.',
  );
  s.tool(
    'Write',
    'write',
    {
      file_path: p('crates/dardanus-pty/tests/resize.rs'),
      content:
        'use dardanus_pty::{MAX_COLS, MAX_ROWS};\n\n#[test]\nfn clamps_zero_to_the_minimum() {\n    assert_eq!(clamp(0, 0), (2, 1));\n}\n',
    },
    'File created.',
  );
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p dardanus-pty --test resize', description: 'Run the resize test' },
    { error: TEST_FAIL },
    { ms: 7400 },
  );
  s.text('The test did not compile: `MAX_ROWS` is not exported from the crate root. Fixing the export.');
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('crates/dardanus-pty/src/lib.rs'),
      old_string: 'pub use session::{Session, MAX_COLS};',
      new_string: 'pub use session::{Session, MAX_COLS, MAX_ROWS};',
    },
    'The file was updated.',
  );
  s.tool('Bash', 'bash', { command: 'cargo test -p dardanus-pty --test resize' }, TEST_OK, { ms: 6900 });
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
  s.turn(48_200, 1_840, 1_212, 38_400, 0.31);
  s.add('usageUpdated', { contextTokens: 41_200, contextPercent: 20.6 }, 10);
  s.add(
    'rateLimitUpdated',
    {
      rateLimits: {
        five_hour: { usedPercent: 34, resetsAt: Math.round(Date.now() / 1000) + 2 * 3600 },
        seven_day: { usedPercent: 91, resetsAt: Math.round(Date.now() / 1000) + 3 * 86_400 },
      },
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
    { command: 'cargo test -p dardanus-bridge -- --nocapture' },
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

/** A short history that ends with a card waiting (m2). */
export function cardHistory(id: string, request: InteractionRequest | null): Script {
  const s = new Script(id);
  s.status('idle', 0);
  s.user("Review the bridge plugin's hook responses and run its tests.");
  s.status('working');
  s.thinking('The hook responses are built in crates/dardanus-bridge/src/respond.rs.', 2400);
  s.tool('Read', 'read', { file_path: p('crates/dardanus-bridge/src/respond.rs') }, '…');
  s.tool('Read', 'read', { file_path: p('plugins/claude-bridge/hooks/hooks.json') }, '…');
  s.text('The responses match the documented shapes. I’ll run the bridge tests to be sure.');
  if (request) {
    if (request.kind.type === 'permission') {
      const input = (request.payload as Record<string, Value>).toolInput as Record<string, Value>;
      const name = String((request.payload as Record<string, Value>).toolName);
      const kind = name === 'Bash' ? 'bash' : name === 'Write' ? 'write' : name === 'Read' ? 'read' : 'edit';
      s.tool(name, kind, input, null);
    }
    s.card(request);
    s.status('needsYou', 10);
  } else s.turn(6_400, 820, 260, 18_000, 0.04).status('idle');
  return s;
}

/** About 2,000 messages: 1,000 turns of a question, an answer, a tool and a footer. */
export function longHistory(id: string): Script {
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
  for (let i = 0; i < 1000; i++) {
    const topic = topics[i % topics.length] ?? 'it';
    s.user(`Step ${i + 1}: look at ${topic} again and tell me what changed.`, [], 60);
    s.tool('Read', 'read', { file_path: p(`crates/dardanus-core/src/m${i % 40}.rs`) }, '…', { ms: 40 });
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

/** What the mock streams after the user sends a message. */
export function reply(id: string, n: number, text: string, opts: { slow?: boolean } = {}): Script {
  const s = new Script(`${id}-r${n}`);
  s.status('working', 20);
  s.thinkingLive(
    `The user asked: “${text.slice(0, 80)}”. I should look at the handler first, then decide whether the parsing belongs in its own function.`,
    opts.slow ? 6000 : 1600,
    opts.slow ? 1840 : 620,
  );
  s.output(opts.slow ? 1840 : 620);
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'in_progress'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'pending'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'pending'],
    ['Run the status-line tests', 'Running the status-line tests', 'pending'],
  ]);
  s.tool('Read', 'read', { file_path: p('apps/desktop/src-tauri/src/statusline.rs') }, '…', { ms: 260 });
  s.tool('Grep', 'search', { pattern: 'rate_limits' }, 'src\\statusline.rs:40:\nsrc\\mapper.rs:512:', {
    ms: 220,
  });
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'completed'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'in_progress'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'pending'],
    ['Run the status-line tests', 'Running the status-line tests', 'pending'],
  ]);
  s.text(REPLY_PLAN, { stream: true, pace: opts.slow ? 70 : 18 });
  s.output(opts.slow ? 2410 : 1190);
  s.tool(
    'Edit',
    'edit',
    {
      file_path: p('apps/desktop/src-tauri/src/statusline.rs'),
      old_string: 'let status = raw.parse()?;\nroute(status)',
      new_string: 'let status = parse_status(&raw)?;\nroute(status)',
    },
    'The file was updated.',
    { ms: 300 },
  );
  s.tool(
    'Bash',
    'bash',
    { command: 'cargo test -p dardanus-desktop statusline' },
    'test result: ok. 12 passed; 0 failed',
    { ms: 1400 },
  );
  s.todos([
    ['Read the status-line handler', 'Reading the status-line handler', 'completed'],
    ['Move the parsing into parse_status', 'Moving the parsing into parse_status', 'completed'],
    ['Add a case for rate_limits', 'Adding a case for rate_limits', 'completed'],
    ['Run the status-line tests', 'Running the status-line tests', 'completed'],
  ]);
  s.text('The parsing now lives in `parse_status`, and all 12 status-line tests pass.', { stream: true });
  s.output(opts.slow ? 2560 : 1340);
  s.turn(9_400, 1_220, 640, 22_000, 0.07);
  s.status('idle', 20);
  return s;
}
