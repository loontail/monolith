// Where the composer's `@` picker gets its matches: the core's file index of the chat's or the
// project's folder (W4-05: `ws_quick_open`, fuzzy over files and folders, protected files never
// indexed). An empty query, or one ending in `/`, lists that folder one level (`fs_list`), so a
// picked folder shows its contents. The chat's CLI is not asked (its `file_suggestions` is
// removed, W2-02f): it answers nothing for its first two seconds, and then also with absolute
// paths of the account's synced skills, whose folder names are the organization's and the
// account's ids (V1, F7). So a match is always inside the folder ([`inside`]). Nothing here
// inserts anything.

import type { RootInfo, WsScope } from '$lib/ipc/bindings';
import { workspace } from '$lib/workspace';

export interface MentionItem {
  /** Relative to the chat's folder, with `/`; a folder ends with `/`. */
  path: string;
  isDir: boolean;
  /** The core's index, or a folder's listing. */
  from: 'index' | 'folder';
}

export interface MentionSource {
  /** The matches; rejects with a {@link MentionError} when the folder cannot be read. */
  suggest(query: string): Promise<MentionItem[]>;
}

/** The folder could not be read: the list says why. */
export class MentionError extends Error {}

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

/** Whether a match stays inside its folder: relative, without a step up or a drive. */
export function inside(path: string): boolean {
  const p = path.replaceAll('\\', '/');
  return p !== '' && !p.startsWith('/') && !p.includes(':') && !p.split('/').includes('..');
}

/** Fuzzy matches in the folder's index, or null when it cannot answer (yet). */
async function indexMatches(root: RootInfo, query: string): Promise<MentionItem[] | null> {
  for (let i = 0; i < INDEX_TRIES; i++) {
    const r = await workspace.wsQuickOpen(root.id, query, MAX_MENTIONS, true);
    if (r.status !== 'ok') return null;
    if (r.data.complete || r.data.items.length > 0)
      return r.data.items
        .filter((item) => inside(item.path))
        .map((item) => ({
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
  let listing: Awaited<ReturnType<typeof workspace.fsList>>;
  try {
    const root = await mentionRoot(scope);
    if (!root) return [];
    listing = await workspace.fsList(root.id, folder);
  } catch (e) {
    throw new MentionError(e instanceof Error ? e.message : String(e));
  }
  // A folder the word names that is not there has nothing in it.
  if (listing.status !== 'ok') {
    if (folder !== '' && listing.error.kind === 'notFound') return [];
    throw new MentionError(listing.error.message);
  }
  {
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
  }
}

/** A chat's source: the index of its folder (its worktree's, its subfolder's). */
export function chatMentions(sessionId: string): MentionSource {
  return { suggest: (query) => folderMatches({ kind: 'chat', id: sessionId }, query) };
}

/** New chat's source: the chosen project's folder. */
export function projectMentions(projectId: string): MentionSource {
  return { suggest: (query) => folderMatches({ kind: 'project', id: projectId }, query) };
}

/** New chat's source with a worktree picked: the folder its chat will run in. */
export function worktreeMentions(worktreeId: string): MentionSource {
  return { suggest: (query) => folderMatches({ kind: 'worktree', id: worktreeId }, query) };
}
