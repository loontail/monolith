<script module lang="ts">
  // A PDF's Preview (the app's PdfViewer) in its file's tab, over the dev mocks' `previews`. The pages
  // are drawn in a viewer frame (ViewerFrame, ViewerFrames), which needs the core's viewer origin: here
  // it shows that state, as the mocks have it.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ViewerFrames from '$lib/components/viewers/ViewerFrames.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/PdfViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: [
        '$lib/components/viewers/PdfViewer.svelte',
        '$lib/components/viewers/ViewerFrame.svelte',
        '$lib/components/viewers/ViewerNote.svelte',
        '$lib/components/viewers/BarValue.svelte',
      ],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ViewerFrames />
{/snippet}

<Story name="Frame not available" parameters={{ setup: preview('spec.pdf') }} />
