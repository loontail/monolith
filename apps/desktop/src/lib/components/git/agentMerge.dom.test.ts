// An agent's merge in the commit pane: "Merge branch 'x': what it brought". Its title is what it
// brought, its Merged fact says which branch it took in and where, faint where no branch has that
// name now. A file of its own: the world of the mocks has the merge so written only with its flag.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS } from '$lib/dev/mocks/reference';
import { git } from '$lib/git';
import type { RepoState } from '$lib/git/repo.svelte';
import { $, all, cleanup, settle, show } from '@monolith/design-system/dom';
import DetailsOf from './CommitDetails.svelte';

const CommitDetails = DetailsOf as unknown as Component<Record<string, unknown>>;
const SUBJECT =
  "Merge branch 'worktree-agent-5f3c9e21b7d04a86': Usage ring popover, tokens by model, a reset timer in the side bar and the Context panel’s Usage page";

let repo: RepoState;
let stop: () => void = () => {};
const words = (selector: string) => $(selector).textContent?.replace(/\s+/gu, ' ').trim();

beforeEach(async () => {
  await installDevMocks('ref,git-merge-agent');
  await git.ensure(ATLAS);
  const view = git.project(ATLAS).repos.find((r) => r.name === 'atlas');
  const found = view ? git.repo(view.id) : undefined;
  if (!found) throw new Error('no atlas');
  repo = found;
  stop = repo.look('tab');
  await repo.refresh();
  await repo.needRefs();
  await vi.waitFor(() => expect(repo.graph.commits.some((c) => c.subject === SUBJECT)).toBe(true));
});
afterEach(async () => {
  stop();
  await cleanup();
});

describe('an agent’s merge', () => {
  it('has what it brought as its title, the branch over it, and says no branch has that name now', async () => {
    const id = repo.graph.commits.find((c) => c.subject === SUBJECT)?.id ?? '';
    show(CommitDetails, { projectId: ATLAS, repo, id });
    await repo.needCommit(id);
    await settle();
    expect(words('[data-git-details] h2')).toBe(
      'Usage ring popover, tokens by model, a reset timer in the side bar and the Context panel’s Usage page',
    );
    expect($('[data-git-merge] [data-git-merge-branch]').dataset.gitMergeBranch).toBe(
      'worktree-agent-5f3c9e21b7d04a86',
    );
    // Faint, its tooltip says why; where it went has its branch.
    const from = $('[data-git-no-branch]');
    expect(from.dataset.gitMergeBranch).toBe('worktree-agent-5f3c9e21b7d04a86');
    expect(from.className).toContain('text-faint');
    expect(from.getAttribute('data-tip')).toBe(
      'worktree-agent-5f3c9e21b7d04a86\nNo branch has this name here now: it was deleted, or never fetched',
    );
    expect(all('[data-git-no-branch]')).toHaveLength(1);
    expect(words('[data-git-fact="merged"]')).toMatch(/^worktree-agent-5f3c9e21b7d04a86 into \S+/u);
    expect(words('[data-git-files] > div:first-child')).toContain('Files 14 · +400 −256');
  });
});
