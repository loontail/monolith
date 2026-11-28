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
   * Thinking as the CLI reports it with partial messages: the block starts, the CLI's token
   * estimate (`thinking_tokens`, live only) says 0, about 50 some 200 ms later, then grows in steps
   * of about 250 until `tokens`; in summarized mode the text (if any) comes in one burst at the
   * block's end, then the final block. The response's exact count is `output()`.
   */
  thinkingLive(text: string, ms: number, tokens: number, lead = 120): this {
    const base = { messageId: `${this.id}-m${++this.#msg}`, blockIndex: 0, parentToolUseId: null };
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
        parentToolUseId: opts.parent ?? null,
        mcpServer: opts.mcpServer ?? null,
      },
      opts.output !== undefined ? 20 : 120,
    );
    if (opts.output !== undefined) this.output(opts.output, 10);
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
