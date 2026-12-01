// DEV ONLY. The event builder of the dev mocks: conversations as the structured transport
// would report them, with the pace a CLI has. The shapes are the recorded ones
// (fixtures/claude/<version>/events/shapes.json, held by conformance.test.ts). Nothing
// here is real data; paths use placeholders.

import { STRUCTURED_VERSION } from '$lib/chat/events/attachments';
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

const ROOT = 'C:\\src\\monolith';
/** A file of the mock project, by its path relative to the project. */
export const p = (rel: string) => `${ROOT}\\${rel.replace(/\//g, '\\')}`;

/**
 * What a Bash call in the background returns, as the CLI words it (b3-background:26): its task
 * id and the file its output goes to, under the account's temporary folder.
 */
export const backgroundLaunch = (taskId: string) =>
  `Command running in background with ID: ${taskId}. Output is being written to: ` +
  `C:\\Users\\<user>\\AppData\\Local\\Monolith\\profiles\\work\\tmp\\claude\\5f0c1e2d3a4b6978\\` +
  `00000000-0000-4000-8000-000000000001\\tasks\\${taskId}.output. You will be notified when it ` +
  `completes. To check interim output, use Read on that file path.`;

/** Colours as picocolors writes them (Vite's; on in a file too, on Windows): on, the text, its own off. */
const ink = {
  bold: (s: string) => `\u001b[1m${s}\u001b[22m`,
  dim: (s: string) => `\u001b[2m${s}\u001b[22m`,
  green: (s: string) => `\u001b[32m${s}\u001b[39m`,
  cyan: (s: string) => `\u001b[36m${s}\u001b[39m`,
  reset: (s: string) => `\u001b[0m${s}\u001b[0m`,
};

/** What a Vite dev server writes into its output file, in its colours: its banner and its news. */
export const vite = {
  banner: (version: string, ms: number, port: number, network = false): string[] => [
    `  ${ink.green(`${ink.bold('VITE')} v${version}`)}  ${ink.dim('ready in')} ${ink.reset(ink.bold(String(ms)))} ${ink.dim('ms')}`,
    '',
    `  ${ink.green('➜')}  ${ink.bold('Local')}:   ${ink.cyan(`http://localhost:${ink.bold(String(port))}/`)}`,
    ...(network
      ? [
          `  ${ink.green('➜')}  ${ink.bold('Network')}: ${ink.dim('use ')}${ink.bold('--host')}${ink.dim(' to expose')}`,
        ]
      : []),
  ],
  news: (time: string, what: string, files: string) =>
    `${ink.dim(time)} ${ink.cyan(ink.bold('[vite]'))} ${ink.green(what)} ${ink.dim(files)}`,
};

/** The subagent a block or call belongs to: the field is there only inside one (as the mapper sends it). */
const parentOf = (parent: string | null | undefined): Record<string, Value> =>
  parent ? { parentToolUseId: parent } : {};

/** The CLI's session state for the chat's (`system/session_state_changed`, as the mapper names it). */
const SESSION_STATES: Readonly<Record<string, string>> = {
  working: 'running',
  needsYou: 'requiresAction',
  idle: 'idle',
};

/**
 * `{v, kind, tool, …}` of a finished Edit, Write or Bash call (adapter `stream/results.rs` `edit`,
 * `write`, `shell`).
 */
function projection(name: string, input: Record<string, Value>): Record<string, Value> | null {
  if (name === 'Bash')
    return {
      v: STRUCTURED_VERSION,
      kind: 'shell',
      tool: 'Bash',
      interrupted: false,
      isImage: false,
      noOutputExpected: false,
    };
  const filePath = typeof input.file_path === 'string' ? input.file_path : null;
  if (!filePath || (name !== 'Edit' && name !== 'Write')) return null;
  const lines = (text: Value | undefined, sign: string) =>
    typeof text === 'string' ? text.split('\n').map((l) => `${sign}${l}`) : [];
  const removed = lines(input.old_string, '-');
  const added = lines(name === 'Edit' ? input.new_string : input.content, '+');
  const patch = [
    {
      oldStart: 1,
      oldLines: removed.length,
      newStart: 1,
      newLines: added.length,
      lines: [...removed, ...added],
    },
  ];
  const patchBytes = [...removed, ...added].reduce((n, l) => n + l.length + 1, 0);
  const base = { v: STRUCTURED_VERSION, filePath, userModified: false, patchBytes };
  return name === 'Edit'
    ? { ...base, kind: 'edit', tool: 'Edit', replaceAll: false, patch }
    : { ...base, kind: 'write', tool: 'Write', type: 'create', patch: [] };
}
/** How much the CLI's thinking estimate grows at a time (2.1.331: steps of about 250). */
const THINKING_STEP = 250;
/** A streaming call's input is counted every this many bytes (the adapter's `TOOL_INPUT_STEP`). */
const INPUT_STEP = 1024;

/** Builds an event list with the CLI's shapes; `stream` splits text into deltas. */
export class Script {
  readonly events: MockEvent[] = [];
  #msg = 0;
  #tool = 0;
  #user = 0;
  /** The checklist as the task tools left it (`todos`). */
  #tasks: { id: string; content: string; activeForm: string; status: string }[] = [];

  constructor(readonly id: string) {}

  /** The id of the API response the last block belongs to (a usage report names it). */
  get messageId(): string {
    return `${this.id}-m${this.#msg}`;
  }

  add(kind: string, payload: Record<string, Value>, delay = 120, extra: Partial<MockEvent> = {}): this {
    this.events.push({ kind, payload, delay, ...extra });
    return this;
  }

  /** The chat's state, and the CLI's own state report beside it where it has one. */
  status(state: string, delay = 30): this {
    this.add('statusChanged', { state }, delay);
    const cli = SESSION_STATES[state];
    return cli ? this.add('sessionStateChanged', { state: cli }, 0) : this;
  }

  user(text: string, attachments: { name: string; mediaType: string }[] = [], delay = 900): this {
    return this.add(
      'userPrompt',
      { text, attachments: attachments.map((a) => ({ kind: 'image', ...a })), queued: false },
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
   * Thinking as the CLI reports it with partial messages: the block starts, the CLI's token
   * estimate (`thinking_tokens`, live only) says 0, about 50 some 200 ms later, then grows in steps
   * of about 250 until `tokens`; in summarized mode the text (if any) comes in one burst at the
   * block's end, then the final block. The response's exact count is `output()`.
   */
  thinkingLive(text: string, ms: number, tokens: number, lead = 120): this {
    const base = { messageId: `${this.id}-m${++this.#msg}`, blockIndex: 0 };
    const estimate = (estimatedTokens: number, delay: number, started = false) =>
      this.add(
        'agentThinkingProgress',
        { messageId: base.messageId, blockIndex: 0, estimatedTokens, ...(started ? { started } : {}) },
        delay,
        { transient: true },
      );
    estimate(0, lead, true);
    const first = Math.min(50, tokens);
    estimate(first, Math.min(200, ms));
    const steps = Math.max(0, Math.ceil((tokens - first) / THINKING_STEP));
    const pace = steps > 0 ? Math.round(Math.max(0, ms - 200) / steps) : 0;
    for (let i = 1; i <= steps; i++) estimate(Math.min(tokens, first + i * THINKING_STEP), pace);
    if (text) this.#deltas('agentThinkingDelta', base, text, 0);
    return this.add('agentThinking', { ...base, text, redacted: false }, 60);
  }

  /**
   * The end of the API response that streams now (`message_delta`): its exact output count, live
   * (`outputProgress`) and stored with the rest of its usage (`usageUpdated`), once per message.
   */
  output(tokens: number, delay = 40, context = 24_000): this {
    const messageId = `${this.id}-m${this.#msg}`;
    this.add('outputProgress', { messageId, outputTokens: tokens }, delay, { transient: true });
    const usage = { input: 2, output: tokens, cacheRead: context, cacheWrite: 320 };
    return this.add(
      'usageUpdated',
      { messageId, usage, contextTokens: context + 322 + tokens, model: 'claude-opus-5-5' },
      0,
    );
  }

  thinking(text: string, ms: number, opts: { stream?: boolean; parent?: string } = {}): this {
    const base = {
      messageId: `${this.id}-m${++this.#msg}`,
      blockIndex: 0,
      ...parentOf(opts.parent),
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
      ...parentOf(opts.parent),
    };
    if (opts.stream) {
      this.#deltas('agentTextDelta', base, md, opts.pace ?? 22);
      return this.add('agentText', { ...base, text: md }, 40);
    }
    return this.add('agentText', { ...base, text: md }, 600);
  }

  /**
   * A tool call; `result` null leaves it running. Returns its id. With `output` it is a response
   * of its own, as the CLI streams one: its input streams first (`toolInputProgress`, every KB of
   * it over `inputMs`), and the response ends with the call, with that exact output count.
   */
  tool(
    name: string,
    kind: string,
    input: Record<string, Value>,
    result: string | { error: string } | null,
    opts: {
      ms?: number;
      parent?: string;
      truncated?: boolean;
      mcpServer?: string;
      output?: number;
      inputMs?: number;
      /** What the CLI's projection of its result says, in place of the one made from its input. */
      structured?: Record<string, Value>;
    } = {},
  ): string {
    const toolUseId = `${this.id}-t${++this.#tool}`;
    if (opts.output !== undefined) {
      const messageId = `${this.id}-m${++this.#msg}`;
      const p = { toolUseId, name, kind, messageId, blockIndex: 0, bytes: 0, started: true };
      this.add('toolInputProgress', p, 120, { transient: true, itemId: toolUseId });
      const size = JSON.stringify(input).length;
      const steps = Math.floor(size / INPUT_STEP);
      for (let i = 1; i <= steps; i++)
        this.add(
          'toolInputProgress',
          { toolUseId, bytes: i * INPUT_STEP },
          Math.round((opts.inputMs ?? 0) / steps),
          { transient: true, itemId: toolUseId },
        );
    }
    this.add(
      'toolCallStarted',
      {
        toolUseId,
        name,
        kind,
        input,
        ...parentOf(opts.parent),
        ...(opts.mcpServer ? { mcpServer: opts.mcpServer } : {}),
      },
      opts.output !== undefined ? 20 : 120,
    );
    if (opts.output !== undefined) this.output(opts.output, 10);
    const ms = opts.ms ?? 380;
    if (result === null) return toolUseId;
    const structured = opts.structured
      ? { v: STRUCTURED_VERSION, ...opts.structured }
      : projection(name, input);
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
          ...(structured ? { structured } : {}),
        },
        ms,
      );
    else this.add('toolCallFailed', { toolUseId, error: result.error }, ms);
    return toolUseId;
  }

  /** A subagent: its Agent call (2.1.331's name of the tool), what it does, and its report. */
  subagent(
    agentType: string,
    description: string,
    body: (parent: string) => void,
    report: string | null,
    opts: { prompt?: string; structured?: Record<string, Value> } = {},
  ): string {
    const toolUseId = `${this.id}-t${++this.#tool}`;
    this.add('toolCallStarted', {
      toolUseId,
      name: 'Agent',
      kind: 'task',
      input: { subagent_type: agentType, description, prompt: opts.prompt ?? description },
    });
    this.add('subagentStarted', { toolUseId, agentType, description }, 60);
    body(toolUseId);
    if (report !== null) {
      this.add(
        'toolCallFinished',
        {
          toolUseId,
          result: { text: report, truncated: false, bytes: report.length },
          durationMs: 300,
          ...(opts.structured
            ? { structured: { v: STRUCTURED_VERSION, kind: 'agent', tool: 'Agent', ...opts.structured } }
            : {}),
        },
        300,
      );
      this.add('subagentStopped', { toolUseId, agentType, description }, 20);
    }
    return toolUseId;
  }

  /**
   * Claude's checklist as the task tools keep it: a TaskCreate for each new item, a TaskUpdate for
   * each changed status, and after each the whole list with ids (`source: "tasks"`, adapter
   * `stream/checklist.rs`).
   */
  todos(list: [string, string, 'pending' | 'in_progress' | 'completed'][], delay = 200): this {
    const call = (
      name: string,
      input: Record<string, Value>,
      structured: Record<string, Value>,
      text: string,
    ) => {
      const toolUseId = `${this.id}-t${++this.#tool}`;
      this.add('toolCallStarted', { toolUseId, name, kind: 'checklist', input }, delay);
      delay = 40;
      this.add(
        'toolCallFinished',
        {
          toolUseId,
          result: { text, truncated: false, bytes: text.length },
          durationMs: 12,
          structured: { v: STRUCTURED_VERSION, kind: 'task', tool: name, ...structured },
        },
        30,
      );
      const todos = this.#tasks.map((t) => ({ ...t }));
      this.add('taskListChanged', { todos, toolUseId, source: 'tasks' }, 10);
    };
    for (const [content, activeForm, status] of list) {
      let task = this.#tasks.find((t) => t.content === content);
      if (!task) {
        task = { id: String(this.#tasks.length + 1), content, activeForm, status: 'pending' };
        this.#tasks.push(task);
        call(
          'TaskCreate',
          { subject: content, description: content, activeForm },
          { task: { id: task.id, subject: content } },
          `Task #${task.id} created successfully: ${content}`,
        );
      }
      if (task.status !== status) {
        const from = task.status;
        task.status = status;
        call(
          'TaskUpdate',
          { taskId: task.id, status },
          { success: true, taskId: task.id, updatedFields: ['status'], statusChange: { from, to: status } },
          `Updated task #${task.id} status`,
        );
      }
    }
    return this;
  }

  card(request: InteractionRequest, delay = 300): this {
    return this.add('interactionOpened', { request: request as unknown as Value }, delay);
  }

  answered(requestId: string, optionId: string, delay = 2400): this {
    return this.add('interactionAnswered', { requestId, optionId }, delay);
  }

  /**
   * A turn's end as the result maps (adapter `stream/result.rs`): what started it and why it
   * stopped, the messages it answered, and the turn's own cost the session adds (`costUsd`); the
   * chat's running total is the session's (`MockSession`, world.ts).
   */
  turn(
    durationMs: number,
    input: number,
    output: number,
    cacheRead: number,
    costUsd: number,
    delay = 60,
  ): this {
    const answered = [...this.events].reverse().find((e) => e.kind === 'userPrompt')?.itemId;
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
        contextWindow: 200_000,
        queuedTurns: 0,
        origin: { kind: 'human' },
        stopReason: 'end_turn',
        terminalReason: 'completed',
        permissionDenials: 0,
        userMessageIds: answered ? [answered] : [],
      },
      delay,
    );
  }
}
