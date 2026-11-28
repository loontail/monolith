// What the model of the main conversation wrote in the turn that runs, as the CLI's own spinner counts
// it ("↓ 1.2k tokens"). A response the CLI finished counts with its exact output (its `message_delta`,
// as `outputProgress` live and `usageUpdated` stored); the one that streams now is estimated: its
// thinking blocks by the CLI's last `thinking_tokens` estimate (or their characters / 4, if more),
// its text and its calls' input by characters / 4. The exact number replaces the estimate the
// moment it comes. Subagents write nothing here (the CLI streams none of theirs); while a call runs
// nothing grows.

/** Characters per token of the estimate. */
const CHARS_PER_TOKEN = 4;

/** The thinking blocks, text and tool input of one response that streams. */
interface Streaming {
  /** Per block index: the CLI's last estimate and the characters of its deltas. */
  thinking: Map<number, { estimate: number; chars: number }>;
  /** The block the CLI's estimates went to last (a later one may name none). */
  lastBlock: number;
  textChars: number;
  /** Per call: the bytes of its input so far. */
  toolBytes: Map<string, number>;
}

export class TurnOutput {
  /** The turn's output tokens so far, finished responses exactly and the streaming one estimated. */
  tokens = $state(0);

  // Not state: `tokens` is what views read.
  /* eslint-disable svelte/prefer-svelte-reactivity */
  /** Output of the responses that finished, by message id. */
  readonly #exact = new Map<string, number>();
  readonly #open = new Map<string, Streaming>();
  /** The response each streaming call belongs to. */
  readonly #callOf = new Map<string, string>();
  /* eslint-enable svelte/prefer-svelte-reactivity */

  /** A turn begins or ends: nothing counts yet. */
  reset(): void {
    this.#exact.clear();
    this.#open.clear();
    this.#callOf.clear();
    this.tokens = 0;
  }

  /** The CLI's running estimate for a thinking block (`thinking_tokens`; 0 at the block's start). */
  thinking(messageId: string, blockIndex: number | null, estimate: number): void {
    const open = this.#streaming(messageId);
    if (!open) return;
    const index = blockIndex ?? open.lastBlock;
    const block = open.thinking.get(index) ?? { estimate: 0, chars: 0 };
    block.estimate = Math.max(block.estimate, estimate);
    open.thinking.set(index, block);
    open.lastBlock = index;
    this.#sum();
  }

  /** More streamed characters of a text or thinking block. */
  delta(kind: 'text' | 'thinking', messageId: string, blockIndex: number, chars: number): void {
    const open = this.#streaming(messageId);
    if (!open || chars <= 0) return;
    if (kind === 'text') open.textChars += chars;
    else {
      const block = open.thinking.get(blockIndex) ?? { estimate: 0, chars: 0 };
      block.chars += chars;
      open.thinking.set(blockIndex, block);
    }
    this.#sum();
  }

  /**
   * A call's input so far: its start names its response, later counts only the call. The whole input
   * (`toolCallStarted`) counts for a call whose response is known.
   */
  toolInput(toolUseId: string, messageId: string | null, bytes: number): void {
    if (messageId !== null) this.#callOf.set(toolUseId, messageId);
    const owner = this.#callOf.get(toolUseId);
    const open = owner === undefined ? null : this.#streaming(owner);
    if (!open) return;
    open.toolBytes.set(toolUseId, Math.max(open.toolBytes.get(toolUseId) ?? 0, bytes));
    this.#sum();
  }

  /** A response finished: its exact output replaces the estimate. */
  exact(messageId: string, outputTokens: number): void {
    this.#exact.set(messageId, Math.max(0, outputTokens));
    this.#open.delete(messageId);
    this.#sum();
  }

  /** The estimate of a response that streams; null for one that already has its exact output. */
  #streaming(messageId: string): Streaming | null {
    if (this.#exact.has(messageId)) return null;
    let open = this.#open.get(messageId);
    if (!open) {
      // Not state either: only `tokens` is.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      open = { thinking: new Map(), lastBlock: 0, textChars: 0, toolBytes: new Map() };
      this.#open.set(messageId, open);
    }
    return open;
  }

  #sum(): void {
    let n = 0;
    for (const tokens of this.#exact.values()) n += tokens;
    for (const open of this.#open.values()) {
      for (const block of open.thinking.values())
        n += Math.max(block.estimate, Math.round(block.chars / CHARS_PER_TOKEN));
      let bytes = 0;
      for (const b of open.toolBytes.values()) bytes += b;
      n += Math.round((open.textChars + bytes) / CHARS_PER_TOKEN);
    }
    this.tokens = n;
  }
}
