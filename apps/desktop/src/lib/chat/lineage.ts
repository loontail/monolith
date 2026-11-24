// The lineage view of a branch (W3-12; profiles.md 3.5): each parent's history up to its fork
// point above a divider, by reference (the runtime reads the parent's stored events, so the
// parent's retention applies), then a "Branched" divider before the branch's own messages.
// Parent rows are read-only: their cards are left out (answers belong to the parent's own
// view, and nothing here can answer one), and their keys carry the parent's id, so they never
// collide with the branch's own rows.

import type { ForkOrigin } from '$lib/ipc/bindings';
import type { LineageLink } from '$lib/runtime/types';
import { chatRows, type ChatItem, type ChatRow, type RowSpace } from './timeline.svelte';

/** One parent's part of a branch's history. */
export interface LineageSection {
  link: LineageLink;
  /** The parent's top-level items up to the fork point (none for a deleted parent). */
  items: readonly ChatItem[];
  loading: boolean;
  /** Why its events could not be read. */
  error: string | null;
}

export type LineageDivider =
  | { type: 'parent'; link: LineageLink; loading: boolean; error: string | null }
  | { type: 'branched'; at: number };

/** A divider row of the lineage view. */
export interface LineageRow {
  kind: 'lineage';
  key: string;
  divider: LineageDivider;
  space: RowSpace;
}

/** The divider of a branch whose lineage has not been read yet: what its origin says. */
export function provisionalLink(fork: ForkOrigin): LineageLink {
  return {
    sessionId: fork.parent,
    title: fork.parentTitle,
    exists: true,
    archived: false,
    terminal: false,
    upToSeq: fork.forkPointSeq,
    at: fork.at,
    kind: fork.kind,
  };
}

/** The parents' rows above a branch's own: a divider, then the parent's rows, per parent. */
export function lineageRows(sections: readonly LineageSection[]): (LineageRow | ChatRow)[] {
  const last = sections.at(-1);
  if (!last) return [];
  const out: (LineageRow | ChatRow)[] = [];
  sections.forEach((s, i) => {
    out.push({
      kind: 'lineage',
      key: `lineage:${s.link.sessionId}`,
      divider: { type: 'parent', link: s.link, loading: s.loading, error: s.error },
      space: i === 0 ? 'none' : 'turn',
    });
    const rows = chatRows(s.items.filter((item) => item.kind !== 'card'));
    for (const row of rows) out.push({ ...row, key: `parent:${s.link.sessionId}:${row.key}` });
  });
  out.push({
    kind: 'lineage',
    key: 'lineage:branched',
    divider: { type: 'branched', at: last.link.at },
    space: 'turn',
  });
  return out;
}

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
  facts: { readOnly: boolean; working: boolean; turnOpen: boolean; queued: number },
): { key: string; itemId: string } | null {
  if (facts.readOnly || facts.working || facts.turnOpen || facts.queued > 0) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind !== 'user') continue;
    if (!item.itemId || item.pending || item.notSent || item.cancelled) return null;
    return { key: item.key, itemId: item.itemId };
  }
  return null;
}
