<script lang="ts">
  // The goal chip (W3-08; cli-features D17): after a typed `/goal <condition>`, the composer
  // shows the condition; Clear sends `/goal clear` as the user's visible message, on that
  // click. Claude Code's own end of a goal (met, impossible) has no documented event yet.
  import Goal from '@lucide/svelte/icons/goal';
  import X from '@lucide/svelte/icons/x';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { ChatChipProps } from '../../composer/slots';

  let { session, compact }: ChatChipProps = $props();
  const t = i18n.t;
  let goal = $derived(session.timeline.goal);
  let busy = $derived(session.sending || !!session.pending || !sessions.available);
</script>

{#if goal}
  <span
    class="flex h-7 max-w-[260px] min-w-0 items-center gap-1 rounded-full border border-border bg-hover/60 pr-0.5 pl-2.5 text-[12px] text-body"
    title={`${goal}\n\n${t('goal.hint')}`}
    data-goal-chip
  >
    <Goal class="size-3.5 shrink-0 text-state-working" />
    {#if !compact}
      <span class="min-w-0 truncate">{t('goal.chip', { goal })}</span>
    {/if}
    <button
      type="button"
      class="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground disabled:opacity-50"
      aria-label={t('goal.clear')}
      title={t('goal.clear')}
      disabled={busy}
      onclick={() => void chatActions.clearGoal(session.id)}
    >
      <X class="size-3.5" />
    </button>
  </span>
{/if}
