<script module lang="ts">
  // Several commits selected in the graph, in Commit details (CommitsSummary): how many, by whom,
  // over what time, and their files together (CommitFiles) where they are one run of a branch.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitsSummary from '$lib/components/git/CommitsSummary.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits } from './atlas';
  import Sheet from './Sheet.svelte';

  const several = (from: number, to: number) => async () => {
    const repo = await atlas('tab');
    const ids = commits(repo).slice(from, to);
    repo.select({ kind: 'commits', ids, id: ids[0] ?? '', anchor: ids[0] ?? '' });
    return { repo, ids };
  };

  const { Story } = defineMeta({
    title: 'App/Git/CommitsSummary',
    component: CommitsSummary,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: several(1, 4) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <CommitsSummary projectId={ATLAS} repo={loaded.repo as RepoState} ids={loaded.ids as string[]} />
    </div>
  </Sheet>
{/snippet}

<Story name="Three in a row" />
<Story name="Two" parameters={{ setup: several(0, 2) }} />
<Story name="Many, of several branches" parameters={{ setup: several(0, 12) }} />
