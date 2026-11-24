// Where the composer's `@` picker gets its matches (W3-06b): the chat's running CLI
// (`file_suggestions`, its own fuzzy `@` matches, D1: only while the picker shows), else the
// core's file index of the chat's or the project's folder (W4-05: `ws_quick_open`, fuzzy over
// files and folders, protected files never indexed). An empty query, or one ending in `/`,
// lists that folder one level (`fs_list`), so a picked folder shows its contents. Nothing
// here inserts anything.

import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import { runtime } from '$lib/runtime';
import { workspace } from '$lib/workspace';

export interface MentionItem {
  /** Relative to the chat's folder, with `/`; a folder ends with `/`. */
  path: string;
  isDir: boolean;
  /** The CLI's own match, the core's index, or a folder's listing. */
  from: 'cli' | 'index' | 'folder';
}

export interface MentionSource {
  suggest(query: string): Promise<MentionItem[]>;
}

/** Matches listed at most. */
export const MAX_MENTIONS = 50;

/** The query as a folder and a name prefix: `src/ma` → `src`, `ma`. */
export function splitQuery(query: string): { folder: string; prefix: string } {
  const q = query.replaceAll('\\', '/').replace(/^\.\//u, '');
  const at = q.lastIndexOf('/');
  const folder = at < 0 ? '' : q.slice(0, at);
  return {
    folder: folder
      .split('/')
      .filter((p) => p && p !== '.' && p !== '..')
      .join('/'),
    prefix: at < 0 ? q : q.slice(at + 1),
  };
}

/** The folder a mention is relative to: the chat's own when deeper than its worktree, else its root. */
async function mentionRoot(scope: WsScope): Promise<RootInfo | null> {
  const roots = await workspace.wsRoots(scope);
  if (roots.status !== 'ok') return null;
  return (
    roots.data.find((r) => r.kind === 'chatCwd') ??
    roots.data.find((r) => r.kind === 'project' || r.kind === 'worktree') ??
    null
  );
}

/** While the index's first walk runs: ask again this often, this many times at most. */
const INDEX_WAIT_MS = 150;
const INDEX_TRIES = 6;

/** Fuzzy matches in the folder's index, or null when it cannot answer. */
async function indexMatches(root: RootInfo, query: string): Promise<MentionItem[] | null> {
  for (let i = 0; i < INDEX_TRIES; i++) {
    const r = await workspace.wsQuickOpen(root.id, query, MAX_MENTIONS, true);
    if (r.status !== 'ok') return null;
    if (r.data.complete || r.data.items.length > 0 || i === INDEX_TRIES - 1)
      return r.data.items.map((item) => ({
        path: item.isDir ? `${item.path}/` : item.path,
        isDir: item.isDir,
        from: 'index' as const,
      }));
    await new Promise((done) => setTimeout(done, INDEX_WAIT_MS));
  }
  return null;
}

/** The index for a word; one folder's entries for an empty query or one ending in `/`. */
export async function folderMatches(scope: WsScope, query: string): Promise<MentionItem[]> {
  const q = query.replaceAll('\\', '/').replace(/^\.\//u, '');
  if (q !== '' && !q.endsWith('/') && !q.startsWith('..')) {
    try {
      const root = await mentionRoot(scope);
      const found = root ? await indexMatches(root, q) : null;
      if (found) return found;
    } catch {
      // The folder's listing below.
    }
  }
  return listFolder(scope, query);
}

/** One folder of the scope's first root, filtered by the name prefix. */
export async function listFolder(scope: WsScope, query: string): Promise<MentionItem[]> {
  const { folder, prefix } = splitQuery(query);
  try {
    const root = await mentionRoot(scope);
    if (!root) return [];
    const listing = await workspace.fsList(root.id, folder);
    if (listing.status !== 'ok') return [];
    const want = prefix.toLowerCase();
    const starts = listing.data.entries.filter((e) => e.name.toLowerCase().startsWith(want));
    const contains = want
      ? listing.data.entries.filter(
          (e) => !e.name.toLowerCase().startsWith(want) && e.name.toLowerCase().includes(want),
        )
      : [];
    return [...starts, ...contains]
      .filter((e) => !e.ignored || want !== '')
      .slice(0, MAX_MENTIONS)
      .map((e) => ({
        path: `${folder ? `${folder}/` : ''}${e.name}${e.isDir ? '/' : ''}`,
        isDir: e.isDir,
        from: 'folder' as const,
      }));
  } catch {
    return [];
  }
}

/** A chat's source: its CLI while it runs, else its folder. */
export function chatMentions(sessionId: string): MentionSource {
  const scope: WsScope = { kind: 'chat', id: sessionId };
  return {
    async suggest(query) {
      try {
        const r = await runtime().sessions.fileSuggestions(sessionId, query);
        if (r.status === 'ok')
          return r.data.slice(0, MAX_MENTIONS).map((s) => {
            const path = s.path.replaceAll('\\', '/');
            return {
              path: s.isDir && !path.endsWith('/') ? `${path}/` : path,
              isDir: s.isDir,
              from: 'cli' as const,
            };
          });
        // tooSoon: the next pause asks again; anything else lists the folder.
        if (r.error.code === 'tooSoon') return [];
      } catch {
        // The folder below.
      }
      return folderMatches(scope, query);
    },
  };
}

/** The home composer's source: the chosen project's folder. */
export function projectMentions(projectId: string): MentionSource {
  return { suggest: (query) => folderMatches({ kind: 'project', id: projectId }, query) };
}
