<script lang="ts">
  // The goal line: while a typed `/goal <condition>` holds, its
  // condition above the queue and the composer. Clear sends `/goal clear` as the user's visible
  // message, on that click. The CLI's own end of a goal (met, impossible) has no documented event yet.
  import { CardList, IconButton } from '@monolith/design-system';
  import { Target, X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleCut from '../../cards/VisibleCut.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let goal = $derived(session.timeline.goal);
  let busy = $derived(session.sending || !!session.pending || !sessions.available);

  // The line goes with the goal that Clear ended: the keys Clear had go to the box, not the page.
  let cleared = false;
  $effect(() => {
    if (goal || !cleared) return;
    cleared = false;
    const at = document.activeElement;
    if (at === null || at === document.body) session.parts.view.focusBox(session.draft.length);
  });
</script>

{#if goal}
  <CardList aria-label={t('goal.title')} data-goal-line data-dock-plate>
    <div class="flex min-h-row-card items-center gap-icon pr-1 pl-card-in">
      <Target size={16} class="shrink-0 text-muted" />
      <VisibleCut text={goal} class="flex-1 select-text" />
      <IconButton
        size="sm"
        label={t('goal.clear')}
        icon={X}
        disabled={busy}
        onclick={() => {
          cleared = true;
          void chatActions.clearGoal(session.id);
        }}
      />
    </div>
  </CardList>
{/if}
