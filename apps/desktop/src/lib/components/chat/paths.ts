// Paths in a chat as links (W3-13 phase B, docs/design/ide-layout.md §7): the chat view
// provides how its rows resolve and open a path; a tool row's file and a code span that
// names a file use it. Outside a chat view (cards, Settings) there is no context and paths
// stay text.

import { getContext, setContext } from 'svelte';
import type { Resolved } from '$lib/workspace/links';

export interface ChatPaths {
  /** The file `path` names in this chat's folders, through the core; null when none. */
  resolve(path: string): Promise<Resolved | null>;
  /** Opens a resolved file in a tab: a preview, or kept (Ctrl+click), at `line`. */
  open(
    resolved: Resolved,
    line: number | null,
    options: { keep: boolean; background: boolean; find?: string | null },
  ): void;
}

const KEY = Symbol('chat-paths');

export function setChatPaths(paths: ChatPaths): void {
  setContext(KEY, paths);
}

export function chatPaths(): ChatPaths | undefined {
  return getContext<ChatPaths | undefined>(KEY);
}
