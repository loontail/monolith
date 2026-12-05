// Which checkout the Changes window is about, in the place it stands: inside Git the tab's (also a
// worktree only the tab shows), so the window, the commit pane and the toolbar cannot part; beside a
// chat, a file or a document the chats' pick (of a chat in a worktree that worktree, beside New chat
// the worktree its draft picked). Its head and its body read the same, so the name over the window is
// the one of the checkout under it, also while another one is read.

import { git } from '$lib/git';
import type { RepoView } from '$lib/git/api';
import { OnScreen } from '$lib/git/onScreen.svelte';
import type { PanelChat } from '$lib/git/projects.svelte';
import type { RepoState } from '$lib/git/repo.svelte';
import type { ProjectId } from '$lib/ipc/client';
import { layout } from '$lib/stores';
import type { PanelContext } from '../../shell/registry';

/** Inside Git (`tab`) or beside a chat (`panel`). */
export type ChangesWhere = 'tab' | 'panel';

export class ChangesCheckout {
  readonly #context: () => PanelContext;

  readonly where: ChangesWhere = $derived(layout.active.kind === 'git' ? 'tab' : 'panel');
  readonly projectId: ProjectId | null = $derived.by(() => this.#context().projectId);
  /** Whose checkout it is beside a chat; inside Git none, the tab's is. */
  readonly chat: PanelChat | null = $derived.by(() => {
    const context = this.#context();
    return this.where === 'tab' ? null : (context.checkout ?? context.chat);
  });
  /** The checkout asked for, as it is listed; also one that cannot be opened. */
  readonly view: RepoView | null = $derived.by(() =>
    this.projectId ? git.view(this.projectId, this.where, this.chat) : null,
  );
  /** Its state: it is read, and shows once its first reads are here. */
  readonly asked: RepoState | null = $derived.by(() =>
    this.projectId ? git.shown(this.projectId, this.where, this.chat) : null,
  );

  // The tab waits for the graph's first rows too; each place keeps what it showed apart.
  readonly #panel = new OnScreen(() => (this.where === 'panel' ? this.asked : null), 'panel');
  readonly #tab = new OnScreen(() => (this.where === 'tab' ? this.asked : null), 'tab');

  constructor(context: () => PanelContext) {
    this.#context = context;
  }

  /** The checkout on screen: the one before stays while another is read. */
  get repo(): RepoState | null {
    return this.where === 'tab' ? this.#tab.repo : this.#panel.repo;
  }

  /** The checkout on screen as it is listed: its name and kind are over it. */
  get listed(): RepoView | null {
    return this.repo?.view ?? this.view;
  }
}
