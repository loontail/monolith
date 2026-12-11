<script module lang="ts">
  // The menu of a commit (CommitMenu), as a right click on its row or the ⋯ of Commit details opens
  // it: check it out, a worktree from it; what it does for HEAD's branch (CommitActs: a branch here,
  // Cherry-pick, Rebase onto it, Reset to it and its kinds, Revert), each off with its reason where it
  // cannot apply; copying it, its page on the host; a tag here. HEAD's commit, an older one, a merge,
  // one not pushed, and in the middle of a merge.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitMenu from '$lib/components/git/CommitMenu.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits, mergeOf } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const at = (pick: (repo: RepoState) => string | null | undefined) => async () => {
    const repo = await atlas('tab');
    const id = pick(repo) ?? '';
    await repo.needCommit(id);
    return { repo, id };
  };

  const { Story } = defineMeta({
    title: 'App/Git/CommitMenu',
    component: CommitMenu,
    render: template,
    parameters: {
      mocks: 'ref',
      setup: at((repo) => commits(repo)[4]),
      covers: ['$lib/components/git/CommitActs.svelte'],
    },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[640px]">
    <OpenMenu label={`Commit ${(loaded.id as string).slice(0, 7)}`}>
      <CommitMenu projectId={ATLAS} repo={loaded.repo as RepoState} id={loaded.id as string} />
    </OpenMenu>
  </div>
{/snippet}

<Story name="An older commit" />
<Story name="HEAD's, not pushed" parameters={{ setup: at((repo) => commits(repo)[0]) }} />
<Story name="A merge" parameters={{ setup: at(mergeOf) }} />
<Story name="In the middle of a merge" parameters={{ mocks: 'ref,git-conflict' }} />
<Story name="A detached HEAD" parameters={{ mocks: 'ref,git-detached' }} />
