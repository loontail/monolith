<script lang="ts">
  // The chat panel's Activity tab (W3-01a; orchestration §7 B, ux-patterns §2) until AI-2 draws the
  // Agents panel: Running (the CLI's tasks as a tree that follows `parentTaskId`, with guide
  // lines, and the turn's foreground Bash and Agent calls with "Run in background"), Scheduled
  // (pending wakeups and crons with "Ask to cancel", W3-01c), Finished (the last 50). Stop all
  // asks with the list first. Counts come from the CLI's live set (brief §8.5). Every control is
  // the user's click.
  import Layers from '@lucide/svelte/icons/layers';
  import Square from '@lucide/svelte/icons/square';
  import X from '@lucide/svelte/icons/x';
  import {
    backgroundCounts,
    finishedTasks,
    flatten,
    foregroundCalls,
    formatElapsed,
    runningTree,
    type ForegroundCall,
  } from '$lib/activity/model';
  import { canMoveToBackground } from '$lib/chat/live';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import PanelEmpty from '../chat/panel/PanelEmpty.svelte';
  import type { PanelTabProps } from '../shell/panels/state.svelte';
  import { COUNT_LABEL, KIND_ICON } from './kinds';
  import ScheduledSection from './ScheduledSection.svelte';
  import TaskRow from './TaskRow.svelte';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  let activity = $derived(session?.parts.activity ?? null);
  let tasks = $derived(activity ? [...activity.tasks.values()] : []);
  let rows = $derived(flatten(runningTree(tasks)));
  let finished = $derived(finishedTasks(tasks));
  let calls = $derived(session ? foregroundCalls(session.timeline.items, tasks) : []);
  let schedule = $derived(activity?.schedule ?? []);
  let counts = $derived(activity ? backgroundCounts(activity.liveTasks, activity.schedule) : []);
  let stopAllCount = $derived(activity?.backgroundRunning.length ?? 0);

  let empty = $derived(
    rows.length === 0 && calls.length === 0 && finished.length === 0 && schedule.length === 0,
  );

  // Elapsed times tick while something runs (display only).
  let now = $state(Date.now());
  $effect(() => {
    if (rows.length === 0 && calls.length === 0) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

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
</script>

{#if !session || !activity || empty}
  <PanelEmpty icon={Layers} text={t('activity.tab.empty')} />
{:else}
  <div class="flex min-h-0 flex-1 flex-col" data-activity-tab>
    <div class="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
      <span class="min-w-0 flex-1 truncate text-caption text-muted tabular-nums" data-activity-summary>
        {counts.length > 0
          ? counts.map((c) => t(COUNT_LABEL[c.kind][c.count === 1 ? 0 : 1], { count: c.count })).join(' · ')
          : t('activity.tab.idle')}
      </span>
      {#if stopAllCount > 0 && session.running}
        <button
          type="button"
          class="flex h-7 shrink-0 items-center gap-1.5 rounded-sm border border-line-strong px-2.5 text-caption text-muted transition-colors hover:bg-hover hover:text-fg"
          title={t('activity.tab.stopAll.hint')}
          data-activity-stop-all
          onclick={() => sessions.stopAll(session.id)}
        >
          <Square class="size-3" />{t('activity.tab.stopAll')}
        </button>
      {/if}
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto pb-4">
      <div class="px-3 pt-3 empty:hidden">
        {#if activity.stopError}
          <div
            class="mb-2 flex items-start gap-2 rounded-md border border-line surface-card px-2.5 py-2 text-caption"
            role="alert"
          >
            <span class="min-w-0 flex-1 text-nav select-text">
              {t('activity.stop.failed', { message: activity.stopError.message })}
            </span>
            <button
              type="button"
              class="grid size-5 place-items-center rounded-xs text-muted hover:bg-hover"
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

      {#if rows.length > 0 || calls.length > 0}
        <section aria-labelledby="activity-running" data-activity-running>
          <h3 id="activity-running" class="px-4 pt-3 pb-1 text-label text-faint">
            {t('activity.tab.running')}
          </h3>
          <ul class="flex flex-col">
            {#each calls as call (call.toolUseId)}
              {@const Icon = KIND_ICON[call.kind]}
              <li
                class="flex min-h-8 min-w-0 items-center gap-2 px-3 text-label"
                data-foreground-call={call.toolUseId}
              >
                <span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
                  <span class="size-2 rounded-full bg-fg"></span>
                </span>
                <Icon class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
                <span class="shrink-0 font-medium text-fg">
                  {t(call.kind === 'agent' ? 'activity.kind.agent' : 'activity.kind.shell')}
                </span>
                <span class="min-w-0 truncate font-mono text-caption text-muted">
                  {callName(call)}
                </span>
                <span class="shrink-0 text-caption text-faint tabular-nums">
                  {formatElapsed(now - call.since)}
                </span>
                <span class="min-w-1 flex-1"></span>
                {#if session.running && canMoveToBackground(call.since, now)}
                  <button
                    type="button"
                    class="h-6 shrink-0 rounded-sm border border-line-strong px-1.5 text-caption text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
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
        <ScheduledSection {session} jobs={schedule} />
      {/if}

      {#if finished.length > 0}
        <section aria-labelledby="activity-finished" data-activity-finished>
          <h3 id="activity-finished" class="flex items-baseline gap-1.5 px-4 pt-3 pb-1 text-label text-faint">
            {t('activity.tab.finished')}
            <span class="tabular-nums">({finished.length})</span>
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
