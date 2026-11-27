// The lineage view of a branch (W3-12; profiles.md 3.5): each parent's history up to its fork point,
// by reference (the runtime reads the parent's stored events, so the parent's retention applies), and
// under it the divider "Branched from …". Parent rows are read-only: no card of theirs is shown, no
// line of theirs acts and no foot of theirs copies or opens anything, and their keys carry the
// parent's id, so they never collide with the branch's own rows.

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
      held: () => false,
      card: () => undefined,
      confirmed: () => false,
      live: () => null,
      waiting: () => false,
      cache,
    });
    for (const row of rows) {
      if (row.kind === 'foot') continue;
      const own = { ...row, key: `parent:${link.sessionId}:${row.key}`, space: spaceIn(out, row) };
      out.push(own.kind === 'line' ? { ...own, last: false } : own);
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
 * The chat menu's Branch chat: off without a runtime, and while the chat's turn runs or a
 * send or control is on its way (the runtime refuses a busy source, `sourceBusy`). The same
 * item in every other state of the chat; it never names an account (C5).
 */
export function branchMenuItem(
  live: { working: boolean; busy: boolean; starting: boolean } | null,
  available: boolean,
): { disabled: boolean; hint: 'branch.itemHint' | 'branch.afterTurn' } {
  const waits = live !== null && (live.working || live.busy || live.starting);
  return { disabled: !available || waits, hint: waits ? 'branch.afterTurn' : 'branch.itemHint' };
}

/**
 * The bubble that offers Branch from here: the chat's latest user message, once the
 * runtime confirmed it and nothing runs or waits after it. An earlier message would need a
 * truncating resume (D7 (6): only after V3, W5-07).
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
