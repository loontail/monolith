<script module lang="ts">
  // A video's or a tune's Preview (the app's MediaViewer) in its file's tab, over the dev mocks'
  // `previews`: the player with its floating bar, a tune with its length, and a video the player may
  // not take, which says so on the page of a file that cannot be shown.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/MediaViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/MediaViewer.svelte', '$lib/components/viewers/BarGap.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Video" parameters={{ setup: preview('intro.mp4') }} />

<Story name="Audio" parameters={{ setup: preview('theme.wav') }} />

<Story name="Cannot play" parameters={{ setup: preview('clip.mkv') }} />

<Story name="Video, narrow" args={{ width: 420 }} parameters={{ setup: preview('intro.mp4') }} />
