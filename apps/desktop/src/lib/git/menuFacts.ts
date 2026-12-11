// What the menus of a commit and of a name at it decide by, as it is known the moment they open: the
// commit as it was read, else the graph's rows. Nothing waits for a read, so no row of an open menu
// changes under the pointer; what is not known leaves its row on.

import { untrack } from 'svelte';
import type { RemoteView, Tip } from './api';
import { reaches } from './graph/reach';
import type { RepoState } from './repo.svelte';
import { commitUrl } from './urls';
import { hostName } from './words';

export interface CommitFacts {
  /** HEAD contains it; null: not known. */
  readonly inHead: boolean | null;
  /** A remote branch contains it; null: not known. */
  readonly pushed: boolean | null;
  /** Its page on the host of the remote HEAD's branch follows (else of the first that has one). */
  readonly page: { readonly url: string; readonly host: string; readonly remote: string } | null;
}

/** The remotes, the one HEAD's branch follows first. */
function remotesOf(repo: RepoState): RemoteView[] {
  const upstream = repo.detail?.upstream?.remote;
  const remotes = repo.detail?.remotes ?? [];
  return [...remotes.filter((r) => r.name === upstream), ...remotes.filter((r) => r.name !== upstream)];
}

/** Read once, untracked: a menu calls it when it opens. */
export function commitFacts(repo: RepoState, id: string): CommitFacts {
  return untrack(() => {
    const view = repo.commitOf(id)?.view ?? null;
    const head = repo.detail?.brief.head.oid ?? null;
    const tips = repo.refs?.remotes.flatMap((r) => r.branches.map((b) => b.oid)) ?? null;
    const inHead = view ? view.inHead : head === null ? false : reaches(repo.graph, head, id);
    const pushed = view ? view.pushed : tips === null ? null : reaches(repo.graph, tips, id);
    let page: CommitFacts['page'] = null;
    for (const remote of remotesOf(repo)) {
      const url = commitUrl(remote, id);
      if (url) {
        page = { url, host: hostName(remote), remote: remote.name };
        break;
      }
    }
    return { inHead, pushed, page };
  });
}

/**
 * A name at the commit HEAD's branch can be rebased onto (git's rebase goes onto a name): a local
 * branch first, then a remote one, then a tag; never HEAD's own.
 */
export function nameAt(repo: RepoState, id: string): Tip | null {
  return untrack(() => {
    const at = (repo.refs?.tips ?? []).filter((tip) => tip.oid === id && tip.kind !== 'head');
    const order: readonly Tip['kind'][] = ['local', 'worktree', 'remote', 'tag'];
    for (const kind of order) {
      const tip = at.find((t) => t.kind === kind);
      if (tip) return tip;
    }
    return null;
  });
}
