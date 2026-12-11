<script module lang="ts">
  // A log's Preview (the app's LinesViewer) in its file's tab, over the dev mocks' `previews`: its
  // lines read a page at a time, with the floating bar's find and Wrap.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/LinesViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/LinesViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Log" parameters={{ setup: preview('server.log') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('server.log') }} />
