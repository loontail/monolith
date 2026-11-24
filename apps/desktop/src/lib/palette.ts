// The command palette's query language (docs/design/ui-v2.md 2.8, R2): free words match
// titles and labels; filter tokens narrow the chat list. Tokens are `key:value`, with
// `key:"two words"` for values that contain spaces:
//   account:<profile name>  vendor:<claude>
//   state:<working|needs-you|error|interrupted|new|idle>
//   is:<archived|background>  project:<project name>

import { rowState, type ChatState } from '$lib/chats';
import type { SessionListItem } from '$lib/ipc/client';

export type FilterKey = 'account' | 'vendor' | 'state' | 'is' | 'project';

export const FILTER_KEYS: readonly FilterKey[] = ['account', 'vendor', 'state', 'is', 'project'];

/** The `state:` words; "needs-you" is the attention state, "new" a result not yet seen. */
export const STATE_WORDS: Readonly<Record<ChatState, string>> = {
  working: 'working',
  attention: 'needs-you',
  error: 'error',
  interrupted: 'interrupted',
  result: 'new',
  idle: 'idle',
};

export interface Filter {
  key: FilterKey;
  value: string;
}

export interface ParsedQuery {
  /** Lower-cased free words. */
  words: string[];
  filters: Filter[];
}

const TOKEN = /(\w+):"([^"]*)"?|(\w+):(\S+)|(\S+)/gu;

export function parseQuery(query: string): ParsedQuery {
  const words: string[] = [];
  const filters: Filter[] = [];
  for (const match of query.matchAll(TOKEN)) {
    const key = (match[1] ?? match[3] ?? '').toLocaleLowerCase();
    const value = (match[2] ?? match[4] ?? '').trim();
    if (key && (FILTER_KEYS as readonly string[]).includes(key)) {
      if (value) filters.push({ key: key as FilterKey, value: value.toLocaleLowerCase() });
      continue;
    }
    const word = (match[0] ?? '').toLocaleLowerCase();
    // A bare `key:` being typed is not a word yet.
    if (word.endsWith(':') && (FILTER_KEYS as readonly string[]).includes(word.slice(0, -1))) continue;
    words.push(word);
  }
  return { words, filters };
}

/** True when the query carries filter tokens or words, i.e. chats should be searched. */
export function isSearch(parsed: ParsedQuery): boolean {
  return parsed.words.length > 0 || parsed.filters.length > 0;
}

/** Every word occurs in the text (case-insensitive, any order). */
export function matchesWords(text: string, words: readonly string[]): boolean {
  const haystack = text.toLocaleLowerCase();
  return words.every((w) => haystack.includes(w));
}

/** Formats a filter token, quoting values with spaces. */
export function filterToken(key: FilterKey, value: string): string {
  return /\s/u.test(value) ? `${key}:"${value}"` : `${key}:${value}`;
}

export interface ChatContext {
  projectName: (item: SessionListItem) => string;
  /** A result the user has not opened yet (the sidebar's "•"). */
  unseen?: (item: SessionListItem) => boolean;
}

/** Whether a chat matches the query. Archived chats match only with `is:archived`. */
export function matchesChat(item: SessionListItem, parsed: ParsedQuery, ctx: ChatContext): boolean {
  const wantsArchived = parsed.filters.some((f) => f.key === 'is' && f.value === 'archived');
  if (item.session.archived !== wantsArchived) return false;
  for (const { key, value } of parsed.filters) {
    if (key === 'account' && !item.profileLabel.toLocaleLowerCase().includes(value)) return false;
    if (key === 'vendor' && item.session.providerId.toLocaleLowerCase() !== value) return false;
    if (key === 'state' && STATE_WORDS[rowState(item, ctx.unseen?.(item))] !== value) return false;
    if (key === 'project' && !ctx.projectName(item).toLocaleLowerCase().includes(value)) return false;
    if (key === 'is' && value === 'background' && item.session.status.state !== 'background') return false;
  }
  return matchesWords(`${item.session.title} ${ctx.projectName(item)}`, parsed.words);
}
