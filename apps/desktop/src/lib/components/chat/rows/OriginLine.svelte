<script lang="ts">
  // Where a turn the CLI began by itself starts, in place of a message of the user's: why it began
  // ("Continued after Trace how a session starts finished", "Ran on schedule").
  import { CutText } from '@monolith/design-system';
  import { Repeat } from '@monolith/design-system/icons';
  import type { TurnOrigin } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';

  let { origin }: { origin: TurnOrigin } = $props();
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
    if (['wakeup', 'cron', 'scheduled-trigger'].includes(origin.kind)) return t('work.ran');
    const name = origin.kind === 'task-notification' ? taskName(origin.runId) : null;
    return name ? t('work.continuedAfter', { name }) : t('work.continued');
  });
</script>

<p class="flex min-h-control-sm items-center gap-icon text-label text-faint" data-origin={origin.kind}>
  <Repeat size={14} class="shrink-0" />
  <CutText text={says} />
</p>
