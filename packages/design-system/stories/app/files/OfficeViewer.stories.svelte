<script module lang="ts">
  // An old Office file's Preview (the app's OfficeViewer) in its file's tab, over the dev mocks'
  // `previews`: what it says of a format it does not read.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/OfficeViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/OfficeViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Old document" parameters={{ setup: preview('old.doc') }} />
