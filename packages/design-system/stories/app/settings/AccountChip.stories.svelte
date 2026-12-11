<script module lang="ts">
  // A chat's account in its head (the app's AccountChip), and New chat's: its avatar, its name and
  // its plan, or what is left of its limits or why it does not answer; only its avatar where the
  // head has no room for its words. Its menu (the app's AccountMenu, its card the app's AccountCard)
  // opens on it. Over the dev mocks of the approved picture.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountChip from '$lib/components/accounts/AccountChip.svelte';
  import { accounts } from '$lib/stores';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountChip',
    component: AccountChip,
    parameters: {
      mocks: 'ref',
      covers: ['$lib/components/accounts/AccountMenu.svelte', '$lib/components/accounts/AccountCard.svelte'],
    },
  });

  const openChip = pressOn('[data-account-chip]');
</script>

{#snippet head(sessionId: string, narrow = false)}
  <div class={['flex items-center gap-2', narrow ? 'w-[160px]' : 'w-[520px]']} data-header>
    <AccountChip {sessionId} />
    <span class="min-w-2 flex-1" data-header-room></span>
  </div>
{/snippet}

<Story name="A chat's account" asChild>{@render head('working')}</Story>
<Story name="An organization's account" asChild>{@render head('decide')}</Story>
<Story name="Its limit reached" asChild>{@render head('limit')}</Story>
<Story name="Signed out" asChild parameters={{ mocks: 'ref,acc-signedout' }}>{@render head('working')}</Story>
<Story name="Removed" asChild parameters={{ mocks: 'ref,acc-removed' }}>{@render head('done')}</Story>
<Story name="A long name" asChild parameters={{ mocks: 'ref,acc-long' }}>{@render head('working')}</Story>
<Story name="Narrow: its avatar alone" asChild>{@render head('working', true)}</Story>
<Story name="Narrow, signed out" asChild parameters={{ mocks: 'ref,acc-signedout' }}>
  {@render head('working', true)}
</Story>
<Story name="Hover" asChild parameters={{ pseudo: { hover: '[data-account-chip]' } }}>
  {@render head('working')}
</Story>
<Story name="Focus" asChild parameters={{ pseudo: { 'focus-visible': '[data-account-chip]' } }}>
  {@render head('working')}
</Story>

<Story name="Menu" asChild play={openChip}>
  <div class="h-[560px]">{@render head('working')}</div>
</Story>
<Story name="Menu of an organization's account" asChild play={openChip}>
  <div class="h-[560px]">{@render head('decide')}</div>
</Story>
<Story name="Menu at its limit" asChild play={openChip}>
  <div class="h-[560px]">{@render head('limit')}</div>
</Story>
<Story name="Menu, signed out" asChild parameters={{ mocks: 'ref,acc-signedout' }} play={openChip}>
  <div class="h-[560px]">{@render head('working')}</div>
</Story>
<Story name="Menu, e-mail not known" asChild parameters={{ mocks: 'ref,acc-nofacts' }} play={openChip}>
  <div class="h-[560px]">{@render head('done')}</div>
</Story>
<Story name="Menu of a removed account" asChild parameters={{ mocks: 'ref,acc-removed' }} play={openChip}>
  <div class="h-[560px]">{@render head('done')}</div>
</Story>

<Story name="New chat" asChild>
  <div class="flex w-[520px] items-center gap-2" data-header>
    <AccountChip value={accounts.view('refpersonal')} onpick={() => {}} />
    <span class="min-w-2 flex-1" data-header-room></span>
  </div>
</Story>
<Story name="New chat, menu" asChild play={pressOn('[data-draft-account]')}>
  <div class="flex h-[560px] w-[520px] items-start gap-2" data-header>
    <AccountChip value={accounts.view('refpersonal')} onpick={() => {}} />
    <span class="min-w-2 flex-1" data-header-room></span>
  </div>
</Story>
