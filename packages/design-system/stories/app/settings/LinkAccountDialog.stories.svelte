<script module lang="ts">
  // Link an AI account (the app's LinkAccountDialog): a name, its icon and colour, then the CLI's own
  // sign-in, in the browser or in a console (the app's SignInConsole). Over the dev mocks, opened as
  // Settings > AI accounts opens it; the sign-in's steps as the mocks' CLI answers.
  import { defineMeta } from '@storybook/svelte-vite';
  import LinkAccountDialog from '$lib/components/accounts/LinkAccountDialog.svelte';
  import { accounts, link } from '$lib/stores';
  import { until } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/LinkAccountDialog',
    component: LinkAccountDialog,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: () => opened(),
      covers: [
        '$lib/components/accounts/SignInConsole.svelte',
        '$lib/components/accounts/SignInSteps.svelte',
      ],
    },
  });

  /** The dialog open, its form filled in. */
  function opened(label?: string) {
    accounts.openLink();
    if (label !== undefined) link.edit(label);
    return {};
  }
  /** Signed in as Sign in does it, until the mocks' browser is done with it. */
  const signingIn = (flags: string) => ({
    mocks: `ref,${flags}`,
    setup: async () => {
      opened('Claude Lab');
      void link.signIn();
      if (!flags.includes('link-wait')) await until(() => !['starting', 'browser'].includes(link.state));
      return {};
    },
  });
</script>

<Story name="Form" asChild><LinkAccountDialog /></Story>
<Story name="A name that is not allowed" asChild parameters={{ setup: () => opened('') }}>
  <LinkAccountDialog />
</Story>
<Story
  name="A name too long"
  asChild
  parameters={{
    setup: () => opened('A name far longer than any account name may be, as long as a sentence is'),
  }}
>
  <LinkAccountDialog />
</Story>
<Story name="Claude Code not installed" asChild parameters={{ mocks: 'ref,cli-missing' }}>
  <LinkAccountDialog />
</Story>
<Story name="Claude Code too old" asChild parameters={{ mocks: 'ref,cli-old' }}><LinkAccountDialog /></Story>
<Story name="Signing in in the browser" asChild parameters={signingIn('link-wait')}>
  <LinkAccountDialog />
</Story>
<Story name="Checking the sign-in" asChild parameters={signingIn('link-checking')}>
  <LinkAccountDialog />
</Story>
<Story name="Sign-in not finished" asChild parameters={signingIn('link-notfinished')}>
  <LinkAccountDialog />
</Story>
<Story name="An API key" asChild parameters={signingIn('link-apikey')}><LinkAccountDialog /></Story>
<Story name="The organization refuses" asChild parameters={signingIn('link-refused')}>
  <LinkAccountDialog />
</Story>
<Story name="Sign-in not checked" asChild parameters={signingIn('link-fail')}><LinkAccountDialog /></Story>
<Story name="The name is taken" asChild parameters={signingIn('link-taken')}><LinkAccountDialog /></Story>
<Story
  name="In a console"
  asChild
  parameters={{
    mocks: 'ref,link-notfinished',
    setup: async () => {
      opened('Claude Lab');
      await link.signIn();
      link.askConsole();
      return {};
    },
  }}
>
  <LinkAccountDialog />
</Story>
