// The list of Settings, Permissions over removals, Undo and a read in between.

import { describe, expect, it } from 'vitest';
import type { RuleBehavior, RuleRow, RulesView, SettingsPlace } from '$lib/runtime/types';
import { afterRemoval, afterUndo, merged, placeKey, ruleGroups, ruleItem, type RuleItem } from './model';

const USER: SettingsPlace = { kind: 'user' };
const ATLAS: SettingsPlace = { kind: 'local', projectId: 'atlas' };

const row = (
  raw: string,
  index: number,
  list: RuleBehavior = 'allow',
  file: SettingsPlace = USER,
  etag = 'e1',
): RuleRow => ({
  file,
  list,
  index,
  raw,
  scope: { kind: file.kind === 'user' ? 'user' : 'local', projectId: null, label: '' },
  place: 'settings.json',
  etag,
  locked: false,
  inEffect: true,
});

const view = (...rows: RuleRow[]): RulesView => ({
  rows,
  problems: [],
  managedOnly: false,
  truncated: false,
});
const items = (...rows: RuleRow[]): RuleItem[] => rows.map((r, i) => ruleItem(i + 1, r));
/** Each as `raw@index`, a removed one as `-raw`. */
const shown = (all: readonly RuleItem[]) =>
  all.map((i) => (i.gone === null ? `${i.row.raw}@${i.row.index}` : `-${i.row.raw}`));
const keyOf = (all: readonly RuleItem[], raw: string) => all.find((i) => i.row.raw === raw)?.key ?? -1;

const ABC = () =>
  items(row('a', 0), row('b', 1), row('c', 2), row('x', 0, 'deny'), row('y', 0, 'allow', ATLAS));

describe('a removal', () => {
  it('leaves the rule in its place, and those behind it know theirs', () => {
    const next = afterRemoval(ABC(), 1, { etag: 'e2', undo: 'rule-1' });
    expect(shown(next)).toEqual(['-a', 'b@0', 'c@1', 'x@0', 'y@0']);
    expect(next.map((i) => i.row.etag)).toEqual(['e2', 'e2', 'e2', 'e2', 'e1']);
  });

  it('is taken back where it was, also after others', () => {
    let all = afterRemoval(ABC(), 1, { etag: 'e2', undo: 'rule-1' });
    all = afterRemoval(all, keyOf(all, 'c'), { etag: 'e3', undo: 'rule-2' });
    expect(shown(all)).toEqual(['-a', 'b@0', '-c', 'x@0', 'y@0']);
    all = afterUndo(all, 1, { etag: 'e4', index: 0 });
    expect(shown(all)).toEqual(['a@0', 'b@1', '-c', 'x@0', 'y@0']);
    all = afterUndo(all, keyOf(all, 'c'), { etag: 'e5', index: 2 });
    expect(shown(all)).toEqual(['a@0', 'b@1', 'c@2', 'x@0', 'y@0']);
    expect(all.filter((i) => i.row.file === USER).every((i) => i.row.etag === 'e5')).toBe(true);
  });

  it('of a rule that is not there changes nothing', () => {
    expect(shown(afterRemoval(ABC(), 99, { etag: 'e2', undo: 'u' }))).toEqual(shown(ABC()));
    expect(shown(afterUndo(ABC(), 99, { etag: 'e2', index: 0 }))).toEqual(shown(ABC()));
  });
});

describe('the rules read again', () => {
  let next = 100;
  const key = () => ++next;

  it('keep their keys, and a removed one stays behind the rule it stood behind', () => {
    const all = afterRemoval(ABC(), 2, { etag: 'e2', undo: 'rule-1' });
    const again = merged(
      all,
      view(row('new', 0), row('a', 1), row('c', 2), row('x', 0, 'deny'), row('y', 0, 'allow', ATLAS)),
      key,
    );
    expect(shown(again)).toEqual(['new@0', 'a@1', '-b', 'c@2', 'x@0', 'y@0']);
    expect(keyOf(again, 'a')).toBe(1);
    expect(keyOf(again, 'new')).toBeGreaterThan(100);
  });

  it('a removed one whose neighbours are gone stands in its list, or at its end', () => {
    let all = afterRemoval(ABC(), 1, { etag: 'e2', undo: 'rule-1' });
    expect(shown(merged(all, view(row('c', 0), row('x', 0, 'deny')), key))).toEqual(['-a', 'c@0', 'x@0']);
    expect(shown(merged(all, view(row('x', 0, 'deny'), row('y', 0, 'allow', ATLAS)), key))).toEqual([
      'x@0',
      'y@0',
      '-a',
    ]);
    expect(shown(merged(all, view(), key))).toEqual(['-a']);
    all = afterRemoval(all, 2, { etag: 'e3', undo: 'rule-2' });
    expect(shown(merged(all, view(row('c', 0)), key))).toEqual(['-a', '-b', 'c@0']);
  });

  it('two rules of one text are two rows', () => {
    const all = items(row('a', 0), row('a', 1));
    const again = merged(all, view(row('a', 0), row('a', 1), row('a', 2)), key);
    expect(again.map((i) => i.key).slice(0, 2)).toEqual([1, 2]);
    expect(new Set(again.map((i) => i.key)).size).toBe(3);
  });

  it('keeps what a row says about its last click', () => {
    const failed = { kind: 'refused' as const, code: 'settingsChanged', message: '' };
    const all = items(row('a', 0)).map((i) => ({ ...i, failed }));
    expect(merged(all, view(row('a', 0, 'allow', USER, 'e9')), key)[0]).toMatchObject({
      failed,
      row: { etag: 'e9' },
    });
  });
});

it('groups come in their order, each in the order of the files', () => {
  expect(ruleGroups(ABC()).map((g) => [g.list, g.items.map((i) => i.row.raw)])).toEqual([
    ['allow', ['a', 'b', 'c', 'y']],
    ['ask', []],
    ['deny', ['x']],
  ]);
});

it('every file has a key of its own', () => {
  const places: SettingsPlace[] = [
    USER,
    ATLAS,
    { kind: 'project', projectId: 'atlas' },
    { kind: 'local', projectId: 'bolt' },
    { kind: 'managed', index: 0 },
    { kind: 'managed', index: 1 },
  ];
  expect(new Set(places.map(placeKey)).size).toBe(places.length);
});
