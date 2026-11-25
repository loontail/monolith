<script lang="ts">
  // Inbox in the title bar: the number of chats that need the user. A click shows the Inbox.
  import Inbox from '@lucide/svelte/icons/inbox';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, ui, waitingChats } from '$lib/stores';
  import IconButton from './IconButton.svelte';

  const t = i18n.t;
  let count = $derived(waitingChats().length);
</script>

<IconButton
  label={count > 0 ? t('inbox.labelCount', { count }) : t('inbox.label')}
  class="relative"
  aria-pressed={layout.active.kind === 'inbox'}
  onclick={() => ui.openInbox()}
>
  <Inbox />
  {#if count > 0}
    <span
      class="absolute -top-px -right-px grid h-4 min-w-4 place-items-center rounded-full bg-attention-fill px-1 text-caption leading-none font-semibold text-on-attention tabular-nums"
      aria-hidden="true"
    >
      {count > 99 ? '99+' : count}
    </span>
  {/if}
</IconButton>
