<script module lang="ts">
  // A font's Preview (the app's FontViewer) in its file's tab, over the dev mocks' `previews`: its
  // name, its sample lines and its characters.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FontViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/FontViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Font" parameters={{ setup: preview('sans.ttf') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('sans.ttf') }} />
