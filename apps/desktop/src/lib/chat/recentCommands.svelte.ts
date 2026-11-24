// The `/` menu's recently used commands (W3-02c): the names of commands the user sent, the
// latest first, so they lead the menu in every chat. A per-window convenience in
// localStorage (like the sidebar's expanded projects), not a setting: without storage the
// list lives for this run. Only the user's own send adds to it.

import type { SlashCommand } from './events';
import { noteRecent, sentCommand } from './composer';

const KEY = 'monolith.composer.recentCommands';
/** How many names are kept (the menu shows the first few that the chat offers). */
export const RECENT_KEPT = 20;

function load(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === 'string' && x !== '').slice(0, RECENT_KEPT)
      : [];
  } catch {
    return [];
  }
}

function save(list: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // No storage (private window, tests): the list lives for this run.
  }
}

export class RecentCommands {
  #list = $state<string[]>(load());

  /** The names, the latest first. */
  get list(): readonly string[] {
    return this.#list;
  }

  /** Forgets the list (tests). */
  clear(): void {
    this.#list = [];
    save(this.#list);
  }

  /** The user sent `text`: a command it starts with (by name or alias) moves to the front. */
  note(text: string, commands: readonly SlashCommand[]): void {
    const name = sentCommand(text, commands);
    if (!name) return;
    this.#list = noteRecent(this.list, name, RECENT_KEPT);
    save(this.#list);
  }
}

export const recentCommands = new RecentCommands();
