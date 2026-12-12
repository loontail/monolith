<script module lang="ts">
  // Continue a chat in another account (the app's ContinueDialog): from which account to which, what
  // goes with it, and what keeps it from going. Opened as the account menu's row of another account
  // opens it, over the dev mocks of the approved picture: every answer of the preview and of
  // Continue.
  import { defineMeta } from '@storybook/svelte-vite';
  import ContinueDialog from '$lib/components/accounts/ContinueDialog.svelte';
  import { continuing } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ContinueDialog',
    component: ContinueDialog,
    parameters: { frame: 'bare' },
  });

  /** The chat "Clamp terminal resize" of Claude Personal, to go on in `target`. */
  const asked = (flags = '', target = 'refwork', chat = 'done', confirm = false) => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await continuing.ask(chat, target);
      // Its answer read before the picture: while it reads the chat again the dialog waits unseen.
      if (confirm) await Promise.race([continuing.confirm(), new Promise((done) => setTimeout(done, 4000))]);
      return {};
    },
  });
</script>

<Story name="Continue in another account" asChild parameters={asked()}><ContinueDialog /></Story>
<Story name="From an organization's account" asChild parameters={asked('', 'refclient', 'limit')}>
  <ContinueDialog />
</Story>
<Story name="Only a summary is left" asChild parameters={asked(',cont-notranscript')}>
  <ContinueDialog />
</Story>
<Story name="The chat is answering" asChild parameters={asked(',cont-busy')}><ContinueDialog /></Story>
<Story name="The account needs a sign-in" asChild parameters={asked(',cont-signedout')}>
  <ContinueDialog />
</Story>
<Story name="Not allowed by the organization" asChild parameters={asked(',cont-off', 'refpersonal', 'limit')}>
  <ContinueDialog />
</Story>
<Story name="Something changed" asChild parameters={asked(',cont-stale', 'refwork', 'done', true)}>
  <ContinueDialog />
</Story>
<Story name="The copy fails" asChild parameters={asked(',cont-failed', 'refwork', 'done', true)}>
  <ContinueDialog />
</Story>
<Story name="A long account name" asChild parameters={asked(',acc-long')}><ContinueDialog /></Story>
