<script module lang="ts">
  // The menu of the uncommitted changes (WorkMenu), as a right click on their row of the graph or the
  // Changes panel's ⋯ opens it: Stash, Stage all, Unstage all, Discard all, each off with its reason
  // where there is nothing for it.
  import { defineMeta } from '@storybook/svelte-vite';
  import WorkMenu from '$lib/components/git/WorkMenu.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/WorkMenu',
    component: WorkMenu,
    render: template,
    parameters: { mocks: 'ref', setup: async () => ({ repo: await atlas('tab', false) }) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[300px]">
    <OpenMenu label="Uncommitted changes"><WorkMenu repo={loaded.repo as RepoState} /></OpenMenu>
  </div>
{/snippet}

<Story name="Changes, some staged" />
<Story name="Everything staged" parameters={{ mocks: 'ref,git-staged' }} />
<Story name="Nothing to commit" parameters={{ mocks: 'ref,git-clean' }} />
