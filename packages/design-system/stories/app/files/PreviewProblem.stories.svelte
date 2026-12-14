<script module lang="ts">
  // Why a viewer shows nothing of a file it reads (the app's PreviewProblem) in its file's tab, over
  // the dev mocks' `previews`: a document locked with a password, with Show in Explorer (Finder on macOS).
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/PreviewProblem',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'previews',
      covers: ['$lib/components/viewers/PreviewProblem.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Locked document" parameters={{ setup: preview('locked.docx') }} />

<Story
  name="Locked document, macOS"
  globals={{ os: 'macos' }}
  parameters={{ mocks: 'previews,os-mac', setup: preview('locked.docx') }}
/>
