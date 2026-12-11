<script module lang="ts">
  // Squash (SquashDialog): commits of the branch's own line made one, their messages oldest first
  // for the user to change; commits a remote has already said to be replaced there by the next push.
  // Two commits not pushed, and three of which some are pushed.
  import { defineMeta } from '@storybook/svelte-vite';
  import SquashDialog from '$lib/components/git/dialogs/SquashDialog.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, commits } from './atlas';

  const squash = (from: number, to: number) => async () => {
    const repo = await atlas('tab');
    const ids = commits(repo).slice(from, to);
    await Promise.all(ids.map((id) => repo.needCommit(id)));
    return { repo, ids };
  };

  const { Story } = defineMeta({
    title: 'App/Git/SquashDialog',
    component: SquashDialog,
    render: template,
    parameters: { mocks: 'ref', setup: squash(0, 2) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <SquashDialog open repo={loaded.repo as RepoState} commits={loaded.ids as string[]} onclose={() => {}} />
{/snippet}

<Story name="Two not pushed" />
<Story name="Some pushed" parameters={{ setup: squash(0, 4) }} />
