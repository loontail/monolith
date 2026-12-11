<script module lang="ts">
  // An account's mark (the app's AccountMark): its avatar, by its look (a letter, an icon, an emoji or
  // letters of its own, in its colour) and its sign-in, at every size the app draws it, over the
  // accounts of the dev mocks: signed in, signed out, signed in with an API key or as another one,
  // and removed.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountMark from '$lib/components/accounts/AccountMark.svelte';
  import { accounts } from '$lib/stores';
  import Row from '../../parts/Row.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountMark',
    component: AccountMark,
  });

  const SIZES = [16, 18, 20, 22, 24, 26, 28, 34, 40, 44] as const;
</script>

<Story name="Sizes" asChild parameters={{ mocks: 'ref' }}>
  <div class="grid gap-3">
    {#each accounts.live as view (view.profile.id)}
      <Row name={view.profile.label}>
        {#each SIZES as size (size)}<AccountMark account={view} {size} />{/each}
      </Row>
    {/each}
  </div>
</Story>

<Story name="Sign-ins" asChild parameters={{ mocks: 'accounts' }}>
  <div class="grid gap-3">
    {#each accounts.views as view (view.profile.id)}
      <Row name={view.profile.label}><AccountMark account={view} size={28} /> {view.signIn}</Row>
    {/each}
  </div>
</Story>
