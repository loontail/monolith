<script module lang="ts">
  // Settings > AI accounts (the app's AccountsPage): the accounts as a list, and the chosen one's
  // cards (its sign-in, its limits, what is known of it, what its organization set, where its chats
  // continue), over the dev mocks of the approved picture: every state of a sign-in, of the limits
  // and of the list.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountsPage from '$lib/components/settings/accounts/AccountsPage.svelte';
  import { accounts, ui } from '$lib/stores';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AccountsPage',
    component: AccountsPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: [
        '$lib/components/accounts/AccountAbout.svelte',
        '$lib/components/accounts/ContinueRules.svelte',
        '$lib/components/accounts/LimitsCard.svelte',
        '$lib/components/accounts/SignInCard.svelte',
        '$lib/components/accounts/SignInSteps.svelte',
        '$lib/components/settings/DetailHead.svelte',
        '$lib/components/settings/MasterDetail.svelte',
      ],
    },
  });

  /** The page at an account. */
  const at = (account: string, flags = '') => ({
    mocks: `ref${flags}`,
    setup: () => {
      ui.openSettings('aiAccounts', { account });
      return {};
    },
  });
</script>

{#snippet page()}<Pane><AccountsPage /></Pane>{/snippet}

<Story name="AI accounts" template={page} />
<Story name="Narrow window" asChild><Pane narrow><AccountsPage /></Pane></Story>
<Story name="An organization's account" parameters={at('refwork')} template={page} />
<Story name="Signed out" parameters={{ mocks: 'ref,acc-signedout' }} template={page} />
<Story
  name="Signing in in the browser"
  parameters={{
    mocks: 'ref,acc-signedout,link-wait',
    setup: () => {
      void accounts.signInAgain('refpersonal', 'card');
      return {};
    },
  }}
  template={page}
/>
<Story name="Signed in with an API key" parameters={{ mocks: 'ref,acc-apikey' }} template={page} />
<Story name="Signed in as another one now" parameters={{ mocks: 'ref,acc-changed' }} template={page} />
<Story name="Sign-in ends soon" parameters={{ mocks: 'ref,acc-expiring' }} template={page} />
<Story name="No date of the sign-in" parameters={{ mocks: 'ref,acc-nodate' }} template={page} />
<Story name="Plan not known" parameters={{ mocks: 'ref,acc-noplan' }} template={page} />
<Story name="E-mail and organization not known" parameters={{ mocks: 'ref,acc-nofacts' }} template={page} />
<Story name="Two chats running" parameters={{ mocks: 'ref,acc-running' }} template={page} />
<Story name="Two accounts are one sign-in" parameters={{ mocks: 'ref,acc-same' }} template={page} />
<Story name="A long name" parameters={{ mocks: 'ref,acc-long' }} template={page} />
<Story name="The user's own setup" parameters={{ mocks: 'ref,acc-own-setup' }} template={page} />
<Story name="One account" parameters={{ mocks: 'acc-one' }} template={page} />
<Story name="No account" parameters={{ mocks: 'acc-none' }} template={page} />
<Story
  name="Accounts read for a while"
  parameters={{ mocks: 'ref,acc-loading', start: false }}
  template={page}
/>
<Story name="Accounts not read" parameters={{ mocks: 'ref,acc-failed' }} template={page} />
<Story name="No plan windows" parameters={{ mocks: 'ref,acc-limits-none' }} template={page} />
<Story name="Plan windows a day old" parameters={{ mocks: 'ref,acc-limits-old' }} template={page} />
<Story name="Every plan window" parameters={{ mocks: 'ref,acc-limits-all' }} template={page} />
<Story name="A model's own week" parameters={{ mocks: 'ref,acc-limits-model' }} template={page} />
<Story
  name="Plan windows read for a while"
  parameters={{ mocks: 'ref,acc-limits-loading', start: false }}
  template={page}
/>
<Story name="Plan windows not read" parameters={{ mocks: 'ref,acc-limits-failed' }} template={page} />
<Story name="No plan windows reported" parameters={{ mocks: 'ref,acc-limits-unreported' }} template={page} />
<Story name="Checking the limits" parameters={{ mocks: 'ref,acc-limits-checking' }} template={page} />
<Story name="Chats do not continue elsewhere" parameters={at('refwork', ',cont-off')} template={page} />
<Story name="Policy may apply" parameters={{ mocks: 'ref,policy-unknown' }} template={page} />
<Story name="Claude Code is not installed" parameters={{ mocks: 'ref,cli-missing' }} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
