<script module lang="ts">
  // A JSON or YAML file's Preview (the app's JsonViewer) in its file's tab, over the dev mocks'
  // `previews`: the tree of its values with the floating bar's filter and folds.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/JsonViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/JsonViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="JSON" parameters={{ setup: preview('package.json') }} />

<Story name="YAML" parameters={{ setup: preview('ci.yaml') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('package.json') }} />
