<script lang="ts">
  // The queue, over the composer's field: messages sent while a turn runs, each "Queued", in the
  // order the CLI takes them; one goes into the transcript when the CLI reads it. Until then: Edit
  // (back into the composer, before what it holds), Send now (it interrupts the turn and goes next)
  // and Remove (gone, with Undo). Each waits for the CLI's receipt.
  import { CardList, IconButton } from '$lib/components/ui';
  import { ArrowUp, Clock, Paperclip, Pen, X } from '$lib/components/ui/icons';
  import type { UserItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleCut from '../../cards/VisibleCut.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let queued = $derived(session.timeline.queued);
  /** The runtime confirmed it, and its process runs. */
  const acts = (item: UserItem) =>
    session.running && item.itemId !== null && !item.pending && !item.cancelled;
  /** The row whose Remove is on its way (Edit and Remove both take the message back). */
  let removing = $state<string | null>(null);

  async function remove(item: UserItem): Promise<void> {
    removing = item.key;
    try {
      await chatActions.removeQueued(session.id, item);
    } finally {
      removing = null;
    }
  }

  // A row goes with the button that was pressed in it (Send now, Remove): the keys go to the box,
  // where the next message is typed, not to the page.
  let list = $state<HTMLElement | null>(null);
  let pressed = false;
  $effect(() => {
    void queued;
    if (!pressed) return;
    const at = document.activeElement;
    if (at !== null && at !== document.body) {
      // Still on its button while the CLI answers; elsewhere, the user moved on.
      if (!list?.contains(at)) pressed = false;
      return;
    }
    pressed = false;
    session.parts.view.focusBox(session.draft.length);
  });
</script>

{#if queued.length > 0}
  <CardList aria-label={t('queue.title')} data-dock-plate>
    <div
      bind:this={list}
      class="max-h-[147px] overflow-y-auto [&>*+*]:border-t glass:[&>*+*]:border-rim"
      data-queue
    >
      {#each queued as item (item.key)}
        {@const off = !sessions.available || item.withdrawing !== null}
        <!-- Under glass the card's ring is see-through and lies over its rows: a row stands a pixel
             in from each side, so the line over it ends on the ring, and its padding gives the pixel
             back: its icon 14 px from the card's edge, in both looks. Its buttons are 28 in a row of
             36: the last stands 4 from the card's end as from the row's top and foot, in the card's
             corner on the first and the last row, 6 round (the card's 10 less 4). -->
        <div class="flex h-9 items-center gap-3 pr-[3px] pl-[13px] glass:mx-px" data-queue-row>
          <Clock size={16} class="shrink-0 text-faint" />
          <span class="-ml-0.5 shrink-0 text-caption text-faint">{t('queue.queued')}</span>
          <VisibleCut text={item.text} class="flex-1 select-text" />
          {#if item.attachments.length > 0}<Paperclip size={14} class="shrink-0 text-muted" />{/if}
          {#if acts(item)}
            <span class="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={t('queue.edit')}
                icon={Pen}
                size="sm"
                class="size-7"
                busy={item.withdrawing === 'takeBack' && removing !== item.key}
                disabled={off}
                data-queue-edit
                onclick={() => void chatActions.editQueued(session.id, item)}
              />
              <IconButton
                label={t('queue.sendNow')}
                icon={ArrowUp}
                size="sm"
                class="size-7"
                busy={item.withdrawing === 'sendNow'}
                disabled={off}
                data-queue-send
                onclick={() => {
                  pressed = true;
                  void chatActions.sendNow(session.id, item);
                }}
              />
              <IconButton
                label={t('queue.remove')}
                icon={X}
                size="sm"
                class="size-7"
                busy={item.withdrawing === 'takeBack' && removing === item.key}
                disabled={off}
                data-queue-remove
                onclick={() => {
                  pressed = true;
                  void remove(item);
                }}
              />
            </span>
          {/if}
        </div>
      {/each}
    </div>
  </CardList>
{/if}
