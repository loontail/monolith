<script module lang="ts">
  // A file no viewer reads (the app's ExternalViewer, on the page of a file that cannot be shown,
  // CannotShow) in its file's tab, over the dev mocks' `previews`: a CAD model, a FreeCAD file (a ZIP
  // inside) and bytes of no known kind; the last action is Show in Explorer, Show in Finder on macOS.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ExternalViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/ExternalViewer.svelte', '$lib/components/viewers/CannotShow.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="CAD model" parameters={{ setup: preview('part.step') }} />

<Story name="FreeCAD model" parameters={{ setup: preview('bracket.FCStd') }} />

<Story name="Unknown bytes" parameters={{ setup: preview('capture.dat') }} />

<Story
  name="CAD model, macOS"
  globals={{ os: 'macos' }}
  parameters={{ mocks: 'previews,os-mac', setup: preview('part.step') }}
/>

<Story name="Narrow" args={{ width: 360 }} parameters={{ setup: preview('capture.dat') }} />
