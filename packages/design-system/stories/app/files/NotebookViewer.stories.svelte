<script module lang="ts">
  // A Jupyter notebook's Preview (the app's NotebookViewer) in its file's tab, over the dev mocks'
  // `previews`: its cells, and their outputs (NotebookOutputs).
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ViewerFrames from '$lib/components/viewers/ViewerFrames.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/NotebookViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: [
        '$lib/components/viewers/NotebookViewer.svelte',
        '$lib/components/viewers/NotebookOutputs.svelte',
      ],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ViewerFrames />
{/snippet}

<Story name="Notebook" parameters={{ setup: preview('weekly.ipynb') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('weekly.ipynb') }} />
