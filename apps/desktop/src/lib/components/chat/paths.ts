// Paths in a chat as links (W3-13 phase B, docs/design/ide-layout.md §7): the chat view provides how
// its rows resolve and open a path; a step's file and a code span that names a file use it. Outside a
// chat view (cards, Settings) there is no context and paths stay text.
//
// W3-06b: resolution is batched (`peek` answers what is known without asking), a path is drawn as a
// link only once the core found it in the chat's roots, and a right click opens the path menu.

import { getContext, setContext } from 'svelte';
import { sessions } from '$lib/stores';
import { fileUrl, workspace } from '$lib/workspace';
import { createResolver, touchedPaths, type Resolved } from '$lib/workspace/links';
import { openResolved } from '$lib/workspace/open';
import { viewerOf } from '$lib/workspace/preview';
import { setMarkdownImages } from '../markdown/images';
import { PathMenuState } from './pathMenuState.svelte';
import { filePicture } from './pictures';

export interface PathMenuItem {
  /** The path as written. */
  path: string;
  line: number | null;
  /** Where the core found it; null: not in the chat's roots. */
  resolved: Resolved | null;
}

export interface ChatPaths {
  /** The chat whose roots these are. */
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

/**
 * What everything below shows of a chat's paths, while a component is set up: they are resolved by the
 * core in the chat's roots, else as the one file the chat touched that ends with the path, the ones on
 * screen together (one batch per tick); a Markdown image inside the roots loads through `monolith-fs`.
 * The returned state is the path menu's (PathMenu.svelte).
 */
export function provideChatPaths(chatId: string): PathMenuState {
  const resolver = createResolver(workspace, { kind: 'chat', id: chatId }, () => {
    const timeline = sessions.get(chatId)?.timeline;
    const tools = timeline ? [...timeline.edits, ...timeline.items.filter((i) => i.kind === 'tool')] : [];
    return touchedPaths(tools.map((tool) => tool.input));
  });
  const menu = new PathMenuState();
  setChatPaths({
    chatId,
    resolve: (path) => resolver.resolve(path),
    peek: (path) => resolver.peek(path),
    open: (resolved, line, options) => openResolved(resolved, line, options),
    menu: (event, item) => menu.show(event, item),
  });
  setMarkdownImages({
    resolve: async (href) => {
      const found = await resolver.resolve(href);
      const viewer = found && !found.isDir ? viewerOf(found.target.path, found.stat) : null;
      if (!found || (viewer !== 'image' && viewer !== 'svg')) return null;
      const src = fileUrl(found.root, found.target.path);
      if (src === null) return null;
      const open = () => openResolved(found, null, { keep: false });
      return { src, picture: filePicture(found.root, found.target.path, src, open) };
    },
  });
  return menu;
}
