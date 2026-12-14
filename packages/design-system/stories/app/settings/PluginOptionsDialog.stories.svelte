<script module lang="ts">
  // A plugin's options (the app's PluginOptionsDialog), from its row's menu in Settings > Tools: each
  // option as a field, a secret one empty with what an empty one keeps. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import PluginOptionsDialog from '$lib/components/settings/tools/PluginOptionsDialog.svelte';
  import { tools } from '$lib/stores';
  import { opened, rowOf } from './tools';
  import { CLICK } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/PluginOptionsDialog',
    component: PluginOptionsDialog,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => {
        await opened();
        await tools.openOptions(rowOf('plugin:issue-kit'), CLICK);
        return {};
      },
    },
  });
</script>

<Story name="Options" asChild><PluginOptionsDialog /></Story>
