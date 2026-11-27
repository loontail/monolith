// Opens a chat at what was written in it (docs/design/redesign/shell.md 6.1): Search found a prompt or
// an answer by its stored event. First the row it is in, then the words in that row's text.

import type { ChatItem } from '$lib/chat/timeline.svelte';
import type { ChatHit } from '$lib/ipc/client';

/** The event of a prompt, or of the end of the turn an answer ended; `parts` are the words found. */
export type RevealTarget = Pick<ChatHit, 'seq' | 'itemId' | 'from'> & Partial<Pick<ChatHit, 'parts'>>;

/** The words of a text, as the core's index reads it: letters and digits. */
const WORD = /[\p{L}\p{N}]+/gu;

/** The item that shows the target; null while the chat does not have it (yet). */
export function revealKey(items: readonly ChatItem[], target: RevealTarget): string | null {
  if (target.from === 'user') {
    const key = `user:${target.itemId ?? target.seq}`;
    const item = items.find(
      (i) => i.key === key || (i.kind === 'user' && target.itemId !== null && i.itemId === target.itemId),
    );
    return item?.key ?? null;
  }
  const end = items.findIndex((i) => i.key === `turn:${target.seq}`);
  if (end < 0) return null;
  const hits = (target.parts ?? []).filter((part) => part.hit).map((part) => part.text);
  let last: string | null = null;
  // Back through the turn: the text that says it, else the one the turn ended with. The end of the
  // turn before, answered, failed or stopped, is where it began.
  for (let i = end - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || item.kind === 'turn' || item.kind === 'failed' || item.kind === 'stopped') break;
    if (item.kind !== 'text') continue;
    last ??= item.key;
    if (hits.some((hit) => item.text.includes(hit))) return item.key;
  }
  return last ?? `turn:${target.seq}`;
}

interface Word {
  text: string;
  node: Text;
  from: number;
  to: number;
}

function wordsIn(root: Node): Word[] {
  const out: Word[] = [];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    for (const word of (node as Text).data.matchAll(WORD))
      out.push({
        text: word[0].toLowerCase(),
        node: node as Text,
        from: word.index,
        to: word.index + word[0].length,
      });
  }
  return out;
}

/**
 * Where the words that were found stand in `root`: in the passage the parts are from, or, where its
 * markup reads otherwise, at their first place.
 */
export function hitRanges(root: Node, parts: NonNullable<RevealTarget['parts']>): Range[] {
  const asked = parts.flatMap((part) =>
    [...part.text.matchAll(WORD)].map((word) => ({ text: word[0].toLowerCase(), hit: part.hit })),
  );
  if (!asked.some((word) => word.hit)) return [];
  const words = wordsIn(root);
  // The passage may begin and end inside a word.
  const last = asked.length - 1;
  const same = (word: string | undefined, k: number, text: string): boolean =>
    word !== undefined &&
    (word === text || (k === 0 && word.endsWith(text)) || (k === last && word.startsWith(text)));
  const at = words.findIndex((_word, i) => asked.every((word, k) => same(words[i + k]?.text, k, word.text)));
  const hits = new Set(asked.filter((word) => word.hit).map((word) => word.text));
  const first = words.find((word) => hits.has(word.text));
  const found =
    at >= 0 ? asked.flatMap((word, k) => (word.hit ? (words[at + k] ?? []) : [])) : first ? [first] : [];
  return found.map((word) => {
    const range = document.createRange();
    range.setStart(word.node, word.from);
    range.setEnd(word.node, word.to);
    return range;
  });
}

/** How long the words are lit, ms. */
const LIT_MS = 2000;
const LIT = 'search-hit';

/** Scrolls to the words in a row that is on screen and lights them for a moment. */
export function showHit(row: HTMLElement, target: RevealTarget): void {
  const ranges = hitRanges(row, target.parts ?? []);
  const place = ranges[0]?.startContainer.parentElement;
  if (!place) return;
  place.scrollIntoView({ block: 'center' });
  const registry = globalThis.CSS?.highlights;
  if (!registry) return;
  const lit = new Highlight(...ranges);
  registry.set(LIT, lit);
  setTimeout(() => {
    if (registry.get(LIT) === lit) registry.delete(LIT);
  }, LIT_MS);
}
