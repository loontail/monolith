// DEV ONLY. The event builder of the dev mocks: conversations as the structured transport
// would report them, with the pace a CLI has. Nothing
// here is real data; paths use placeholders.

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
        contextWindow: 200_000,
      },
      delay,
    );
  }
}
