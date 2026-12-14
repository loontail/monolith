<script module lang="ts">
  // What SSH asks of an operation that reaches a remote (PromptDialog): the passphrase of a key, the
  // PIN of a security key, a host it does not know with its key's fingerprint. Never an answer of its
  // own. Each asked as Fetch asks it over the dev mocks (`git-prompt:<kind>`).
  import { defineMeta } from '@storybook/svelte-vite';
  import PromptDialog from '$lib/components/git/dialogs/PromptDialog.svelte';
  import { gitOps } from '$lib/git';
  import { atlas, until } from './atlas';

  const { Story } = defineMeta({
    title: 'App/Git/PromptDialog',
    component: PromptDialog,
    render: template,
    parameters: {
      mocks: 'ref,git-prompt:passphrase',
      setup: async () => {
        const repo = await atlas('tab', false);
        repo.fetch();
        await until(() => gitOps.prompt !== null, 4000);
        return {};
      },
    },
  });
</script>

{#snippet template()}
  {#if gitOps.prompt}<PromptDialog prompt={gitOps.prompt} open />{/if}
{/snippet}

<Story name="A key's passphrase" />
<Story name="A security key's PIN" parameters={{ mocks: 'ref,git-prompt:pin' }} />
<Story name="A host it does not know" parameters={{ mocks: 'ref,git-prompt:host' }} />
