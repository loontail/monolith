// What is open in the Git views besides their content: the branch menu, the refs (Filters), the New
// branch popover, and which box was asked to take the focus. One of each, wherever the click was.

import { settings } from '$lib/stores';
import type { RepoState } from './repo.svelte';

export interface NewBranch {
  readonly repo: RepoState;
  /** The commit it starts at; null: HEAD. */
  readonly start: string | null;
  /** What that is called. */
  readonly from: string;
  readonly anchor: HTMLElement;
  readonly align: 'start' | 'center';
}

/**
 * The row a menu was opened on, where a popover its choice opens hangs (`data-ref-row`,
 * `data-git-row`); without it the Branch tool, where that is in the head's ⋯ that ⋯ (the branch
 * menu's rows are no rows of the refs, and the refs' popover may be closed), and where a file stands
 * in the graph's place, with no head of tools, that file's head.
 */
export function rowAnchor(attribute: 'refRow' | 'gitRow', value: string): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>(
    '[data-ref-row], [data-git-row], [data-git-tool="branch"], [data-git-toolbar] [data-git-tool="more"], [data-git-graph-island] [data-pane-head]',
  );
  const seen = [...all].filter((el) => !el.closest('[inert]'));
  return (
    seen.find((el) => el.dataset[attribute] === value) ??
    seen.find((el) => el.dataset.gitTool === 'branch') ??
    seen.find((el) => el.dataset.gitTool === 'more') ??
    seen.find((el) => el.dataset.paneHead !== undefined) ??
    null
  );
}

/** The branch a commit is picked onto. */
export interface PickOnto {
  readonly repo: RepoState;
  readonly commit: string;
  readonly anchor: HTMLElement;
}

export class GitUi {
  /** The checkout whose branch menu is open in the Git tab. */
  branches = $state<string | null>(null);
  /** The checkout whose refs (the head's Filters) are open in the Git tab. */
  refs = $state<string | null>(null);
  newBranch = $state.raw<NewBranch | null>(null);
  onto = $state.raw<PickOnto | null>(null);
  /** The checkout whose message box takes the focus as soon as it is there. */
  message = $state<string | null>(null);
  /** How Pull brings the commits together (Settings, General); not known before the settings are. */
  get pull(): 'merge' | 'rebase' | null {
    return settings.known ? settings.get('git.pull') : null;
  }
  /** Diffs of the Git tab show the two sides beside each other (kept in `GitStorage`). */
  split = $state(false);
  /** The files of a commit show as a tree of their folders (kept in `GitStorage`). */
  filesTree = $state(false);
  /** The checkout a click just opened the Git tab at, a commit or a file in it; not for the view. */
  aimed: string | null = null;

  /** The New branch popover at a control; a second press closes it. */
  toggleNewBranch(request: NewBranch): void {
    const open = this.newBranch?.anchor !== request.anchor;
    this.newBranch = null;
    // The menu it was chosen from goes first, and gives the focus back.
    if (open) requestAnimationFrame(() => (this.newBranch = request));
  }
}

export const gitUi = new GitUi();
