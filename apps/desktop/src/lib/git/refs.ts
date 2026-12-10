// The refs column's groups and rows: what stands in them, in which
// order, and what the filter leaves. Pure.

import type {
  LocalRef,
  PrItem,
  PrList,
  RefsView,
  RemoteGroup,
  RemoteRef,
  StashRef,
  TagRef,
  Tip,
  WorktreeRef,
} from './api';
import { pathKey } from './marks';

export type RefRow = { readonly key: string; readonly label: string } & (
  | { kind: 'local'; branch: LocalRef; /** Something to push. */ push: boolean }
  /** HEAD's branch before its first commit: there is no ref yet. */
  | { kind: 'unborn' }
  | { kind: 'remote'; remote: string; branch: RemoteRef }
  | { kind: 'addRemote' }
  | { kind: 'prsLoading' }
  | { kind: 'prsFailed'; message: string }
  /** Not signed in to the host, or the sign-in may not list them (`scope`). */
  | { kind: 'prsSignIn'; host: string; scope: boolean }
  | { kind: 'pr'; pr: PrItem; /** It is of the second remote, `upstream`. */ upstream: boolean }
  | { kind: 'worktree'; worktree: WorktreeRef }
  | { kind: 'stash'; stash: StashRef }
  | { kind: 'tag'; tag: TagRef }
);

export type GroupId = 'local' | 'remote' | 'prs' | 'worktrees' | 'stashes' | 'tags';

export interface RefGroup {
  readonly id: GroupId;
  /** All of them: the column draws them as they come into sight. */
  readonly rows: readonly RefRow[];
}

/** What the open pull requests are like. */
export interface Prs {
  readonly list: PrList | null;
  readonly loading: boolean;
  /** A remote's host is connected: there may be some. */
  readonly connected: boolean;
}

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

/** A worktree by what it is for: its branch's last part, or its folder. */
export const worktreeName = (w: WorktreeRef): string => w.branch?.split('/').at(-1) || w.name;

export const localKey = (name: string): string => `local ${name}`;
export const stashKey = (oid: string): string => `stash ${oid}`;

/** The branch has something to push: commits ahead, or it is HEAD's and has no upstream yet. */
const toPush = (branch: LocalRef, refs: RefsView): boolean =>
  (branch.ahead ?? 0) > 0 || (branch.current && branch.upstream === null && refs.remotes.length > 0);

function locals(refs: RefsView, unborn: string | null): RefRow[] {
  const rank = (b: LocalRef) => (b.current ? 0 : b.name === refs.defaultBranch ? 1 : 2);
  const head: RefRow[] =
    unborn !== null && !refs.locals.some((b) => b.name === unborn)
      ? [{ kind: 'unborn', key: localKey(unborn), label: unborn }]
      : [];
  return [
    ...head,
    ...[...refs.locals]
      .sort((a, b) => rank(a) - rank(b) || natural(a.name, b.name))
      .map((branch): RefRow => ({
        kind: 'local',
        key: localKey(branch.name),
        label: branch.name,
        branch,
        push: toPush(branch, refs),
      })),
  ];
}

function remotes(refs: RefsView): RefRow[] {
  const of = (group: RemoteGroup): RefRow[] =>
    [...group.branches]
      .sort(
        (a, b) => Number(b.name === group.head) - Number(a.name === group.head) || natural(a.name, b.name),
      )
      .map((branch) => ({
        kind: 'remote',
        key: `remote ${group.name}/${branch.name}`,
        label: `${group.name}/${branch.name}`,
        remote: group.name,
        branch,
      }));
  return refs.remotes.flatMap(of);
}

function prs({ list, loading, connected }: Prs): RefRow[] {
  if (list === null && loading && connected) return [{ kind: 'prsLoading', key: 'prsLoading', label: '' }];
  if (list?.state.kind === 'failed' && list.items.length === 0)
    return [{ kind: 'prsFailed', key: 'prsFailed', label: '', message: list.state.message }];
  if (list?.state.kind === 'signIn' || list?.state.kind === 'scope')
    return [
      {
        kind: 'prsSignIn',
        key: 'prsSignIn',
        label: '',
        host: list.state.host,
        scope: list.state.kind === 'scope',
      },
    ];
  const sign = list?.label === 'mergeRequests' ? '!' : '#';
  return (list?.items ?? []).map((pr) => ({
    kind: 'pr',
    key: `pr ${pr.remote} ${pr.number}`,
    label: `${sign}${pr.number} ${pr.title}`,
    pr,
    upstream: pr.second,
  }));
}

function worktrees(refs: RefsView): RefRow[] {
  const inOne = refs.worktrees.some((w) => w.shown && !w.main);
  return refs.worktrees
    .filter((w) => !w.shown && (!w.main || inOne))
    .map((worktree) => ({ worktree, label: worktreeName(worktree) }))
    .sort((a, b) => Number(b.worktree.main) - Number(a.worktree.main) || natural(a.label, b.label))
    .map(({ worktree, label }) => ({ kind: 'worktree', key: `worktree ${worktree.path}`, label, worktree }));
}

const stashes = (refs: RefsView): RefRow[] =>
  refs.stashes.map((stash) => ({ kind: 'stash', key: stashKey(stash.oid), label: stash.message, stash }));

const tags = (refs: RefsView): RefRow[] =>
  refs.tags.map((tag) => ({ kind: 'tag', key: `tag ${tag.name}`, label: tag.name, tag }));

/**
 * The groups, those that are always there among them; the empty others are left out. `unborn`: the
 * branch HEAD is on before its first commit, the current row of Local.
 */
export function refGroups(
  refs: RefsView,
  pulls: Prs,
  filter: string,
  unborn: string | null = null,
): RefGroup[] {
  const wanted = filter.trim().toLocaleLowerCase();
  const all: [GroupId, RefRow[]][] = [
    ['local', locals(refs, unborn)],
    [
      'remote',
      refs.remotes.length > 0 ? remotes(refs) : [{ kind: 'addRemote', key: 'addRemote', label: '' }],
    ],
    ['prs', prs(pulls)],
    ['worktrees', worktrees(refs)],
    ['stashes', stashes(refs)],
    ['tags', tags(refs)],
  ];
  return all
    .map(([id, rows]) => ({
      id,
      rows: wanted === '' ? rows : rows.filter((r) => r.label.toLocaleLowerCase().includes(wanted)),
    }))
    .filter(({ id, rows }) => rows.length > 0 || (wanted === '' && (id === 'local' || id === 'remote')));
}

/**
 * Where what is typed stands in a row's words, as the filter finds it (`refGroups`): [start, end) of
 * its first match, none while nothing is typed or it is not there.
 */
export function hitOf(label: string, filter: string): [number, number][] {
  const wanted = filter.trim().toLocaleLowerCase();
  const at = wanted === '' ? -1 : label.toLocaleLowerCase().indexOf(wanted);
  return at < 0 ? [] : [[at, at + wanted.length]];
}

/** A part of a row's name: a remote's name before its branch's is muted, what is typed bold. */
export interface NamePart {
  readonly text: string;
  readonly muted: boolean;
  readonly hit: boolean;
}

/**
 * A row's name in parts: its first `lead` characters muted (a remote's name and its slash), what is
 * typed bold where it stands (`hit`, from `hitOf`), its first `from` characters left out (a remote's
 * branch under its remote's heading).
 */
export function nameParts(
  label: string,
  hit: readonly (readonly [number, number])[],
  lead: number,
  from = 0,
): NamePart[] {
  const end = label.length;
  const cuts = [from, lead, end, ...hit.flat()]
    .map((at) => Math.max(from, Math.min(end, at)))
    .toSorted((a, b) => a - b)
    .filter((at, i, all) => i === 0 || at !== all[i - 1]);
  const parts: NamePart[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i] ?? 0, cuts[i + 1] ?? 0];
    const muted = b <= lead;
    const lit = hit.some(([x, y]) => x <= a && b <= y);
    const last = parts.at(-1);
    if (last && last.muted === muted && last.hit === lit)
      parts[parts.length - 1] = { ...last, text: last.text + label.slice(a, b) };
    else parts.push({ text: label.slice(a, b), muted, hit: lit });
  }
  return parts;
}

/**
 * Rows that say how a group stands, not what it holds: Add a remote, the pull requests loading or not
 * read.
 */
const STATE_ROWS: ReadonlySet<RefRow['kind']> = new Set([
  'addRemote',
  'prsLoading',
  'prsFailed',
  'prsSignIn',
]);

/** How many a group holds: none where it holds only a row that says how it stands. */
export const heldOf = (group: RefGroup): number => group.rows.filter((r) => !STATE_ROWS.has(r.kind)).length;

/** The commit a row stands at. */
export function commitOf(row: RefRow): string | null {
  switch (row.kind) {
    case 'local':
    case 'remote':
      return row.branch.oid;
    case 'worktree':
      return row.worktree.oid;
    case 'tag':
      return row.tag.oid;
    default:
      return null;
  }
}

const RANK: Readonly<Record<Tip['kind'], number>> = { head: 0, local: 1, worktree: 1, remote: 2, tag: 3 };

/** The names at each commit, the one that is shown first. */
export function tipsByCommit(tips: readonly Tip[]): ReadonlyMap<string, readonly Tip[]> {
  const at = new Map<string, Tip[]>();
  for (const tip of tips) {
    const list = at.get(tip.oid);
    if (list) list.push(tip);
    else at.set(tip.oid, [tip]);
  }
  for (const list of at.values()) list.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
  return at;
}

/**
 * A pill of the graph: a branch with where it is (here, on its remote), a tag, or a detached HEAD. A
 * local branch and its remote's at the same commit are one pill; at two commits, a pill at each. A
 * branch of any other remote has a pill of its own, its name told apart only by its tooltip.
 */
export interface RefLabel {
  readonly kind: 'branch' | 'tag' | 'head';
  /** The branch's name without its remote's, the tag's, or `HEAD`. */
  readonly name: string;
  /** HEAD's branch. */
  readonly current: boolean;
  /** The branch is here (a local one). */
  readonly local: boolean;
  /** The local branch is checked out in another worktree. */
  readonly worktree: boolean;
  /** The remote whose branch stands on this pill, at most one: the local one's upstream, or its own. */
  readonly remotes: readonly string[];
  /** The names it stands for, the one a click goes to first. */
  readonly tips: readonly Tip[];
}

/** A remote branch's remote and its own name: the longest remote whose name it begins with. */
export function splitRemote(name: string, remotes: readonly string[]): { remote: string; branch: string } {
  const remote = [...remotes].filter((r) => name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
  if (remote !== undefined) return { remote, branch: name.slice(remote.length + 1) };
  const at = name.indexOf('/');
  return at < 0 ? { remote: '', branch: name } : { remote: name.slice(0, at), branch: name.slice(at + 1) };
}

/**
 * The pills of one commit's names (`tipsByCommit`), in their order: HEAD's branch first, then the
 * local ones, the remotes' alone, tags last. A local branch takes in the remote branch it follows
 * (`locals`) where that stands at this commit too; one that follows none, its namesake on origin, else
 * on the first remote that has it here.
 */
export function refLabels(
  tips: readonly Tip[],
  remotes: readonly string[],
  locals: readonly LocalRef[] = [],
): RefLabel[] {
  type Entry = { label: RefLabel; tips: Tip[]; remote: string | null };
  const out: Entry[] = [];
  const own = new Map<string, Entry>();
  const plain = (kind: RefLabel['kind'], name: string, tip: Tip, more: Partial<RefLabel> = {}): Entry => ({
    label: { kind, name, current: false, local: false, worktree: false, remotes: [], tips: [], ...more },
    tips: [tip],
    remote: null,
  });
  for (const tip of tips) {
    if (tip.kind === 'tag') out.push(plain('tag', tip.name, tip));
    else if (tip.full === 'HEAD') out.push(plain('head', 'HEAD', tip, { current: true }));
    else if (tip.kind !== 'remote') {
      const entry = plain('branch', tip.name, tip, {
        local: true,
        current: tip.kind === 'head',
        worktree: tip.kind === 'worktree',
      });
      own.set(tip.name, entry);
      out.push(entry);
    }
  }
  const theirs = tips
    .filter((tip) => tip.kind === 'remote')
    .map((tip) => ({ tip, ...splitRemote(tip.name, remotes) }))
    // Origin first: a local branch that follows none takes its namesake there.
    .sort((a, b) => Number(b.remote === 'origin') - Number(a.remote === 'origin'));
  /** The remote branch each local one follows. */
  const followed = new Map(locals.filter((b) => b.upstream && !b.gone).map((b) => [b.name, b.upstream]));
  const pairs = (entry: Entry | undefined, full: string, name: string) =>
    entry !== undefined && entry.remote === null && (followed.has(name) ? followed.get(name) === full : true);
  for (const { tip, remote, branch } of theirs) {
    const entry = own.get(branch);
    if (pairs(entry, tip.name, branch) && entry) {
      entry.tips.push(tip);
      entry.remote = remote;
    } else {
      const alone = plain('branch', branch, tip, { remotes: [remote] });
      alone.remote = remote;
      out.push(alone);
    }
  }
  const rank = (l: RefLabel) => (l.kind === 'tag' ? 4 : l.current ? 0 : l.local ? 1 : 2);
  return out
    .map(({ label, tips: at, remote }) => ({ ...label, tips: at, remotes: remote === null ? [] : [remote] }))
    .sort((a, b) => rank(a) - rank(b));
}

/** A pill's kind, by its colour: HEAD's branch, one of another worktree, a local, a remote's, a tag. */
export function pillKindOf(label: RefLabel): 'head' | 'local' | 'remote' | 'tag' | 'worktree' {
  if (label.kind !== 'branch') return label.kind;
  if (label.current) return 'head';
  if (label.worktree) return 'worktree';
  return label.local ? 'local' : 'remote';
}

/** A pill's name: a branch's own (a remote's without the remote's), a tag's, HEAD where it is detached. */
export const pillNameOf = (label: RefLabel): string => label.name;

/** The whole names a pill stands for: a remote's branch with its remote's. */
export const fullNamesOf = (label: RefLabel): string[] =>
  label.tips.map((tip) => (tip.full === 'HEAD' ? 'HEAD' : tip.name));

/** The least a row's first pill keeps, px: its mark and the first letters of its name. */
export const PILL_LEAST = 64;
/** Between the pill and the chip, px. */
const GAP = 4;
/** A count in the caption's figures ("+12"), px. */
const countWidth = (n: number) => 7 * (1 + String(n).length);

/**
 * A row's cell of names `room` px wide has room beside its first pill, which keeps `PILL_LEAST` at
 * least, for the chip that counts `more` other names.
 */
export function chipFits(room: number, more: number): boolean {
  // The chip: its count, 5 px each side and its edge.
  return more > 0 && room >= PILL_LEAST + GAP + countWidth(more) + 12;
}

/** How a branch stands with its upstream: what there is to push and to pull, and the upstream's name. */
export interface Sync {
  readonly ahead: number;
  readonly behind: number;
  readonly upstream: string;
}

/**
 * How a pill's local branch stands with its upstream, where git counted it; else, with a remote that
 * has it at the same commit, it is at one with that. Null: no upstream and none there, a remote's
 * branch alone, a tag, a detached HEAD.
 */
export function syncOf(label: RefLabel, locals: readonly LocalRef[]): Sync | null {
  if (label.kind !== 'branch' || !label.local) return null;
  const branch = locals.find((b) => b.name === label.name);
  const { ahead, behind, upstream } = branch ?? {};
  if (upstream && !branch?.gone && typeof ahead === 'number' && typeof behind === 'number')
    return { ahead, behind, upstream };
  const remote = label.remotes[0];
  return remote === undefined ? null : { ahead: 0, behind: 0, upstream: `${remote}/${label.name}` };
}

/** The row of a name in the graph. */
export function keyOfTip(tip: Tip): string | null {
  if (tip.full === 'HEAD') return null;
  if (tip.kind === 'remote') return `remote ${tip.name}`;
  if (tip.kind === 'tag') return `tag ${tip.name}`;
  return localKey(tip.name);
}

/**
 * The row of the refs a name of the graph stands for, which its menu and its double click act on;
 * null: a detached HEAD, or a name the refs do not have (any more).
 */
export function rowOfTip(tip: Tip, refs: RefsView | null): RefRow | null {
  const key = keyOfTip(tip);
  if (!refs || key === null) return null;
  if (tip.kind === 'tag') {
    const tag = refs.tags.find((t) => t.name === tip.name);
    return tag ? { kind: 'tag', key, label: tag.name, tag } : null;
  }
  if (tip.kind === 'remote') {
    for (const group of refs.remotes) {
      const branch = group.branches.find((b) => b.full === tip.full);
      if (branch) return { kind: 'remote', key, label: tip.name, remote: group.name, branch };
    }
    return null;
  }
  const branch = refs.locals.find((b) => b.name === tip.name);
  return branch ? { kind: 'local', key, label: branch.name, branch, push: toPush(branch, refs) } : null;
}

/** The worktree a branch of another worktree is checked out in. */
export function worktreeOfTip(tip: Tip, worktrees: readonly WorktreeRef[]): WorktreeRef | null {
  if (tip.kind !== 'worktree') return null;
  return worktrees.find((w) => w.branch === tip.name && !w.shown) ?? null;
}

/** What a chat in a worktree needs to be found there. */
export interface ChatIn {
  readonly session: {
    readonly id: string;
    readonly archived: boolean;
    readonly worktreeId?: string | null;
  };
  readonly projectPath: string;
}

/**
 * The chats that work in a worktree: those Monolith made it for, and those of a project that is
 * that folder. Archived ones are left out.
 */
export function chatsIn<C extends ChatIn>(worktree: WorktreeRef, chats: readonly C[]): C[] {
  const own = new Set(worktree.chats.map((c) => c.id));
  const folder = pathKey(worktree.path);
  return chats.filter(
    (c) =>
      !c.session.archived &&
      (own.has(c.session.id) ||
        (worktree.worktreeId !== null && c.session.worktreeId === worktree.worktreeId) ||
        (!c.session.worktreeId && pathKey(c.projectPath) === folder)),
  );
}
