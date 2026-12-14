<script module lang="ts">
  // Bytes' Preview (the app's HexViewer) in its file's tab, over the dev mocks' `previews`: offsets,
  // bytes and their characters, with the inspector of the byte picked.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/HexViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/HexViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Bytes" parameters={{ setup: preview('tool.bin') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('tool.bin') }} />
