<script module lang="ts">
  // The account a Settings page is about (the app's AccountSelect, at the head of Tools and
  // Permissions): each account with its mark and its plan. Closed, open, and with one account.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountSelect from '$lib/components/accounts/AccountSelect.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountSelect',
    component: AccountSelect,
    parameters: { mocks: 'ref' },
  });

  let value = $state<string | null>('refpersonal');
  const pick = (id: string) => (value = id);
</script>

<Story name="Closed" asChild><AccountSelect {value} onchange={pick} /></Story>
<Story name="Nothing chosen" asChild><AccountSelect value={null} onchange={pick} /></Story>
<Story name="Open" asChild play={pressOn('[data-story-select]')}>
  <div class="h-[300px]"><AccountSelect {value} onchange={pick} data-story-select /></div>
</Story>
<Story name="Focus" asChild parameters={{ pseudo: { 'focus-visible': 'button' } }}>
  <AccountSelect {value} onchange={pick} />
</Story>
<Story name="A long name" asChild parameters={{ mocks: 'ref,acc-long' }}>
  <div class="w-[220px]"><AccountSelect {value} onchange={pick} /></div>
</Story>
