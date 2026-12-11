<script module lang="ts">
  // A spreadsheet's or a database's Preview (the app's DataViewer) in its file's tab, over the dev
  // mocks' `previews`: the table picked in TablePicker, its rows in the data grid; a workbook, two
  // SQLite databases and a Parquet file.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/DataViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/DataViewer.svelte', '$lib/components/viewers/TablePicker.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Workbook" parameters={{ setup: preview('budget.xlsx') }} />

<Story name="SQLite" parameters={{ setup: preview('people.sqlite') }} />

<Story name="SQLite, many tables" parameters={{ setup: preview('billing.sqlite') }} />

<Story name="Parquet" parameters={{ setup: preview('events.parquet') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('budget.xlsx') }} />
