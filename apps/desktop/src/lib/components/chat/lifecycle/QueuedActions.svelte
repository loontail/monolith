<script lang="ts">
  // A queued bubble's controls (W3-08; cli-features D15): Take back withdraws the message
  // (W2-10's cancel, `cancel_async_message`; the bubble goes after the CLI's receipt and its
  // text returns to an empty box) and Send now takes it back and sends it again with
  // `priority: "now"`, on one click. Only for a message the runtime confirmed while the
  // chat's process runs.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import SendHorizontal from '@lucide/svelte/icons/send-horizontal';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import type { UserItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { item, session }: { item: UserItem; session: LiveSession } = $props();
  const t = i18n.t;
  let shown = $derived(session.running && item.itemId !== null && !item.pending && !item.cancelled);
  let off = $derived(!sessions.available || item.withdrawing !== null);
</script>

{#if shown}
  <div class="mr-1 flex items-center gap-1" data-queued-actions>
    <button
      type="button"
      class="flex h-6 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-50"
      title={t('queue.takeBackHint')}
      disabled={off}
      onclick={() => void chatActions.takeBack(session.id, item)}
    >
      {#if item.withdrawing === 'takeBack'}<LoaderCircle class="size-3.5 animate-spin" />{:else}<Undo2
          class="size-3.5"
        />{/if}
      {t('queue.takeBack')}
    </button>
    <button
      type="button"
      class="flex h-6 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-50"
      title={t('queue.sendNowHint')}
      disabled={off}
      onclick={() => void chatActions.sendNow(session.id, item)}
    >
      {#if item.withdrawing === 'sendNow'}<LoaderCircle class="size-3.5 animate-spin" />{:else}<SendHorizontal
          class="size-3.5"
        />{/if}
      {t('queue.sendNow')}
    </button>
  </div>
{/if}
