<script lang="ts">
  // The goal chip (W3-08; cli-features D17): after a typed `/goal <condition>`, the composer
  // shows the condition; Clear sends `/goal clear` as the user's visible message, on that
  // click. Claude Code's own end of a goal (met, impossible) has no documented event yet.
  import Goal from '@lucide/svelte/icons/goal';
  import { IconButton } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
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
    class="flex h-7 max-w-[260px] min-w-0 items-center gap-1 rounded-full border border-line bg-hover/60 pr-0.5 pl-2.5 text-caption text-nav"
    title={`${goal}\n\n${t('goal.hint')}`}
    data-goal-chip
  >
    <Goal class="size-3.5 shrink-0 text-fg" />
    {#if !compact}
      <span class="min-w-0 truncate">{t('goal.chip', { goal })}</span>
    {/if}
    <IconButton
      size="sm"
      label={t('goal.clear')}
      icon={X}
      disabled={busy}
      onclick={() => void chatActions.clearGoal(session.id)}
    />
  </span>
{/if}
