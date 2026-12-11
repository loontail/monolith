<script module lang="ts">
  // The remote's branch a local branch follows (UpstreamDialog): the remotes' branches by remote in a
  // card, found by what is typed, the one it follows now marked; a pick sets it, so the foot has only
  // Cancel. A branch that follows one, one that follows none, and hundreds of remote branches.
  import { defineMeta } from '@storybook/svelte-vite';
  import UpstreamDialog from '$lib/components/git/dialogs/UpstreamDialog.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';

  const branch = (name: string, current: string | null) => async () => ({
    repo: await atlas('tab', false),
    name,
    current,
  });

  const { Story } = defineMeta({
    title: 'App/Git/UpstreamDialog',
    component: UpstreamDialog,
    render: template,
    parameters: { mocks: 'ref', setup: branch('main', 'origin/main') },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <UpstreamDialog
    open
    repo={loaded.repo as RepoState}
    name={loaded.name as string}
    current={loaded.current as string | null}
    onclose={() => {}}
  />
{/snippet}

<Story name="Follows origin/main" />
<Story name="Follows none" parameters={{ setup: branch('task/portability', null) }} />
<Story name="Hundreds of remote branches" parameters={{ mocks: 'ref,git-refs-many' }} />
