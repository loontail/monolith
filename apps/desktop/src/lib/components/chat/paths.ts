// Paths in a chat as links (W3-13 phase B, docs/design/ide-layout.md §7): the chat view
// provides how its rows resolve and open a path; a tool row's file and a code span that
// names a file use it. Outside a chat view (cards, Settings) there is no context and paths
// stay text.
//
// W3-06b: resolution is batched (`peek` answers what is known without asking), a path is
// drawn as a link only once the core found it in the chat's roots, and a right click opens
// the path menu (Open, Attach as context, Open in VS Code/Cursor/Zed, Show in Explorer,
// Copy …; for a path outside the roots, "Open read-only…").

import { getContext, setContext } from 'svelte';
import type { Resolved } from '$lib/workspace/links';

export interface PathMenuItem {
  /** The path as written. */
  path: string;
  line: number | null;
  /** Where the core found it; null: not in the chat's roots. */
  resolved: Resolved | null;
}

export interface ChatPaths {
  /** The chat whose roots these are (Review opens its edits of a file). */
  readonly chatId: string;
  /** The file `path` names in this chat's folders, through the core; null when none. */
  resolve(path: string): Promise<Resolved | null>;
  /** What is known about `path` without asking (undefined: not asked yet). */
  peek(path: string): Resolved | null | undefined;
  /** Opens a resolved file in a tab: a preview, or kept (Ctrl+click), at `line`. */
  open(
    resolved: Resolved,
    line: number | null,
    options: { keep: boolean; background: boolean; find?: string | null },
  ): void;
  /** The path's menu at the pointer (a right click, Shift+F10). */
  menu(event: MouseEvent | KeyboardEvent, item: PathMenuItem): void;
}

const KEY = Symbol('chat-paths');

export function setChatPaths(paths: ChatPaths): void {
  setContext(KEY, paths);
}

export function chatPaths(): ChatPaths | undefined {
  return getContext<ChatPaths | undefined>(KEY);
}

/** A click's options: Ctrl keeps the tab, a middle click opens it without switching. */
export function clickOptions(event: MouseEvent): { keep: boolean; background: boolean } {
  return { keep: event.ctrlKey || event.metaKey, background: event.button === 1 };
}
