<script module lang="ts">
  // Where an organization's account's chats may continue (the app's ContinueRules): a switch for
  // each other account, off until the user turns it on. Over the dev mocks of the approved picture,
  // whose Claude Work is an organization's.
  import { defineMeta } from '@storybook/svelte-vite';
  import ContinueRules from '$lib/components/accounts/ContinueRules.svelte';
  import { accounts } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ContinueRules',
    component: ContinueRules,
    parameters: { mocks: 'ref' },
  });
</script>

{#snippet card()}
  {@const view = accounts.view('refwork')}
  <div class="max-w-doc">
    {#if view}<ContinueRules {view} />{/if}
  </div>
{/snippet}

<Story name="Some on" template={card} />
<Story name="All off" parameters={{ mocks: 'ref,cont-off' }} template={card} />
<Story name="One other account signed out" parameters={{ mocks: 'ref,acc-signedout' }} template={card} />
