<script module lang="ts">
  // What is known of an account in Settings (the app's AccountAbout): its plan, its organization, its
  // folder and the program's version, each where it is known, and where the vendor looks after the
  // rest. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAbout from '$lib/components/accounts/AccountAbout.svelte';
  import { accounts } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountAbout',
    component: AccountAbout,
    parameters: { mocks: 'ref' },
  });
</script>

{#snippet card(id = 'refpersonal')}
  {@const view = accounts.view(id)}
  <div class="max-w-doc">
    {#if view}<AccountAbout {view} />{/if}
  </div>
{/snippet}

<Story name="Everything known" asChild>{@render card()}</Story>
<Story name="An organization's account" asChild>{@render card('refwork')}</Story>
<Story name="Plan not known" asChild parameters={{ mocks: 'ref,acc-noplan' }}>{@render card()}</Story>
<Story name="E-mail and organization not known" asChild parameters={{ mocks: 'ref,acc-nofacts' }}>
  {@render card()}
</Story>
<Story name="The user's own setup" asChild parameters={{ mocks: 'ref,acc-own-setup' }}>
  {@render card()}
</Story>
<Story name="Claude Code not installed" asChild parameters={{ mocks: 'ref,cli-missing' }}>
  {@render card()}
</Story>
<Story name="Removed" asChild parameters={{ mocks: 'ref,acc-removed' }}>{@render card()}</Story>
<Story name="macOS" asChild parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }}>
  {@render card()}
</Story>
