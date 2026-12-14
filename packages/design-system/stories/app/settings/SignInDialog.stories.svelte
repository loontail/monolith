<script module lang="ts">
  // An account signs in (again), asked for from a menu, a chat or New chat (the app's SignInDialog):
  // the account, its steps (the app's SignInSteps) and the console (the app's SignInConsole). Over
  // the dev mocks, its sign-in as the mocks' CLI answers.
  import { defineMeta } from '@storybook/svelte-vite';
  import SignInDialog from '$lib/components/accounts/SignInDialog.svelte';
  import { accounts, link } from '$lib/stores';
  import { until } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SignInDialog',
    component: SignInDialog,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/accounts/SignInConsole.svelte',
        '$lib/components/accounts/SignInSteps.svelte',
      ],
    },
  });

  /**
   * Signed in again as its button does it, until the mocks' browser is done with it (with
   `link-wait`, until it waits there): the sign-in reads the accounts first, so it is still the
   form a moment after it was asked for.
   */
  const again = (flags: string, then?: () => void) => ({
    mocks: `ref,${flags}`,
    setup: async () => {
      void accounts.signInAgain('refpersonal');
      const waits = flags.includes('link-wait');
      await until(() =>
        waits ? link.state === 'browser' : !['form', 'starting', 'browser'].includes(link.state),
      );
      then?.();
      return {};
    },
  });
</script>

<Story name="Signed out: in the browser" asChild parameters={again('acc-signedout,link-wait')}>
  <SignInDialog />
</Story>
<Story name="Signed in: again, in the browser" asChild parameters={again('link-wait')}>
  <SignInDialog />
</Story>
<Story name="Checking" asChild parameters={again('acc-signedout,link-checking')}><SignInDialog /></Story>
<Story name="Not finished" asChild parameters={again('acc-signedout,link-notfinished')}>
  <SignInDialog />
</Story>
<Story name="An API key" asChild parameters={again('acc-signedout,link-apikey')}><SignInDialog /></Story>
<Story name="Refused" asChild parameters={again('acc-signedout,link-refused')}><SignInDialog /></Story>
<Story name="Not checked" asChild parameters={again('acc-signedout,link-fail')}><SignInDialog /></Story>
<Story
  name="In a console"
  asChild
  parameters={again('acc-signedout,link-notfinished', () => link.askConsole())}
>
  <SignInDialog />
</Story>
