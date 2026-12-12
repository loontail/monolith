<script module lang="ts">
  // An account's sign-in in Settings (the app's SignInCard): until when it holds, with what plan and
  // program, and the way to sign in (again); while it signs in, its steps stand in the card (the
  // app's SignInSteps). Over the dev mocks, every state of a sign-in.
  import { defineMeta } from '@storybook/svelte-vite';
  import SignInCard from '$lib/components/accounts/SignInCard.svelte';
  import { accounts, link } from '$lib/stores';
  import { until } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SignInCard',
    component: SignInCard,
    parameters: { mocks: 'ref', covers: ['$lib/components/accounts/SignInSteps.svelte'] },
  });

  /**
   * The card's sign-in, started as its button starts it, until the mocks' browser is done with it
   * (with `link-wait`, until it waits there): it reads the accounts first, so a moment after it was
   * asked for it has not started yet.
   */
  const signingIn = (flags: string) => ({
    mocks: `ref,acc-signedout,${flags}`,
    setup: async () => {
      void accounts.signInAgain('refpersonal', 'card');
      const waits = flags.includes('link-wait');
      await until(() =>
        waits ? link.state === 'browser' : !['form', 'starting', 'browser'].includes(link.state),
      );
      return {};
    },
  });
</script>

{#snippet card()}
  {@const view = accounts.view('refpersonal')}
  <div class="max-w-doc">
    {#if view}<SignInCard {view} />{/if}
  </div>
{/snippet}

<Story name="Signed in" template={card} />
<Story name="Ends soon" parameters={{ mocks: 'ref,acc-expiring' }} template={card} />
<Story name="No date known" parameters={{ mocks: 'ref,acc-nodate' }} template={card} />
<Story name="Plan not known" parameters={{ mocks: 'ref,acc-noplan' }} template={card} />
<Story name="Signed out" parameters={{ mocks: 'ref,acc-signedout' }} template={card} />
<Story name="With an API key" parameters={{ mocks: 'ref,acc-apikey' }} template={card} />
<Story name="As another one now" parameters={{ mocks: 'ref,acc-changed' }} template={card} />
<Story name="Its chats run" parameters={{ mocks: 'ref,acc-running' }} template={card} />
<Story name="Signing in: in the browser" parameters={signingIn('link-wait')} template={card} />
<Story name="Signing in: checking" parameters={signingIn('link-checking')} template={card} />
<Story name="Sign-in not finished" parameters={signingIn('link-notfinished')} template={card} />
<Story name="Sign-in refused" parameters={signingIn('link-refused')} template={card} />
<Story name="Sign-in not checked" parameters={signingIn('link-fail')} template={card} />
<Story
  name="Claude Code not installed"
  parameters={{ mocks: 'ref,acc-signedout,cli-missing' }}
  template={card}
/>
<Story name="Claude Code too old" parameters={{ mocks: 'ref,acc-signedout,cli-old' }} template={card} />
