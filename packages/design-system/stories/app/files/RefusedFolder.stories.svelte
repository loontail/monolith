<script module lang="ts">
  // Why a folder shows nothing (the app's RefusedFolder): Monolith's own data folder, a protected
  // place (each with Show in Explorer), a folder that is not there (Try again), and one with no
  // action to offer.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import RefusedFolder from '$lib/components/files/RefusedFolder.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/RefusedFolder',
    component: RefusedFolder,
    args: { reason: 'denied', onreveal: fn(), onretry: fn() },
    argTypes: { reason: { control: 'inline-radio', options: ['dataRoot', 'denied', 'unavailable'] } },
    parameters: { mocks: 'ref', start: false },
  });
</script>

<Story name="Protected" />

<Story name="Monolith's data" args={{ reason: 'dataRoot' }} />

<Story name="Not available" args={{ reason: 'unavailable' }} />

<Story name="No action" args={{ reason: 'denied', onreveal: undefined, onretry: undefined }} />

<Story name="Narrow" asChild>
  <div style:width="220px"><RefusedFolder reason="unavailable" onretry={() => {}} /></div>
</Story>
