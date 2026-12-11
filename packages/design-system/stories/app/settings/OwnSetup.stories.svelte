<script module lang="ts">
  // The question before the user's own setup of the program is changed (the app's OwnSetup), asked
  // once for the app when an account has no folder of its own. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import OwnSetup from '$lib/components/settings/OwnSetup.svelte';
  import { ownSetup } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/OwnSetup',
    component: OwnSetup,
    parameters: {
      frame: 'bare',
      mocks: 'ref,acc-own-setup',
      setup: () => {
        void ownSetup.allows('refpersonal');
        return {};
      },
    },
  });
</script>

<Story name="Asked" asChild><OwnSetup /></Story>
