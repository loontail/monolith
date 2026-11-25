// Cherry-pick, on the user's click (docs/design/redesign/git.md 2.6): a commit HEAD does not contain goes
// onto the current branch; for one it has, the user picks the branch.

import type { RepoState } from './repo.svelte';
import { gitUi } from './ui.svelte';

export async function cherryPick(repo: RepoState, commit: string, anchor: HTMLElement): Promise<void> {
  const view = await repo.needCommit(commit);
  if (view && !view.inHead) {
    await repo.act({ op: 'cherryPick', commit, onto: null });
    return;
  }
  // The menu it was chosen from goes first, and gives the focus back.
  requestAnimationFrame(() => (gitUi.onto = { repo, commit, anchor }));
}
