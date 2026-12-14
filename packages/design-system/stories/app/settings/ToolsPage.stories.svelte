<script module lang="ts">
  // Settings > Tools (the app's ToolsPage): an account's MCP servers, skills, plugins and hooks, each
  // a row with its switch and its menu (the app's ToolRow), the problems of its settings files, and
  // Add. Over the dev mocks of the approved picture: every state of its rows the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import ToolsPage from '$lib/components/settings/tools/ToolsPage.svelte';
  import Pane from './Pane.svelte';
  import { tools } from '$lib/stores';
  import { CLICK, pressOn } from './press';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ToolsPage',
    component: ToolsPage,
    parameters: { frame: 'frame', mocks: 'ref' },
  });
</script>

{#snippet page()}<Pane><ToolsPage /></Pane>{/snippet}

<Story name="Tools" template={page} />
<Story name="Narrow window" asChild><Pane narrow><ToolsPage /></Pane></Story>
<Story name="Nothing yet" parameters={{ mocks: 'ref,tools-none' }} template={page} />
<Story name="Servers not checked yet" parameters={{ mocks: 'ref,stools-unchecked' }} template={page} />
<Story name="A settings file is not valid" parameters={{ mocks: 'ref,stools-problem' }} template={page} />
<Story name="Read for a while" parameters={{ mocks: 'ref,stools-slow' }} template={page} />
<Story name="Not read" parameters={{ mocks: 'ref,stools-refused' }} template={page} />
<Story name="Locked by the organization" parameters={{ mocks: 'ref,stools-locked' }} template={page} />
<Story
  name="A switch that cannot be turned"
  parameters={{
    mocks: 'ref,stools-set-fails',
    setup: async () => {
      await opened();
      await tools.set(rowOf('skill:pdf'), false, CLICK);
      return {};
    },
  }}
  template={page}
/>
<Story name="The account menu open" play={pressOn('[data-account-select]')} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
