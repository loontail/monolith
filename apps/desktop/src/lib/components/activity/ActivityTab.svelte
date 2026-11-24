<script lang="ts">
  // The chat panel's Activity tab (W3-01a; orchestration §7 B, ux-patterns §2): Now (what
  // the turn does, as the activity line says it), Running (the CLI's tasks as a tree that
  // follows `parentTaskId`, with guide lines, and the turn's foreground Bash and Agent calls
  // with "Run in background"), Scheduled (pending wakeups and crons, display only; W3-01c
  // adds their actions), Finished (the last 50). Stop all asks with the list first. Counts
  // come from the CLI's live set (brief §8.5). Every control is the user's click.
  import Layers from '@lucide/svelte/icons/layers';
  import Square from '@lucide/svelte/icons/square';
  import X from '@lucide/svelte/icons/x';
  import {
    backgroundCounts,
    canMoveToBackground,
    finishedTasks,
    flatten,
    foregroundCalls,
    formatElapsed,
    lineState,
    runningTree,
    type ForegroundCall,
  } from '$lib/activity/model';
  import { formatClock } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/cards.svelte';
  import StopConfirm from '../chat/StopConfirm.svelte';
  import PanelEmpty from '../chat/panel/PanelEmpty.svelte';
  import type { PanelTabProps } from '../chat/panel/tabs';
  import { COUNT_LABEL, KIND_ICON, SCHEDULE_ICON } from './kinds';
  import { lineText } from './lineText';
  import TaskRow from './TaskRow.svelte';

  let { session, cwd }: PanelTabProps = $props();
  const t = i18n.t;

  let activity = $derived(session?.parts.activity ?? null);
  let tasks = $derived(activity ? [...activity.tasks.values()] : []);
  let rows = $derived(flatten(runningTree(tasks)));
  let finished = $derived(finishedTasks(tasks));
  let calls = $derived(session ? foregroundCalls(session.timeline.items, tasks) : []);
  let schedule = $derived(activity?.schedule ?? []);
  let counts = $derived(activity ? backgroundCounts(activity.liveTasks, activity.schedule) : []);
  let stopAllCount = $derived(activity?.backgroundRunning.length ?? 0);

  const cardTool = (entry: CardEntry): string => {
    const p = entry.request.payload;
    const name = p !== null && typeof p === 'object' && !Array.isArray(p) ? p.toolName : null;
    return typeof name === 'string' && name ? name : entry.request.title;
  };
  let line = $derived(
    session
      ? lineState({
          working: session.working,
          cards: session.openCards.map((c) => ({ requestId: c.request.id, tool: cardTool(c) })),
          items: session.timeline.items,
          turnStartedAt: session.timeline.turnStartedAt,
          turnOutput: session.timeline.turnOutput,
          retrying: session.retrying,
          queued: session.timeline.queued.length,
        })
      : null,
  );
  let empty = $derived(!line && rows.length === 0 && finished.length === 0 && schedule.length === 0);

  // Elapsed times tick while something runs (display only).
  let now = $state(Date.now());
  $effect(() => {
    if (rows.length === 0 && calls.length === 0 && !line) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let nowText = $derived(line ? lineText(line, now, t, cwd) : null);

  let moving = $state<string | null>(null);
  async function moveToBackground(call: ForegroundCall): Promise<void> {
    if (!session || moving) return;
    moving = call.toolUseId;
    try {
      await sessions.activity.moveToBackground(session, call.toolUseId);
    } finally {
      moving = null;
    }
  }

  const callName = (call: ForegroundCall): string => {
    const item = call.item;
    if (item.kind === 'subagent') return [item.agentType, item.description].filter(Boolean).join(' · ');
    const input = item.input;
    const command =
      input !== null && typeof input === 'object' && !Array.isArray(input) ? input.command : null;
    return typeof command === 'string' ? (command.split(/\r?\n/u)[0] ?? '') : item.name;
  };

  const jobWhen = (job: (typeof schedule)[number]): string => {
    const parts: string[] = [];
    if (job.humanSchedule) parts.push(job.humanSchedule);
    if (job.nextFireAt !== null)
      parts.push(
        t(job.recurring ? 'activity.job.next' : 'activity.job.at', { time: formatClock(job.nextFireAt) }),
      );
    if (job.recurring && job.expiresAt !== null)
      parts.push(t('activity.job.until', { date: new Date(job.expiresAt).toLocaleDateString() }));
    return parts.join(' · ');
  };
</script>

{#if !session || !activity || empty}
  <PanelEmpty icon={Layers} text={t('activity.tab.empty')} />
{:else}
  <div class="flex min-h-0 flex-1 flex-col" data-activity-tab>
    <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border px-4">
      <span
        class="min-w-0 flex-1 truncate text-[12px] text-muted-foreground tabular-nums"
        data-activity-summary
      >
        {counts.length > 0
          ? counts.map((c) => t(COUNT_LABEL[c.kind][c.count === 1 ? 0 : 1], { count: c.count })).join(' · ')
          : t('activity.tab.idle')}
      </span>
      {#if stopAllCount > 0 && session.running}
        <button
          type="button"
          class="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-strong px-2.5 text-[12px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
          title={t('activity.tab.stopAll.hint')}
          data-activity-stop-all
          onclick={() => sessions.stopAll(session.id, 'panel')}
        >
          <Square class="size-3" />{t('activity.tab.stopAll')}
        </button>
      {/if}
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto pb-4">
      <div class="px-3 pt-3 empty:hidden">
        <StopConfirm {session} place="panel" />
        {#if activity.stopError}
          <div
            class="mb-2 flex items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-[12px]"
            role="alert"
          >
            <span class="min-w-0 flex-1 text-body select-text">
              {t('activity.stop.failed', { message: activity.stopError.message })}
            </span>
            <button
              type="button"
              class="grid size-5 place-items-center rounded text-muted-foreground hover:bg-hover"
              aria-label={t('common.dismiss')}
              onclick={() => {
                if (activity) activity.stopError = null;
              }}
            >
              <X class="size-3" />
            </button>
          </div>
        {/if}
      </div>

      {#if line && nowText}
        <section aria-labelledby="activity-now" data-activity-now={line.kind}>
          <h3
            id="activity-now"
            class="px-4 pt-2 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
          >
            {t('activity.tab.now')}
          </h3>
          <p class="flex min-h-8 min-w-0 items-center gap-1.5 px-4 text-[12.5px]">
            <span
              class="size-2 shrink-0 rounded-full {line.kind === 'waiting'
                ? 'bg-state-attention'
                : 'bg-state-working'}"
              aria-hidden="true"
            ></span>
            <span class="shrink-0 font-medium text-foreground">{nowText.label}</span>
            {#if nowText.target}
              <span class="min-w-0 truncate text-body" title={nowText.title}>{nowText.target}</span>
            {/if}
            {#each nowText.facts as fact (fact)}
              <span class="shrink-0 text-faint" aria-hidden="true">·</span>
              <span class="shrink-0 text-faint tabular-nums">{fact}</span>
            {/each}
          </p>
        </section>
      {/if}

      {#if rows.length > 0 || calls.length > 0}
        <section aria-labelledby="activity-running" data-activity-running>
          <h3
            id="activity-running"
            class="px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
          >
            {t('activity.tab.running')}
          </h3>
          <ul class="flex flex-col">
            {#each calls as call (call.toolUseId)}
              {@const Icon = KIND_ICON[call.kind]}
              <li
                class="flex min-h-8 min-w-0 items-center gap-2 px-3 text-[12.5px]"
                data-foreground-call={call.toolUseId}
              >
                <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
                  <span class="size-2 rounded-full bg-state-working"></span>
                </span>
                <Icon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="shrink-0 font-medium text-foreground">
                  {t(call.kind === 'agent' ? 'activity.kind.agent' : 'activity.kind.shell')}
                </span>
                <span class="min-w-0 truncate font-mono text-[12px] text-muted-foreground">
                  {callName(call)}
                </span>
                <span class="shrink-0 text-[11.5px] text-faint tabular-nums">
                  {formatElapsed(now - call.since)}
                </span>
                <span class="min-w-1 flex-1"></span>
                {#if session.running && canMoveToBackground(call.since, now)}
                  <button
                    type="button"
                    class="h-6 shrink-0 rounded-md border border-border-strong px-1.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-40"
                    title={t('activity.line.runInBackground.hint')}
                    disabled={moving !== null}
                    data-run-in-background
                    onclick={() => void moveToBackground(call)}
                  >
                    {t('activity.line.runInBackground')}
                  </button>
                {/if}
              </li>
            {/each}
            {#each rows as node (node.task.taskId)}
              <TaskRow {session} task={node.task} level={node.level} descendants={node.descendants} {now} />
            {/each}
          </ul>
        </section>
      {/if}

      {#if schedule.length > 0}
        <section aria-labelledby="activity-scheduled" data-activity-scheduled>
          <h3
            id="activity-scheduled"
            class="px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
          >
            {t('activity.tab.scheduled')}
          </h3>
          <ul class="flex flex-col">
            {#each schedule as job (job.id)}
              <li
                class="flex min-h-8 min-w-0 items-center gap-2 px-3 text-[12.5px]"
                data-scheduled-job={job.id}
              >
                <span class="size-4 shrink-0" aria-hidden="true"></span>
                <SCHEDULE_ICON class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="shrink-0 font-medium text-foreground">
                  {t(job.source === 'cron' ? 'activity.kind.cron' : 'activity.kind.wakeup')}
                </span>
                <span class="min-w-0 truncate text-muted-foreground tabular-nums">{jobWhen(job)}</span>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if finished.length > 0}
        <section aria-labelledby="activity-finished" data-activity-finished>
          <h3
            id="activity-finished"
            class="flex items-baseline gap-1.5 px-4 pt-3 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase"
          >
            {t('activity.tab.finished')}
            <span class="font-normal tracking-normal normal-case tabular-nums">({finished.length})</span>
          </h3>
          <ul class="flex flex-col">
            {#each finished as task (task.taskId)}
              <TaskRow {session} {task} {now} />
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  </div>
{/if}
