<script module lang="ts">
  // The command a project's new worktrees run with their first chat (the app's RunDialog). Over the
  // dev mocks of the approved picture: a command, and none.
  import { defineMeta } from '@storybook/svelte-vite';
  import RunDialog from '$lib/components/settings/projects/RunDialog.svelte';
  import { worktreeSetup } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/RunDialog',
    component: RunDialog,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => {
        await worktreeSetup.load('atlas');
        return {};
      },
    },
  });
</script>

{#snippet dialog()}
  <RunDialog open projectId="atlas" run={worktreeSetup.of('atlas')?.run ?? null} onclose={() => {}} />
{/snippet}

<Story name="A command" template={dialog} />
<Story name="None" parameters={{ mocks: 'ref,worktree-setup-none' }} template={dialog} />
