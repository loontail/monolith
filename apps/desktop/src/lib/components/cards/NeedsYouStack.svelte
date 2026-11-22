<script lang="ts">
  // The "Needs you" stack docked above the composer (docs/design/ui-sessions.md 4). It takes
  // its own space in the column, so it never covers the terminal (brief 4.2 visibility).
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import InteractionCard from './InteractionCard.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let open = $derived(session.openCards);
  let closed = $derived(session.cards.filter((c) => c.status !== 'open' && c.status !== 'sending').slice(-3));
</script>

{#if session.cards.length > 0}
  <section
    class="flex max-h-[min(50vh,560px)] shrink-0 flex-col gap-2 overflow-y-auto"
    aria-label={t('card.stack')}
  >
    <div class="flex items-center gap-2 px-1">
      {#if open.length > 0}
        <span class="eyebrow text-state-attention">{t('card.stack')}</span>
        <span class="text-[11.5px] text-muted-foreground tabular-nums">{open.length}</span>
      {/if}
      <span class="flex-1"></span>
      {#if closed.length > 0}
        <button
          type="button"
          class="rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
          onclick={() => sessions.dismissClosedCards(session.id)}
        >
          {t('card.clearClosed')}
        </button>
      {/if}
    </div>
    {#each closed as entry (entry.request.id)}
      <InteractionCard {entry} />
    {/each}
    {#each open as entry (entry.request.id)}
      <InteractionCard {entry} focus={sessions.focusRequest === entry.request.id} />
    {/each}
  </section>
{/if}
