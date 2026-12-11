<script module lang="ts">
  // A picture's Preview (the app's ImageViewer) in its file's tab, over the dev mocks' `previews`:
  // a PNG, an SVG (drawn as <img>, never inline) and a TIFF the core turns into a picture, with the
  // floating bar of its zoom; in a narrow tab too.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ImageViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/ImageViewer.svelte', '$lib/components/viewers/ViewerBar.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="PNG" parameters={{ setup: preview('chart.png') }} />

<Story name="SVG" parameters={{ setup: preview('logo.svg') }} />

<Story name="TIFF" parameters={{ setup: preview('scan.tiff') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('chart.png') }} />
