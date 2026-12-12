<script module lang="ts">
  // Remove a server, a skill, a plugin or a hook from an account (the app's RemoveDialog), asked from
  // its row's menu in Settings > Tools; a plugin may keep its data. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import RemoveDialog from '$lib/components/settings/tools/RemoveDialog.svelte';
  import { tools } from '$lib/stores';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/RemoveDialog',
    component: RemoveDialog,
    parameters: { frame: 'bare', mocks: 'ref' },
  });

  const asked = (id: string, flags = '') => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await opened();
      tools.startRemove(rowOf(id));
      return {};
    },
  });
</script>

<Story name="A plugin" asChild parameters={asked('plugin:issue-kit')}><RemoveDialog /></Story>
<Story name="A server" asChild parameters={asked('server:browser')}><RemoveDialog /></Story>
<Story name="A skill" asChild parameters={asked('skill:pdf')}><RemoveDialog /></Story>
<Story name="A hook" asChild parameters={asked('hook:format')}><RemoveDialog /></Story>
