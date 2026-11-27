<script lang="ts">
  // The goal line (docs/design/redesign/chat.md 2.11): while a typed `/goal <condition>` holds, its
  // condition above the checklist. Clear sends `/goal clear` as the user's visible message, on that
  // click. The CLI's own end of a goal (met, impossible) has no documented event yet.
  import { CardList, IconButton } from '$lib/components/ui';
  import { Target, X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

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
  <CardList aria-label={t('goal.title')} data-goal-line>
    <div class="flex h-9 items-center gap-3 pr-1 pl-[13px]">
      <Target size={15} class="shrink-0 text-muted" />
      <span class="min-w-0 flex-1 truncate select-text"><VisibleText text={goal} /></span>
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
