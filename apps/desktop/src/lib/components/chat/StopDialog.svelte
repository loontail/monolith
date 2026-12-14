<script lang="ts">
  // A Stop that would also end work in the background asks first and lists it: nothing is written
  // until "Stop all".
  import { CardList, ConfirmDialog, ItemRow } from '@monolith/design-system';
  import { formatClock } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let asked = $derived(session.parts.activity.confirm);
  let rows = $derived.by(() => {
    if (!asked) return [];
    const out = asked.tasks.map((task) => ({
      key: task.taskId,
      title: task.title || task.workflowName || task.subagentType || t('activity.untitled'),
    }));
    // A job without words of its own says what it is, as Archive's question does: not a bare time.
    for (const job of asked.jobs)
      out.push({
        key: `job:${job.id}`,
        title:
          job.humanSchedule ??
          (job.nextFireAt === null
            ? t('lifecycle.work.schedule')
            : t('lifecycle.work.scheduleAt', { time: formatClock(job.nextFireAt) })),
      });
    return out;
  });
</script>

<ConfirmDialog
  open={asked !== null}
  title={t('stop.title')}
  confirm={{ label: t('stop.all'), danger: true, busy: asked?.busy === true }}
  onconfirm={() => void sessions.confirmStop(session.id)}
  oncancel={() => sessions.cancelStop(session.id)}
>
  {#if rows.length > 0}
    <CardList>
      {#each rows as row (row.key)}<ItemRow size="one" title={row.title} />{/each}
    </CardList>
  {/if}
</ConfirmDialog>
