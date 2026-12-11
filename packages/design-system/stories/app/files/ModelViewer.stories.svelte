<script module lang="ts">
  // A 3D model's Preview (the app's ModelViewer) in its file's tab, over the dev mocks' `previews`.
  // The model is drawn in a viewer frame, which needs the core's viewer origin: here it shows that
  // state. ViewCube, the cube that turns the view, has its own story.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ViewerFrames from '$lib/components/viewers/ViewerFrames.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ModelViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/ModelViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ViewerFrames />
{/snippet}

<Story name="Frame not available" parameters={{ setup: preview('bracket.stl') }} />
