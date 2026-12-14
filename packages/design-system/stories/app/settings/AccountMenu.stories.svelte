<script module lang="ts">
  // The menu of a chat's account (the app's AccountMenu): its own card at the head (the app's
  // AccountCard), the other accounts to continue in or to start with, and Link an AI account. Here on
  // a plain button of its own; the chat's head has it on its AccountChip. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountMenu from '$lib/components/accounts/AccountMenu.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts } from '$lib/stores';
  import Button from '../../../src/Button.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountMenu',
    component: AccountMenu,
    parameters: { mocks: 'ref', covers: ['$lib/components/accounts/AccountCard.svelte'] },
  });

  const open = pressOn('[data-story-chip]');
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Button {...props} variant="outline" size="sm" chevron data-story-chip>Account</Button>
{/snippet}

{#snippet menu(current: ProfileView | undefined, mode: 'chat' | 'new', sessionId: string | null = null)}
  <div class="h-[560px]">
    {#if current}
      <AccountMenu {current} {mode} {sessionId} align="start" onpick={() => {}} {chip} />
    {/if}
  </div>
{/snippet}

<Story name="A chat's" asChild play={open}>
  {@render menu(accounts.view('refpersonal'), 'chat', 'working')}
</Story>
<Story name="An organization's chat" asChild play={open}>
  {@render menu(accounts.view('refwork'), 'chat', 'decide')}
</Story>
<Story name="New chat's" asChild play={open}>{@render menu(accounts.view('refwork'), 'new')}</Story>
<Story name="One account" asChild parameters={{ mocks: 'acc-one' }} play={open}>
  {@render menu(accounts.live[0], 'new')}
</Story>
<Story name="Closed" asChild>{@render menu(accounts.view('refpersonal'), 'chat', 'working')}</Story>
