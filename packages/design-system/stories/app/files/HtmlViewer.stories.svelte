<script module lang="ts">
  // An HTML file's own Preview (the app's HtmlViewer) in its file's tab, over the dev mocks'
  // `previews`, where the browser shows no pages (`browser-off`): the static page in a viewer frame,
  // which needs the core's viewer origin; here it shows that state.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import ViewerFrames from '$lib/components/viewers/ViewerFrames.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/HtmlViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/HtmlViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <ViewerFrames />
{/snippet}

<Story name="Browser off" parameters={{ mocks: 'previews,browser-off', setup: preview('page.html') }} />
