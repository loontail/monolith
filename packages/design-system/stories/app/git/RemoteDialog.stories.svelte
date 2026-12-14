<script module lang="ts">
  // The address of a remote that is there (RemoteDialog, Edit address…): Save waits for another
  // address than the one it has; what is wrong with one is said under the field (AddressField).
  // Each remote of the atlas.
  import { defineMeta } from '@storybook/svelte-vite';
  import RemoteDialog from '$lib/components/git/dialogs/RemoteDialog.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';

  const remote = (index: number) => async () => {
    const repo = await atlas('tab', false);
    const remotes = repo.detail?.remotes ?? [];
    const one = remotes[index] ?? remotes[0];
    return { repo, remote: { name: one?.name ?? 'origin', address: one?.address ?? '' } };
  };

  const { Story } = defineMeta({
    title: 'App/Git/RemoteDialog',
    component: RemoteDialog,
    render: template,
    parameters: { mocks: 'ref', setup: remote(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <RemoteDialog
    open
    repo={loaded.repo as RepoState}
    remote={loaded.remote as { name: string; address: string }}
    onclose={() => {}}
  />
{/snippet}

<Story name="origin" />
<Story name="The second remote" parameters={{ setup: remote(1) }} />
