// Where the composer's `@` picker gets its matches (W3-06b): the chat's running CLI
// (`file_suggestions`, its own fuzzy `@` matches, D1: only while the picker shows), else the
// chat's or the project's folder listed through the workspace (`fs_list`, the query as a
// folder path and a name prefix), until W4-05's index. Neither inserts anything.

import type { WsScope } from '$lib/ipc/bindings';
import { runtime } from '$lib/runtime';
import { workspace } from '$lib/workspace';

export interface MentionItem {
  /** Relative to the chat's folder, with `/`; a folder ends with `/`. */
  path: string;
  isDir: boolean;
  /** The CLI's own match, or Dardanus's folder listing. */
  from: 'cli' | 'folder';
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

/** One folder of the scope's first root, filtered by the name prefix. */
export async function listFolder(scope: WsScope, query: string): Promise<MentionItem[]> {
  const { folder, prefix } = splitQuery(query);
  try {
    const roots = await workspace.wsRoots(scope);
    if (roots.status !== 'ok') return [];
    // The chat's own folder first (a worktree chat deeper than its worktree), then its root.
    const root =
      roots.data.find((r) => r.kind === 'chatCwd') ??
      roots.data.find((r) => r.kind === 'project' || r.kind === 'worktree');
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
      return listFolder(scope, query);
    },
  };
}

/** The home composer's source: the chosen project's folder. */
export function projectMentions(projectId: string): MentionSource {
  return { suggest: (query) => listFolder({ kind: 'project', id: projectId }, query) };
}
