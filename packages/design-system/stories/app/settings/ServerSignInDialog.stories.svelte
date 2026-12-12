<script module lang="ts">
  // An MCP server's sign-in (the app's ServerSignInDialog): Claude Code's own `mcp login`, in the
  // browser, from the server's row in Settings > Tools. Over the dev mocks: in the browser, and a
  // sign-in that ends with an exit code.
  import { defineMeta } from '@storybook/svelte-vite';
  import ServerSignInDialog from '$lib/components/settings/tools/ServerSignInDialog.svelte';
  import { tools } from '$lib/stores';
  import { CLICK, until } from './press';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ServerSignInDialog',
    component: ServerSignInDialog,
    parameters: { frame: 'bare' },
  });

  const asked = (flags = '') => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await opened();
      void tools.startSignIn(rowOf('server:browser'), CLICK);
      if (flags.includes('fails'))
        await until(() => tools.signIn?.phase === 'failed' || tools.signIn?.phase === 'ended');
      return {};
    },
  });
</script>

<Story name="In the browser" asChild parameters={asked()}><ServerSignInDialog /></Story>
<Story name="Ends with an exit code" asChild parameters={asked(',stools-sign-in-fails')}>
  <ServerSignInDialog />
</Story>
