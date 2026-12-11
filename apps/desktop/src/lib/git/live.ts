// Where an operation shows while it runs, and where it ended: on what it was started from, never only
// in a corner. A branch or a tag is its pill (`ref`), a commit its node (`commit`), the uncommitted
// changes their row's node (`work`), a stash its row's node, what reaches a remote the clouds of the
// pills that have one (`clouds`). An operation with no such place (a commit, a remote's address, a
// submodule) has none: the Git tab's card says it as before. Pure: `live.svelte.ts` keeps the state.

import type { GitOp, LocalRef } from './api';

export type Spot =
  | { readonly kind: 'ref'; readonly full: string }
  | { readonly kind: 'commit'; readonly id: string }
  | { readonly kind: 'work' }
  /** The newest stash, once it is there: what a stash made. */
  | { readonly kind: 'newStash' }
  /** The clouds of the pills of a remote's branches (null: of every remote). */
  | { readonly kind: 'clouds'; readonly remote: string | null };

/**
 * How it shows on a pill while it runs: a spinner in its check's place (`pill`), in its cloud's
 * (`cloud`: what goes to or comes from its remote), or one that goes away, paler (`leave`).
 */
export type LiveHow = 'pill' | 'cloud' | 'leave';

export interface Spots {
  /** Where it shows while it runs, and where it failed. */
  readonly at: readonly Spot[];
  /** Where it shows that it went well: often the same, a new name's pill where it made one. */
  readonly done: readonly Spot[];
  readonly how: LiveHow;
}

/** What the spots need of the checkout: HEAD's branch, or its commit while it is on none. */
export interface HeadOf {
  readonly branch: string | null;
  readonly oid: string | null;
}

const ref = (full: string): Spot => ({ kind: 'ref', full });
const local = (name: string): Spot => ref(`refs/heads/${name}`);
const tag = (name: string): Spot => ref(`refs/tags/${name}`);
const commit = (id: string): Spot => ({ kind: 'commit', id });
/** HEAD's pill, or its node while it is on no branch. */
const headOf = (head: HeadOf): Spot[] =>
  head.branch ? [local(head.branch)] : head.oid ? [commit(head.oid)] : [];
const same = (at: readonly Spot[], how: LiveHow = 'pill'): Spots => ({ at, done: at, how });
const NONE: Spots = { at: [], done: [], how: 'pill' };

/** Where an operation shows; no spots: it has no place of its own on screen. */
export function spotsOf(op: GitOp, head: HeadOf): Spots {
  switch (op.op) {
    case 'switch': {
      const to = op.to;
      if (to.kind === 'local') return same([local(to.name)]);
      // A remote's branch is checked out as a local one of its name: that pill is there once it is.
      if (to.kind === 'remote')
        return { at: [ref(`refs/remotes/${to.remote}/${to.name}`)], done: [local(to.name)], how: 'pill' };
      if (to.kind === 'tag') return same([tag(to.name)]);
      if (to.kind === 'commit') return same([commit(to.id)]);
      return NONE;
    }
    case 'branchCreate': {
      const start = op.start ?? head.oid;
      return { at: start ? [commit(start)] : [], done: [local(op.name)], how: 'pill' };
    }
    case 'branchRename':
      return { at: [local(op.from)], done: [local(op.to)], how: 'pill' };
    case 'branchDelete':
      return { at: [local(op.name)], done: [], how: 'leave' };
    case 'remoteBranchDelete':
      return { at: [ref(`refs/remotes/${op.remote}/${op.name}`)], done: [], how: 'leave' };
    case 'branchForward':
    case 'branchUpstream':
      return same([local(op.name)]);
    case 'branchPush':
    case 'branchPull':
      return same([local(op.name)], 'cloud');
    case 'tagCreate':
      return { at: [commit(op.commit)], done: [tag(op.name)], how: 'pill' };
    case 'tagDelete':
      return { at: [tag(op.name)], done: [], how: 'leave' };
    case 'remoteTagDelete':
      return { at: [tag(op.name)], done: [], how: 'pill' };
    case 'tagPush':
      return same([tag(op.name)]);
    case 'fetch':
      return same([{ kind: 'clouds', remote: op.remote ?? null }], 'cloud');
    case 'prune':
      return same([{ kind: 'clouds', remote: op.remote }], 'cloud');
    case 'pull':
    case 'push':
    case 'forcePush':
      return head.branch ? same([local(head.branch)], 'cloud') : NONE;
    // What is merged or rebased into is HEAD's branch.
    case 'merge':
    case 'rebase':
    case 'squash':
      return same(headOf(head));
    case 'cherryPick':
      return { at: [commit(op.commit)], done: op.onto ? [local(op.onto)] : headOf(head), how: 'pill' };
    case 'revert':
      return { at: [commit(op.commit)], done: headOf(head), how: 'pill' };
    case 'cherryPickMany':
    case 'revertMany':
      return { at: op.commits.map(commit), done: headOf(head), how: 'pill' };
    case 'reset':
      return same([commit(op.commit)]);
    case 'stashPush':
      return { at: [{ kind: 'work' }], done: [{ kind: 'newStash' }], how: 'pill' };
    case 'stashPop':
    case 'stashApply':
      return { at: [commit(op.oid)], done: [{ kind: 'work' }], how: 'pill' };
    case 'stashBranch':
      return { at: [commit(op.oid)], done: [local(op.name)], how: 'pill' };
    case 'stashDrop':
      return { at: [commit(op.oid)], done: [], how: 'leave' };
    default:
      return NONE;
  }
}

/** A pill's names (`refs/heads/main`, `refs/remotes/origin/main`) are among the spots. */
export function onRefs(spots: readonly Spot[], fulls: readonly string[]): boolean {
  return spots.some((spot) => spot.kind === 'ref' && fulls.includes(spot.full));
}

/** A pill whose branch is on a remote spins its cloud for what reads or writes that remote. */
export function onClouds(spots: readonly Spot[], remotes: readonly string[]): boolean {
  return spots.some(
    (spot) =>
      spot.kind === 'clouds' && remotes.length > 0 && (spot.remote === null || remotes.includes(spot.remote)),
  );
}

// ---- How far, as one figure ----

/**
 * The parts git goes through, as shares of the whole: each phase's percent fills its part. Git prints
 * a percent for each phase from 0 again; the pill shows how far the whole is, which only grows.
 */
const RECEIVE: Readonly<Record<string, readonly [number, number]>> = {
  'Enumerating objects': [0, 2],
  'Counting objects': [2, 5],
  'Compressing objects': [5, 10],
  'Receiving objects': [10, 80],
  'Resolving deltas': [80, 95],
  'Updating files': [95, 100],
};
const SEND: Readonly<Record<string, readonly [number, number]>> = {
  'Enumerating objects': [0, 2],
  'Counting objects': [2, 5],
  'Compressing objects': [5, 20],
  'Writing objects': [20, 90],
  'Resolving deltas': [90, 100],
};

const SENDS: readonly GitOp['op'][] = ['push', 'forcePush', 'branchPush', 'tagPush', 'remoteCreate'];
const RECEIVES: readonly GitOp['op'][] = [
  'fetch',
  'pull',
  'branchPull',
  'prune',
  'download',
  'submoduleUpdate',
];

/**
 * How far the whole operation is, percent, from its phase and that phase's percent; what neither
 * sends nor receives (a switch's "Updating files", a rebase's steps) has one phase, the whole.
 */
export function overall(op: GitOp, phase: string | null, percent: number | null): number | null {
  if (percent === null) return null;
  const parts = SENDS.includes(op.op) ? SEND : RECEIVES.includes(op.op) ? RECEIVE : null;
  const part = phase === null || parts === null ? undefined : parts[phase];
  if (!part) return Math.max(0, Math.min(100, percent));
  const [from, to] = part;
  return from + ((to - from) * Math.max(0, Math.min(100, percent))) / 100;
}

// ---- What a fetch brought ----

/** How many commits more each local branch is behind its upstream than it was before. */
export function behindMore(
  before: readonly LocalRef[],
  now: readonly LocalRef[],
): ReadonlyMap<string, number> {
  const was = new Map(before.map((b) => [b.name, b.behind ?? 0]));
  const out = new Map<string, number>();
  for (const b of now) {
    const more = (b.behind ?? 0) - (was.get(b.name) ?? 0);
    if (was.has(b.name) && more > 0) out.set(b.name, more);
  }
  return out;
}
