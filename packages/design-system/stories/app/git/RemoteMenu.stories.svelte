<script module lang="ts">
  // The menu of the remotes (RemoteMenu), as a right click on Remote's heading in the refs opens it:
  // each remote with its address and its ways (Fetch, Edit the address, Rename, Remove), and Add a
  // remote. One remote, two, and none.
  import { defineMeta } from '@storybook/svelte-vite';
  import RemoteMenu from '$lib/components/git/RemoteMenu.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/RemoteMenu',
    component: RemoteMenu,
    render: template,
    parameters: { mocks: 'ref', setup: async () => ({ repo: await atlas('tab', false) }) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[360px]">
    <OpenMenu label="Remotes"><RemoteMenu repo={loaded.repo as RepoState} /></OpenMenu>
  </div>
{/snippet}

<Story name="The atlas' remotes" />
<Story name="No remote" parameters={{ mocks: 'ref,git-local' }} />
