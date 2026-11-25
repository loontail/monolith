// What Search lists (docs/design/redesign/shell.md 2.9): the chats, commands and settings in which
// every word that is typed occurs, best first, and the chats in which it was written. Pure; the
// files are search/files.ts, the core is asked by search/messages.svelte.ts and search/finder.

import { lastActivity } from '$lib/chats';
import type { ChatHit, SessionListItem } from '$lib/ipc/client';

/** Rows of a group while everything is searched, and in its own scope. */
export const ALL_ROWS = 6;
export const SCOPE_ROWS = 200;
/** Chats while nothing is typed. */
export const RECENT_CHATS = 8;

/** A part of a label, [start, end). */
type Range = readonly [number, number];

export interface Ranked {
  /** The higher the better. */
  readonly score: number;
  /** The parts of the label that match. */
  readonly match: readonly Range[];
}

export interface Row<T> extends Ranked {
  readonly item: T;
}

/** Lower case with every character in its place, so a place in it is one in the text. */
function fold(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    const low = c.toLowerCase();
    out += low.length === 1 ? low : c;
  }
  return out;
}

/** The words of what is typed. */
export function wordsOf(text: string): string[] {
  return fold(text)
    .split(/\s+/u)
    .filter((word) => word !== '');
}

const LETTER = /[\p{L}\p{N}]/u;

/** Where `word` occurs in `text`: at the start of a word before anywhere else. */
function find(text: string, word: string): { at: number; start: boolean } | null {
  let inside = -1;
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !LETTER.test(text.charAt(at - 1))) return { at, start: true };
    if (inside < 0) inside = at;
  }
  return inside < 0 ? null : { at: inside, start: false };
}

/**
 * How well `label` matches: every word occurs in it, or in `more` (the other words it is found by).
 * A label that begins with the first word is before one with words that begin so, and that before
 * one with the words inside; a word that is only in `more` comes last. Null: a word does not occur.
 */
export function rank(label: string, words: readonly string[], more = ''): Ranked | null {
  const text = fold(label);
  const other = fold(more);
  const match: Range[] = [];
  let worst = 3;
  for (const word of words) {
    const found = find(text, word);
    if (found) match.push([found.at, found.at + word.length]);
    else if (!other.includes(word)) return null;
    worst = Math.min(worst, !found ? 0 : found.start ? 2 : 1);
  }
  const [first] = words;
  return { score: worst * 2 + (first !== undefined && text.startsWith(first) ? 1 : 0), match };
}

/** The items that match, best first; equal ones stay in their order. */
function ranked<T>(
  items: readonly T[],
  words: readonly string[],
  label: (item: T) => string,
  more: (item: T) => string,
): Row<T>[] {
  const rows: Row<T>[] = [];
  for (const item of items) {
    const found = rank(label(item), words, more(item));
    if (found) rows.push({ item, ...found });
  }
  return rows.sort((a, b) => b.score - a.score);
}

/**
 * The chats whose title matches, the archived ones after the others; of equal ones the more
 * recently active first. Without words every chat.
 */
export function chatRows(
  chats: readonly SessionListItem[],
  words: readonly string[],
  title: (chat: SessionListItem) => string,
): Row<SessionListItem>[] {
  const recent = chats.toSorted((a, b) => lastActivity(b) - lastActivity(a));
  const rows = ranked(recent, words, title, () => '');
  return rows.sort((a, b) => Number(a.item.session.archived) - Number(b.item.session.archived));
}

/** The commands that match; `label` is their label as it is shown. */
export function commandRows<T extends { readonly words?: string }>(
  commands: readonly T[],
  words: readonly string[],
  label: (command: T) => string,
): Row<T>[] {
  return ranked(commands, words, label, (command) => command.words ?? '');
}

/** The sections and rows of Settings that match; `section` is the name of the one a row is in. */
export function settingRows<T extends { readonly words?: string }>(
  hits: readonly T[],
  words: readonly string[],
  label: (hit: T) => string,
  section: (hit: T) => string,
): Row<T>[] {
  return ranked(hits, words, label, (hit) => `${section(hit)} ${hit.words ?? ''}`);
}

/** What was written in a chat, and the chat. */
export interface MessageRow {
  readonly item: SessionListItem;
  readonly hit: ChatHit;
}

const bare = (text: string) =>
  fold(text)
    .replace(/[\s…]+/gu, ' ')
    .trim();

/** A chat is named by its first message: where its title stands already, that message is no news. */
export function repeatsTitle(hit: ChatHit, title: string): boolean {
  if (hit.from !== 'user') return false;
  const text = bare(hit.parts.map((part) => part.text).join(''));
  const name = bare(title);
  return name !== '' && text !== '' && (text.startsWith(name) || name.startsWith(text));
}

/** A chat its title finds, with what was written in it where that says more than the title. */
export interface TitledRow extends Row<SessionListItem> {
  readonly hit: ChatHit | null;
}

/**
 * The chats their titles find, each with its message, then the chats that only their messages find,
 * best first. A chat that is gone is none.
 */
export function chatHits(
  titled: readonly Row<SessionListItem>[],
  hits: readonly ChatHit[],
  chat: (id: string) => SessionListItem | undefined,
  title: (chat: SessionListItem) => string,
): { titled: TitledRow[]; written: MessageRow[] } {
  const byChat = new Map(hits.map((hit) => [hit.sessionId, hit]));
  const ids = new Set(titled.map((row) => row.item.session.id));
  return {
    titled: titled.map((row) => {
      const hit = byChat.get(row.item.session.id);
      return { ...row, hit: hit && !repeatsTitle(hit, title(row.item)) ? hit : null };
    }),
    written: hits.flatMap((hit) => {
      const item = ids.has(hit.sessionId) ? undefined : chat(hit.sessionId);
      return item ? [{ item, hit }] : [];
    }),
  };
}
