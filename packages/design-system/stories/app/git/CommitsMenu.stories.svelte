<script module lang="ts">
  // The menu of several commits selected in the graph (CommitsMenu): what applies to all of them
  // (Squash where they are one run of HEAD's branch, Cherry-pick, Revert, copying their hashes),
  // each off with its reason where it cannot. A run of HEAD's branch, and commits of several.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitsMenu from '$lib/components/git/CommitsMenu.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, commits } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const several = (from: number, to: number) => async () => {
    const repo = await atlas('tab');
    const ids = commits(repo).slice(from, to);
    repo.select({ kind: 'commits', ids, id: ids[0] ?? '', anchor: ids[0] ?? '' });
    return { repo, ids };
  };

  const { Story } = defineMeta({
    title: 'App/Git/CommitsMenu',
    component: CommitsMenu,
    render: template,
    parameters: { mocks: 'ref', setup: several(0, 2) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const ids = loaded.ids as string[]}
  <div class="h-[360px]">
    <OpenMenu label={`${ids.length} commits`}>
      <CommitsMenu repo={loaded.repo as RepoState} {ids} />
    </OpenMenu>
  </div>
{/snippet}

<Story name="Two of HEAD's branch" />
<Story name="Of several branches" parameters={{ setup: several(2, 8) }} />
