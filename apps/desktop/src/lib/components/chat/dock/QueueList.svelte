<script lang="ts">
  // Messages sent while a turn runs, in the order the CLI takes them: one goes into the transcript
  // when Claude reads it. Until then it can be taken back, or sent now.
  import { CardList, IconButton } from '$lib/components/ui';
  import { Clock, Paperclip, Send, Undo2 } from '$lib/components/ui/icons';
  import type { UserItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let queued = $derived(session.timeline.queued);
  /** The runtime confirmed it, and its process runs. */
  const acts = (item: UserItem) =>
    session.running && item.itemId !== null && !item.pending && !item.cancelled;
</script>

{#if queued.length > 0}
  <CardList aria-label={t('queue.title')}>
    <div class="max-h-[148px] overflow-y-auto [&>*+*]:border-t">
      {#each queued as item (item.key)}
        <div class="flex h-9 items-center gap-3 pr-1 pl-[13px]" data-queue-row>
          <Clock size={15} class="shrink-0 text-muted" />
          <span class="min-w-0 flex-1 truncate select-text"><VisibleText text={item.text} /></span>
          {#if item.attachments.length > 0}<Paperclip size={14} class="shrink-0 text-muted" />{/if}
          {#if acts(item)}
            <IconButton
              label={t('queue.sendNow')}
              icon={Send}
              size="sm"
              busy={item.withdrawing === 'sendNow'}
              disabled={!sessions.available || item.withdrawing === 'takeBack'}
              onclick={() => void chatActions.sendNow(session.id, item)}
            />
            <IconButton
              label={t('queue.takeBack')}
              icon={Undo2}
              size="sm"
              busy={item.withdrawing === 'takeBack'}
              disabled={!sessions.available || item.withdrawing === 'sendNow'}
              onclick={() => void chatActions.takeBack(session.id, item)}
            />
          {/if}
        </div>
      {/each}
    </div>
  </CardList>
{/if}
