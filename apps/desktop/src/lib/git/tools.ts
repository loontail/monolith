// What each tool of a checkout would do, whether there is something for it, and why it cannot.
// The toolbar, the panel, the menus and Search ask the same.

import { i18n, type MessageKey, type Params } from '$lib/i18n/index.svelte';
import type { RefsView, RepoDetail } from './api';
import { undoWhat, undoWhy, unfinishedWhy } from './words';

const t = (key: MessageKey, params?: Params): string => i18n.t(key, params);

export interface ToolState {
  /** What it will do. */
  readonly tip: string;
  /** There is something for it to do: what `dueOf` reads. No colour says it. */
  readonly hot: boolean;
  /** Why it is off. */
  readonly why?: string;
}

export type Tool = 'undo' | 'redo' | 'fetch' | 'pull' | 'push' | 'publish' | 'branch' | 'stash' | 'pop';

export interface ToolFacts {
  readonly name: string;
  readonly detail: RepoDetail | null;
  readonly refs: RefsView | null;
  /** How Pull brings the commits together, where it is known. */
  readonly pull: 'merge' | 'rebase' | null;
}

/** What Push has to do: nothing, send commits, replace them, make the branch, or ask where. */
function pushWork(d: RepoDetail): 'none' | 'send' | 'replace' | 'create' | 'choose' {
  if (!d.push) return d.remotes.length > 1 ? 'choose' : 'none';
  if (d.push.new) return 'create';
  if (d.push.rewritten) return 'replace';
  return d.push.ahead > 0 ? 'send' : 'none';
}

function pushTip(d: RepoDetail): string {
  const to = d.push?.name ?? '';
  switch (pushWork(d)) {
    case 'choose':
      return t('git.tool.pushChoose');
    case 'create':
      return t('git.tool.pushNew', { to });
    case 'replace':
      return t('git.tool.pushReplace', { to });
    case 'send': {
      const n = d.push?.ahead ?? 0;
      return n === 1 ? t('git.tool.pushOne', { to }) : t('git.tool.pushMany', { n, to });
    }
    // Even with its target: a press asks git anyway, and the card says what it answered.
    case 'none':
      return d.push
        ? t('git.tool.pushEven', { branch: d.brief.head.label, to: d.push.name })
        : t('git.why.nothingToPush');
  }
}

function pullTip(d: RepoDetail, pull: ToolFacts['pull']): string {
  const upstream = d.upstream?.name ?? '';
  if (pull === 'rebase') return t('git.tool.pullRebase', { upstream });
  if (pull === 'merge') return t('git.tool.pullMerge', { upstream });
  return t('git.tool.pullOf', { upstream });
}

/** Undo or Redo can go: there is a step, nothing is unfinished, and the core holds nothing against it. */
export function undoable(d: RepoDetail | null, way: 'undo' | 'redo'): boolean {
  if (!d) return false;
  const [step, off] = way === 'undo' ? [d.undo, d.undoOff] : [d.redo, d.redoOff];
  return step !== null && d.op === null && off === null;
}

/** The tools of a checkout whose state is read; before that they wait. */
export function toolsOf({
  name,
  detail: d,
  refs,
  pull,
}: ToolFacts): Readonly<Record<Tool, ToolState>> | null {
  if (!d) return null;
  const { head } = d.brief;
  const unborn = head.kind === 'unborn';
  const unfinished = d.op ? unfinishedWhy(d.op) : undefined;
  const noCommits = unborn ? t('git.why.noCommits') : undefined;
  const noBranch = head.kind === 'detached' ? t('git.why.noBranch') : undefined;
  const work = pushWork(d);
  const stash = refs?.stashes[0];
  const state = (tip: string, why?: string, hot = false): ToolState => ({
    tip,
    hot: hot && why === undefined,
    ...(why === undefined ? {} : { why }),
  });
  return {
    undo: state(
      d.undo ? t('git.tool.undoOf', { what: undoWhat(d.undo) }) : '',
      undoable(d, 'undo') ? undefined : undoWhy(d.undoOff, 'undo', d.op),
    ),
    redo: state(
      d.redo ? t('git.tool.redoOf', { what: undoWhat(d.redo) }) : '',
      undoable(d, 'redo') ? undefined : undoWhy(d.redoOff, 'redo', d.op),
    ),
    fetch: state(
      d.remotes.length === 1
        ? t('git.tool.fetchOf', { remote: d.remotes[0]?.name ?? '' })
        : t('git.tool.fetchAll'),
    ),
    pull: state(
      pullTip(d, pull),
      noBranch ?? noCommits ?? (d.upstream && !d.upstream.gone ? unfinished : t('git.why.noUpstream')),
      d.brief.behind > 0 && !d.push?.rewritten,
    ),
    // Off only where git could not push: no branch, no commits, nowhere to push to, or something
    // unfinished. Nothing to send is no reason: it stays on, as Pull does with nothing to bring.
    push: state(
      pushTip(d),
      noBranch ??
        noCommits ??
        unfinished ??
        (work === 'none' && !d.push ? t('git.why.noUpstream') : undefined),
      work !== 'none',
    ),
    publish: state(t('git.tool.publishOf', { repo: name }), noBranch ?? noCommits),
    branch: state(t('git.tool.branchOf', { from: head.label }), noCommits),
    stash: state(
      t('git.tool.stashOf'),
      noCommits ?? unfinished ?? (d.brief.changed ? undefined : t('git.why.nothingToStash')),
    ),
    pop: state(
      stash ? t('git.tool.popOf', { stash: stash.message }) : t('git.tool.pop'),
      unfinished ?? (d.stashes > 0 ? undefined : t('git.why.noStash')),
    ),
  };
}

/** The one sync action that is due, and its count: the one tool of a toolbar that has its word. */
export interface Due {
  readonly tool: 'pull' | 'push' | 'publish';
  /** The commits it brings or sends; 0 where it has no count (a new branch, Publish). */
  readonly n: number;
}

/**
 * What is due: Pull while behind, also while ahead as well (git refuses the push first); else Push
 * while there is something to push; without a remote, Publish. Nothing due: null, every tool an icon.
 * While a merge, a rebase, a pick, a revert or patches are in progress nothing is: what is due then is
 * to finish it, and the commit block says how.
 */
export function dueOf(d: RepoDetail | null, tools: Readonly<Record<Tool, ToolState>> | null): Due | null {
  if (!d || !tools || d.op !== null) return null;
  if (d.remotes.length === 0) return tools.publish.why === undefined ? { tool: 'publish', n: 0 } : null;
  if (tools.pull.hot) return { tool: 'pull', n: d.brief.behind };
  if (tools.push.hot) return { tool: 'push', n: d.push && !d.push.new ? d.push.ahead : 0 };
  return null;
}
