<script module lang="ts">
  // The Files panel (the app's FilesPanel): the project's tree under its find field, over the dev
  // mocks of the approved picture (the project atlas), in a column as wide as the right panel.
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FilesPanel',
    component: FilesPanel,
    parameters: { frame: 'bare', mocks: 'ref' },
  });
</script>

<Story name="A project's tree">
  {#snippet template()}
    <div class="flex h-screen surface-window p-2">
      <div class="relative flex w-pane min-h-0 flex-col overflow-hidden surface-sheet" data-island data-pane>
        <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
      </div>
    </div>
  {/snippet}
</Story>
