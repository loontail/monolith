<script module lang="ts">
  // A Word or PowerPoint file's Preview (the app's DocumentViewer) in its file's tab, over the dev
  // mocks' `previews`: the document's blocks (DocBlocks, its pictures DocImage) with the floating bar,
  // and a deck as its slides.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/DocumentViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: [
        '$lib/components/viewers/DocumentViewer.svelte',
        '$lib/components/viewers/DocBlocks.svelte',
        '$lib/components/viewers/DocImage.svelte',
      ],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Document" parameters={{ setup: preview('plan.docx') }} />

<Story name="Slides" parameters={{ setup: preview('review.pptx') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('plan.docx') }} />
