// The graph tells its pills and nodes which checkout they belong to, so that each shows what runs,
// failed or went well on it (`repo.live`); elsewhere (a commit's details) they show none of it.

import { getContext, setContext } from 'svelte';
import type { RepoState } from '$lib/git/repo.svelte';

export interface GraphLive {
  readonly projectId: string;
  readonly repo: RepoState;
}

const KEY = Symbol('git-live');

export function setGraphLive(get: () => GraphLive): void {
  setContext(KEY, get);
}

export function graphLive(): (() => GraphLive) | undefined {
  return getContext<(() => GraphLive) | undefined>(KEY);
}
