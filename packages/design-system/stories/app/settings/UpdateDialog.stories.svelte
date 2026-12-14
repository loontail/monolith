<script module lang="ts">
  // A plugin's update (the app's UpdateDialog), from its row's menu in Settings > Tools: what it will
  // run and change (the app's Review), before anything runs. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import UpdateDialog from '$lib/components/settings/tools/UpdateDialog.svelte';
  import { tools } from '$lib/stores';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/UpdateDialog',
    component: UpdateDialog,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      covers: ['$lib/components/settings/tools/add/Review.svelte'],
      setup: async () => {
        await opened();
        await tools.startUpdate(rowOf('plugin:issue-kit'));
        return {};
      },
    },
  });
</script>

<Story name="Review" asChild><UpdateDialog /></Story>
