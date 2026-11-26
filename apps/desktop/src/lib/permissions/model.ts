// The rules of Settings, Permissions (docs/design/redesign/context-tools.md 2.9): the groups, and what
// stays of the list when it changes. A rule that was removed stays where it stood until the page goes,
// so that Undo is where the click was.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type { CommandError, RuleBehavior, RuleRow, RulesView, SettingsPlace } from '$lib/runtime/types';

export const LISTS: readonly RuleBehavior[] = ['allow', 'ask', 'deny'];

export const LIST_LABELS: Readonly<Record<RuleBehavior, MessageKey>> = {
  allow: 'permissions.allow',
  ask: 'permissions.ask',
  deny: 'permissions.deny',
};

/** A rule on the page. */
export interface RuleItem {
  readonly key: number;
  readonly row: RuleRow;
  /** It was removed: what takes that back. */
  readonly gone: string | null;
  readonly busy: boolean;
  /** Why the last click on it did nothing. */
  readonly failed: CommandError | null;
}

/** A file as a key. */
export function placeKey(place: SettingsPlace): string {
  if (place.kind === 'user') return place.kind;
  return `${place.kind}:${place.kind === 'managed' ? place.index : place.projectId}`;
}

const listKey = (row: RuleRow): string => `${placeKey(row.file)}|${row.list}`;

export function ruleItem(key: number, row: RuleRow): RuleItem {
  return { key, row, gone: null, busy: false, failed: null };
}

const moved = (item: RuleItem, by: number): RuleItem => ({
  ...item,
  row: { ...item.row, index: item.row.index + by },
});

/** The rules of a file know what it is now. */
function stamped(items: readonly RuleItem[], place: SettingsPlace, etag: string): RuleItem[] {
  const file = placeKey(place);
  return items.map((i) => (placeKey(i.row.file) === file ? { ...i, row: { ...i.row, etag } } : i));
}

/** The list after a removal: the rule stays in its place, those behind it moved up in the file. */
export function afterRemoval(
  items: readonly RuleItem[],
  key: number,
  done: { etag: string; undo: string },
): RuleItem[] {
  const out = items.find((i) => i.key === key);
  if (!out) return [...items];
  const list = listKey(out.row);
  const next = items.map((i) => {
    if (i.key === key) return { ...i, gone: done.undo, busy: false, failed: null };
    const behind = i.gone === null && listKey(i.row) === list && i.row.index > out.row.index;
    return behind ? moved(i, -1) : i;
  });
  return stamped(next, out.row.file, done.etag);
}

/** The list after an Undo: the rule is at `index` again, those behind it moved down. */
export function afterUndo(
  items: readonly RuleItem[],
  key: number,
  done: { etag: string; index: number },
): RuleItem[] {
  const back = items.find((i) => i.key === key);
  if (!back) return [...items];
  const list = listKey(back.row);
  const next = items.map((i) => {
    if (i.key === key)
      return { ...i, row: { ...i.row, index: done.index }, gone: null, busy: false, failed: null };
    const behind = i.gone === null && listKey(i.row) === list && i.row.index >= done.index;
    return behind ? moved(i, 1) : i;
  });
  return stamped(next, back.row.file, done.etag);
}

/**
 * The rules read again: what is there keeps its key, and what was removed stays behind the rule it
 * stood behind.
 */
export function merged(items: readonly RuleItem[], view: RulesView, nextKey: () => number): RuleItem[] {
  const known = items.filter((i) => i.gone === null);
  const out = view.rows.map((row): RuleItem => {
    const at = known.findIndex((i) => listKey(i.row) === listKey(row) && i.row.raw === row.raw);
    const same = at < 0 ? undefined : known.splice(at, 1)[0];
    return same ? { ...same, row } : ruleItem(nextKey(), row);
  });
  items.forEach((item, at) => {
    if (item.gone === null) return;
    const list = listKey(item.row);
    const before = items
      .slice(0, at)
      .reverse()
      .find((i) => listKey(i.row) === list && out.some((o) => o.key === i.key));
    const behind = before ? out.findIndex((o) => o.key === before.key) + 1 : -1;
    const first = out.findIndex((o) => listKey(o.row) === list);
    const last = out.findLastIndex((o) => o.row.list === item.row.list) + 1;
    out.splice(behind >= 0 ? behind : first >= 0 ? first : last, 0, item);
  });
  return out;
}

/** The rules by their list, in the order they came. */
export function ruleGroups(
  items: readonly RuleItem[],
): readonly { list: RuleBehavior; items: readonly RuleItem[] }[] {
  return LISTS.map((list) => ({ list, items: items.filter((i) => i.row.list === list) }));
}
