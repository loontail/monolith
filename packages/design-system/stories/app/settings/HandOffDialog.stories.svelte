<script module lang="ts">
  // Hand a chat off to another account (the app's HandOffDialog): a new chat there that starts from
  // a summary of this one, which the user reads and edits first. Over the dev mocks of the approved
  // picture: the summary on its way, ready, not built, and refused.
  import { defineMeta } from '@storybook/svelte-vite';
  import HandOffDialog from '$lib/components/accounts/HandOffDialog.svelte';
  import { continuing } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/HandOffDialog',
    component: HandOffDialog,
    parameters: { frame: 'bare' },
  });

  const opened = (flags = '', target = 'refwork', chat = 'done', wait = true) => ({
    mocks: `ref${flags}`,
    setup: async () => {
      const open = continuing.openHandOff(chat, target);
      if (wait) await open;
      return {};
    },
  });
</script>

<Story name="Summary ready" asChild parameters={opened()}><HandOffDialog /></Story>
<Story name="Summary on its way" asChild parameters={opened(',slow', 'refwork', 'done', false)}>
  <HandOffDialog />
</Story>
<Story name="Summary not built" asChild parameters={opened(',handoff-failed')}><HandOffDialog /></Story>
<Story name="The account needs a sign-in" asChild parameters={opened(',cont-signedout')}>
  <HandOffDialog />
</Story>
<Story name="From an organization's account" asChild parameters={opened('', 'refclient', 'limit')}>
  <HandOffDialog />
</Story>
<Story name="macOS" asChild parameters={opened(',os-mac')} globals={{ os: 'macos' }}><HandOffDialog /></Story>
