<script lang="ts">
  // The Activity tab's Scheduled section (W3-01c; orchestration §7): each pending wakeup and
  // cron of the chat ("Scheduled job · Every 5 minutes · next 14:35 · until 24 Dec") with
  // what it will ask Claude (the call's own prompt) and "Ask to cancel". No control request
  // cancels a cron or a wakeup, so the button only puts a message in the composer; the user
  // sends it, or not (C4). Jobs come from the CLI's own results (docs/design/activity.md).
  import CalendarX from '@lucide/svelte/icons/calendar-x';
  import { cancelMessage, jobCall, scheduleWords } from '$lib/activity/schedule';
  import type { ScheduledJob } from '$lib/chat/events';
  import { formatClock } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { SCHEDULE_ICON } from './kinds';

  let { session, jobs }: { session: LiveSession; jobs: readonly ScheduledJob[] } = $props();
  const t = i18n.t;

  /** The row whose "Ask to cancel" filled the draft last (its note shows until the draft changes). */
  let asked = $state<{ id: string; message: string } | null>(null);
  $effect(() => {
    if (asked && !session.draft.includes(asked.message)) asked = null;
  });

  /** The row's name: the CLI's schedule words ("Every 5 minutes"), else the kind. */
  function name(job: ScheduledJob): string {
    const words = scheduleWords(job);
    if (words) return words;
    return job.source === 'cron'
      ? job.recurring
        ? t('activity.kind.cron')
        : `${t('activity.kind.cron')} · ${t('activity.job.once')}`
      : t('activity.kind.wakeup');
  }

  /** When it fires next ("next 14:35", a wakeup's "at 14:35"). */
  function next(job: ScheduledJob): string | null {
    if (job.nextFireAt === null) return null;
    return t(job.recurring ? 'activity.job.next' : 'activity.job.at', { time: formatClock(job.nextFireAt) });
  }

  /** A recurring job's end ("until Dec 24"), after its 30 days. */
  function until(job: ScheduledJob): string | null {
    if (!job.recurring || job.expiresAt === null) return null;
    const date = new Date(job.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return t('activity.job.until', { date });
  }

  /** The composer's message box of this chat (to put the caret after the message). */
  function focusComposer(): void {
    try {
      const label = CSS.escape(t('composer.label'));
      const box = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
      if (!box) return;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    } catch {
      // No composer on screen (a read-only chat): the draft is kept anyway.
    }
  }

  function askToCancel(job: ScheduledJob): void {
    const message = sessions.activity.askToCancel(session, job);
    asked = { id: job.id, message };
    // The box gets the text on its next render; then the caret goes after it.
    queueMicrotask(focusComposer);
  }

  // Shown with the message the click will write, so the user knows before clicking.
  const preview = (job: ScheduledJob): string =>
    cancelMessage(
      job,
      jobCall(job, (key) => session.timeline.get(key)),
      formatClock,
    );
</script>

<section aria-labelledby="activity-scheduled" data-activity-scheduled>
  <h3
    id="activity-scheduled"
    class="px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
  >
    {t('activity.tab.scheduled')}
  </h3>
  <ul class="flex flex-col">
    {#each jobs as job (job.id)}
      {@const call = jobCall(job, (key) => session.timeline.get(key))}
      {@const facts = [next(job), until(job)].filter((f): f is string => f !== null)}
      <li class="min-w-0 pb-1.5" data-scheduled-job={job.id} data-source={job.source}>
        <div class="flex min-h-8 min-w-0 items-center gap-2 pr-2 pl-3 text-[12.5px]">
          <span class="size-4 shrink-0" aria-hidden="true"></span>
          <SCHEDULE_ICON class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span
            class="min-w-0 truncate font-medium text-foreground"
            title={t(job.source === 'cron' ? 'activity.kind.cron' : 'activity.kind.wakeup')}
            data-job-name
          >
            {name(job)}
          </span>
          <span class="min-w-1 flex-1"></span>
          {#if session.running}
            <button
              type="button"
              class="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-strong px-1.5 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
              title={`${t('activity.job.askToCancel.hint')}\n\n${preview(job)}`}
              data-ask-to-cancel
              onclick={() => askToCancel(job)}
            >
              <CalendarX class="size-3" />{t('activity.job.askToCancel')}
            </button>
          {/if}
        </div>
        {#if facts.length > 0 || call.prompt}
          <p class="flex min-w-0 gap-1.5 pr-3 pl-[52px] text-[11.5px] leading-4 text-faint" data-job-detail>
            {#each facts as fact, i (fact)}
              {#if i > 0}<span aria-hidden="true">·</span>{/if}
              <span class={i === 0 ? 'shrink-0 text-muted-foreground tabular-nums' : 'shrink-0 tabular-nums'}>
                {fact}
              </span>
            {/each}
            {#if call.prompt}
              {#if facts.length > 0}<span aria-hidden="true">·</span>{/if}
              <span class="min-w-0 truncate select-text" title={call.prompt}>“{call.prompt}”</span>
            {/if}
          </p>
        {/if}
        {#if asked?.id === job.id}
          <p
            class="pr-3 pl-[52px] text-[11.5px] leading-4 text-muted-foreground"
            role="status"
            data-job-asked
          >
            {t('activity.job.asked')}
          </p>
        {/if}
      </li>
    {/each}
  </ul>
</section>
