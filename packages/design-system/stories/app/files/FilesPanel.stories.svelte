<script module lang="ts">
  // The Files panel (the app's FilesPanel): the project's tree under its find field, over the dev
  // mocks of the approved picture (the project atlas), in a column as wide as the right panel; an
  // empty project, a tree that could not be read, a narrow column, and macOS. Its tree, its find
  // and its lists have stories of their own (FileTree, FindField, FindResults, ResultList).
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { pause } from './play';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FilesPanel',
    component: FilesPanel,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref' },
  });
</script>

{#snippet template(args: { width?: number })}
  <Pane width={args.width}>
    <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
  </Pane>
{/snippet}

<Story name="A project's tree" />

<Story name="An empty project" parameters={{ mocks: 'ref,files-empty' }} play={() => pause(900)} />

<Story name="Could not be read" parameters={{ mocks: 'ref,files-fail' }} play={() => pause(900)} />

<Story name="Narrow" args={{ width: 220 }} />

<Story name="macOS" globals={{ os: 'macos' }} parameters={{ mocks: 'ref,os-mac' }} />
