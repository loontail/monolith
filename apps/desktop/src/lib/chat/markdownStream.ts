// Markdown of a text block while it streams (docs/design/chat-structured.md 5: "markdown
// is parsed once per completed block"). Every top-level block that is followed by another
// one is complete: it is parsed once and kept (same object, so its view never re-renders).
// Only the last, still growing block is parsed again per frame. A fence that is not closed
// yet is marked `partial` (shown as plain mono, highlighted once it closes).

import { lexer, type Token } from 'marked';
import { blocksOf, MAX_MARKDOWN, parseMarkdown, type Block } from '$lib/markdown';

const normalize = (text: string) => text.replace(/\r\n?/gu, '\n');

function isOpenFence(token: Token): boolean {
  if (token.type !== 'code') return false;
  const raw = token.raw.trimEnd();
  const fence = /^ {0,3}(`{3,}|~{3,})/u.exec(raw)?.[1];
  if (!fence) return false; // an indented code block has no fence to close
  const lines = raw.split('\n');
  if (lines.length < 2) return true;
  const last = (lines.at(-1) ?? '').trim();
  return !(
    last.startsWith(fence[0] ?? '`') &&
    last.replace(/[`~]/gu, '') === '' &&
    last.length >= fence.length
  );
}

export class MarkdownStream {
  #source = '';
  /** Blocks of complete tokens, and how much of the source they cover. */
  #stable: Block[] = [];
  #covered = 0;
  #blocks: Block[] = [];

  /** The blocks of `text`, which normally only grows while it streams. */
  update(raw: string): Block[] {
    const text = normalize(raw.length > MAX_MARKDOWN ? raw.slice(0, MAX_MARKDOWN) : raw);
    if (text === this.#source) return this.#blocks;
    // Text that does not extend what was covered (an edit, a replaced final): start over.
    if (!text.startsWith(this.#source.slice(0, this.#covered))) {
      this.#stable = [];
      this.#covered = 0;
    }
    this.#source = text;
    const tokens = lexer(text.slice(this.#covered), { gfm: true, breaks: false });
    let last = tokens.length - 1;
    while (last >= 0 && tokens[last]?.type === 'space') last--;
    for (let i = 0; i < last; i++) {
      const token = tokens[i] as Token;
      this.#covered += token.raw.length;
      if (token.type !== 'space') this.#stable.push(...blocksOf([token]));
    }
    const tailToken = last >= 0 ? tokens[last] : undefined;
    const tail = tailToken ? blocksOf([tailToken]) : [];
    if (tailToken && isOpenFence(tailToken))
      for (const block of tail) if (block.t === 'code') block.partial = true;
    this.#blocks = [...this.#stable, ...tail];
    return this.#blocks;
  }

  /**
   * The block is complete. When the final text is what streamed, the streamed blocks are
   * kept (nothing is parsed again); otherwise the final text is parsed once.
   */
  finish(raw: string): Block[] {
    const text = normalize(raw);
    if (text !== this.#source) {
      this.#blocks = parseMarkdown(text);
    } else {
      this.#blocks = this.#blocks.map((b) => (b.t === 'code' && b.partial ? { ...b, partial: false } : b));
    }
    this.#source = text;
    this.#stable = [];
    this.#covered = 0;
    return this.#blocks;
  }
}
