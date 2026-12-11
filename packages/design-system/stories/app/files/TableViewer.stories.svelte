<script module lang="ts">
  // A CSV file's Preview (the app's TableViewer) in its file's tab, over the dev mocks' `previews`:
  // its rows in the data grid, the header row fixed.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/TableViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/TableViewer.svelte', '$lib/components/viewers/DataGrid.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="CSV" parameters={{ setup: preview('files.csv') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('files.csv') }} />
