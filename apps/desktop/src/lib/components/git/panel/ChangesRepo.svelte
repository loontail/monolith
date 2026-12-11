<script lang="ts">
  // The Changes window's repository beside a chat, where no Git tab names it: at its head's end,
  // before ↗ and ⋯ (`RepoButton`), the chats' pick where there is a choice. Inside Git the graph's head
  // has it, and this is nothing.
  import type { PanelContext } from '../../shell/registry';
  import RepoButton from '../RepoButton.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();

  const checkout = new ChangesCheckout(() => context);
</script>

{#if checkout.where === 'panel' && checkout.projectId}
  <RepoButton
    projectId={checkout.projectId}
    where="panel"
    chat={checkout.chat}
    view={checkout.listed}
    place="head"
  />
{/if}
