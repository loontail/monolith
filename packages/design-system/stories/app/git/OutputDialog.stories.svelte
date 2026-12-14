<script module lang="ts">
  // What an operation printed (OutputDialog), as Show output of a failure opens it: git's own lines,
  // a hook's that stopped it said as such. A hook that stopped Fetch, and Fetch refused for being
  // behind.
  import { defineMeta } from '@storybook/svelte-vite';
  import OutputDialog from '$lib/components/git/dialogs/OutputDialog.svelte';
  import type { GitOp } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, until } from './atlas';

  const { Story } = defineMeta({
    title: 'App/Git/OutputDialog',
    component: OutputDialog,
    render: template,
    parameters: {
      mocks: 'ref,git-error:hookFailed',
      setup: async () => {
        const repo = await atlas('tab', false);
        repo.fetch();
        await until(() => repo.failure !== null, 4000);
        return {
          repo,
          op: repo.failure?.failure.op ?? 0,
          of: repo.failure?.op ?? { op: 'fetch', remote: null },
        };
      },
    },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <OutputDialog
    open
    repo={loaded.repo as RepoState}
    op={loaded.op as number}
    of={loaded.of as GitOp}
    hook={(parameters.mocks as string).includes('hookFailed')}
    onclose={() => {}}
  />
{/snippet}

<Story name="A hook stopped it" />
<Story name="Behind" parameters={{ mocks: 'ref,git-error:behind' }} />
