<script module lang="ts">
  // One commit in Commit details (CommitDetails): its message (CommitBody), its author and when, its
  // hash, parents and names, what a merge brought in, and its files (CommitFiles). An ordinary
  // commit, a merge, the newest commit not pushed yet, an agent's merge of a branch gone since, and
  // one that is slow to read.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitDetails from '$lib/components/git/CommitDetails.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits, mergeOf } from './atlas';
  import Sheet from './Sheet.svelte';

  const at = (pick: (repo: RepoState) => string | null | undefined) => async () => {
    const repo = await atlas('tab');
    const id = pick(repo) ?? '';
    repo.show(id);
    return { repo, id };
  };

  const { Story } = defineMeta({
    title: 'App/Git/CommitDetails',
    component: CommitDetails,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: at((repo) => commits(repo)[2]) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <CommitDetails projectId={ATLAS} repo={loaded.repo as RepoState} id={loaded.id as string} />
    </div>
  </Sheet>
{/snippet}

<Story name="A commit" />
<Story name="The newest, not pushed" parameters={{ setup: at((repo) => commits(repo)[0]) }} />
<Story name="A merge" parameters={{ setup: at(mergeOf) }} />
<Story name="An agent's merge" parameters={{ mocks: 'ref,git-merge-agent', setup: at(mergeOf) }} />
<Story name="Read slowly" parameters={{ mocks: 'ref,slow', setup: at((repo) => commits(repo)[4]) }} />
