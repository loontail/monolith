<script module lang="ts">
  // The files a project's new worktrees copy (the app's CopyFilesDialog): the patterns of its
  // .worktreeinclude, one per line. Over the dev mocks of the approved picture: as read, none, and a
  // file changed outside after it was read (Save says so).
  import { defineMeta } from '@storybook/svelte-vite';
  import CopyFilesDialog from '$lib/components/settings/projects/CopyFilesDialog.svelte';
  import { worktreeSetup } from '$lib/stores';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/CopyFilesDialog',
    component: CopyFilesDialog,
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
  {@const known = worktreeSetup.of('atlas')}
  {#if known}
    <CopyFilesDialog
      open
      projectId="atlas"
      patterns={known.patterns}
      version={known.version}
      onclose={() => {}}
    />
  {/if}
{/snippet}

<Story name="Patterns" template={dialog} />
<Story name="None" parameters={{ mocks: 'ref,worktree-setup-none' }} template={dialog} />
<Story
  name="Changed outside"
  parameters={{ mocks: 'ref,worktree-setup-changed' }}
  play={pressOn('[role="dialog"] button[type="submit"]')}
  template={dialog}
/>
