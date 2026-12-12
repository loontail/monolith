<script module lang="ts">
  // "Install basedpyright for Python" (the app's InstallDialog), asked from a language's row in
  // Settings > Editor and terminal: what it brings and where from, before anything is fetched. Over
  // the dev mocks' languages.
  import { defineMeta } from '@storybook/svelte-vite';
  import InstallDialog from '$lib/components/settings/editor/InstallDialog.svelte';
  import { lsp } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/InstallDialog',
    component: InstallDialog,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => {
        await lsp.load();
        return {};
      },
    },
  });
</script>

<Story name="Python" asChild><InstallDialog language="python" onclose={() => {}} /></Story>
<Story name="Go" asChild><InstallDialog language="go" onclose={() => {}} /></Story>
