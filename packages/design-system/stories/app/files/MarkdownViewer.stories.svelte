<script module lang="ts">
  // A Markdown file's Preview (the app's MarkdownViewer) in its file's tab, over the dev mocks'
  // `previews`: headings, lists, code and tables as the chat draws them; in a narrow tab too.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/MarkdownViewer',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/MarkdownViewer.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Guide" parameters={{ setup: preview('guide.md') }} />

<Story name="Narrow" args={{ width: 420 }} parameters={{ setup: preview('guide.md') }} />
