<script module lang="ts">
  // What keeps the app from working and needs the user now (the app's ProblemStrip): an island over
  // the row of islands, a strip per problem with its one action (ProblemAction), on the frame. The
  // actions alone too, as the strip and Settings › About have them.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProblemAction from '$lib/components/shell/ProblemAction.svelte';
  import ProblemStrip from '$lib/components/shell/ProblemStrip.svelte';

  const { Story } = defineMeta({
    title: 'App/Shell/ProblemStrip',
    component: ProblemStrip,
    parameters: { frame: 'frame' },
  });

  const ACTIONS = ['logs', 'again', 'save'] as const;
</script>

{#snippet strip()}
  <div class="w-[900px]"><ProblemStrip /></div>
{/snippet}

<Story
  name="The database could not be opened"
  parameters={{ mocks: 'ref,storage-failed' }}
  template={strip}
/>

<Story name="Every problem the core can name" parameters={{ mocks: 'ref,problems' }} template={strip} />

<Story name="Narrow" parameters={{ mocks: 'ref,storage-failed' }}>
  {#snippet template()}
    <div class="w-[420px]"><ProblemStrip /></div>
  {/snippet}
</Story>

<Story name="The actions" parameters={{ frame: 'island', mocks: 'ref' }}>
  {#snippet template()}
    <div class="grid grid-cols-[auto_auto_auto] items-center justify-start gap-3">
      {#each ACTIONS as action (action)}
        <ProblemAction {action} size="strip" variant="quiet" />
      {/each}
      {#each ACTIONS as action (action)}
        <ProblemAction {action} size="sm" variant="ghost" />
      {/each}
    </div>
  {/snippet}
</Story>
