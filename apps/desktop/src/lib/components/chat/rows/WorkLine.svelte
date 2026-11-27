<script lang="ts">
  // A stretch of work as one line ("Worked"), opened on a click; a turn the CLI began by itself says
  // why ("Continued after Trace how a session starts finished", "Ran on schedule").
  import { Pressable } from '$lib/components/ui';
  import { Check, ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import type { WorkWord } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';

  interface Props {
    word: WorkWord;
    open: boolean;
    /** There is something to open. */
    opens: boolean;
    onToggle: () => void;
  }

  let { word, open, opens, onToggle }: Props = $props();
  const t = i18n.t;

  /** The task whose end began the turn (by its run), in whichever chat knows it. */
  function taskName(runId: string | null): string | null {
    if (runId === null) return null;
    for (const session of sessions.live.values())
      for (const task of session.parts.activity.tasks.values())
        if (task.runId === runId) return task.title || task.workflowName || task.subagentType;
    return null;
  }

  let says = $derived.by(() => {
    if (word === 'worked') return t('work.worked');
    if (word === 'thought') return t('work.thought');
    if (['wakeup', 'cron', 'scheduled-trigger'].includes(word.origin.kind)) return t('work.ran');
    const name = word.origin.kind === 'task-notification' ? taskName(word.origin.runId) : null;
    return name ? t('work.continuedAfter', { name }) : t('work.continued');
  });
</script>

{#snippet words()}
  <Check size={15} class="shrink-0" />
  <span class="min-w-0 truncate">{says}</span>
{/snippet}

{#if opens}
  <Pressable
    class="flex min-h-[26px] w-full items-center gap-[9px] rounded-sm text-left text-muted over:text-fg"
    aria-expanded={open}
    onclick={onToggle}
    data-work
    data-measure="work-line"
  >
    {@render words()}
    {#if open}<ChevronDown size={14} class="shrink-0" />{:else}<ChevronRight
        size={14}
        class="shrink-0"
      />{/if}
  </Pressable>
{:else}
  <p class="flex min-h-[26px] items-center gap-[9px] text-muted" data-work data-measure="work-line">
    {@render words()}
  </p>
{/if}
