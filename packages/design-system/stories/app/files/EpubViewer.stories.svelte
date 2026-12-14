<script module lang="ts">
  // A book's Preview (the app's EpubViewer) in its file's tab, over the dev mocks' `previews`: its
  // chapters are drawn in a viewer frame, which needs the core's viewer origin; here it shows that state.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ViewerFrames from '$lib/components/viewers/ViewerFrames.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/EpubViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/EpubViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ViewerFrames />
{/snippet}

<Story name="Frame not available" parameters={{ setup: preview('book.epub') }} />
