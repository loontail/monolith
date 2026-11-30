// The lineage view of a branch: each parent's history up to its fork point,
// by reference (the runtime reads the parent's stored events, so the parent's retention applies), and
// under it the divider "Forked from …". Parent rows are read-only: no card of theirs is shown, no
// line of theirs acts, no message of theirs is the chat's last (whose actions always show) or forks,
// and their keys carry the parent's id, so they never collide with the branch's own rows.

import type { ForkOrigin } from '$lib/ipc/bindings';
import type { LineageLink } from '$lib/runtime/types';
import type { ChatItem } from './timeline.svelte';
import { viewRows, type TurnCache, type ViewRow } from './turns';

/** One parent's part of a branch's history. */
export interface LineageSection {
  link: LineageLink;
  /** The parent's top-level items up to the fork point (none for a deleted parent). */
  items: readonly ChatItem[];
  loading: boolean;
  /** Why its events could not be read. */
  error: string | null;
}

/** What a branch whose lineage has not been read yet says of its parent. */
export function provisionalLink(fork: ForkOrigin): LineageLink {
  return {
    sessionId: fork.parent,
    title: fork.parentTitle,
    exists: true,
    archived: false,
    upToSeq: fork.forkPointSeq,
    at: fork.at,
    kind: fork.kind,
  };
}

/** The parents' rows above a branch's own: per parent its rows, then the divider. */
export function lineageRows(
  sections: readonly LineageSection[],
  open: { has(key: string): boolean } = new Set<string>(),
  cache?: TurnCache,
): ViewRow[] {
  const out: ViewRow[] = [];
  for (const { link, items, loading, error } of sections) {
    const rows = viewRows({
      items,
      running: false,
      open,
      card: () => undefined,
      confirmed: () => false,
      live: () => null,
      cache,
    });
    for (const row of rows) {
      const own = { ...row, key: `parent:${link.sessionId}:${row.key}`, space: spaceIn(out, row) };
      out.push(
        own.kind === 'line' || own.kind === 'thought'
          ? { ...own, last: false }
          : own.kind === 'text'
            ? { ...own, last: false, end: null }
            : own,
      );
    }
    if (loading || error !== null)
      out.push({
        kind: 'divider',
        key: `lineage:${link.sessionId}:state`,
        space: out.length === 0 ? 'none' : 'block',
        divider: { kind: 'parent', title: link.title, error },
      });
    out.push({
      kind: 'divider',
      key: `lineage:${link.sessionId}`,
      space: out.length === 0 ? 'none' : 'block',
      divider: {
        // A hand-off names its source only: none of its history is shown above it.
        kind: link.kind === 'handOff' ? 'handedFrom' : 'branched',
        sessionId: link.sessionId,
        title: link.title,
        exists: link.exists,
        at: link.at,
      },
    });
  }
  return out;
}

/** The first row of a later parent stands under the divider before it. */
const spaceIn = (out: readonly ViewRow[], row: ViewRow): ViewRow['space'] =>
  row.space === 'none' && out.length > 0 ? 'block' : row.space;

/**
 * The bubble that offers Fork from here: the chat's latest user message, once the runtime confirmed
 * it and nothing runs or waits after it; its fork takes the whole conversation. Null while anything
 * runs or waits: no answer forks then either (an earlier answer's fork resumes at that answer, the
 * CLI's `--resume-session-at`).
 */
export function branchPoint(
  items: readonly ChatItem[],
  facts: { working: boolean; turnOpen: boolean; queued: number },
): { key: string; itemId: string } | null {
  if (facts.working || facts.turnOpen || facts.queued > 0) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind !== 'user') continue;
    if (!item.itemId || item.pending || item.notSent || item.cancelled) return null;
    return { key: item.key, itemId: item.itemId };
  }
  return null;
}
