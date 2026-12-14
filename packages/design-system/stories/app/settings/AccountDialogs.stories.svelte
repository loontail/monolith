<script module lang="ts">
  // What is asked before an account is signed out, removed, signed in again while its chats run, or
  // taken as another person's (the app's AccountDialogs), with what stops; a refusal stays in it
  // with the reason. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountDialogs from '$lib/components/accounts/AccountDialogs.svelte';
  import { accounts } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountDialogs',
    component: AccountDialogs,
    parameters: { frame: 'bare' },
  });

  type Kind = Parameters<typeof accounts.ask>[0];
  const asked = (kind: Kind, flags = '', refuse = false) => ({
    mocks: `ref${flags}`,
    setup: async () => {
      accounts.ask(kind, 'refpersonal');
      if (refuse) await accounts.confirm();
      return {};
    },
  });
</script>

<Story name="Sign out" asChild parameters={asked('signOut')}><AccountDialogs /></Story>
<Story name="Sign out, two chats stop" asChild parameters={asked('signOut', ',acc-running')}>
  <AccountDialogs />
</Story>
<Story name="Remove" asChild parameters={asked('remove')}><AccountDialogs /></Story>
<Story name="Remove, refused" asChild parameters={asked('remove', ',acc-refused', true)}>
  <AccountDialogs />
</Story>
<Story name="Sign in again while chats run" asChild parameters={asked('signInAgain', ',acc-running')}>
  <AccountDialogs />
</Story>
<Story name="Another person's sign-in" asChild parameters={asked('useIt', ',acc-changed')}>
  <AccountDialogs />
</Story>
